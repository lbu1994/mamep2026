using System.Net.Sockets;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Mamep.WinForm;

/// <summary>
/// WebView2 ↔ 页面的字节传输桥（WebView2 胶水层）。
/// 协议解析与校验在 <see cref="BridgeProtocol"/>（可单测）；本类只负责：分发方法、切回 UI 线程发送、管理 TCP 连接。
/// 只提供 TCP 字节管道与保持唤醒；RTU 串口走页面内 Web Serial（P0 已验证），本桥不处理串口。
/// 不解析 Modbus、不做 CRC 与调度（留在页面 JS 的 communication 层）。
/// </summary>
internal sealed class WebViewBridge : IDisposable
{
    private readonly WebView2 _view;
    private readonly CoreWebView2 _core;
    private TcpLink? _tcp;

    private readonly Uri _appUri;
    private readonly SynchronizationContext _ui;
    private bool _disposed;
    private long _document;

    internal static bool IsTrustedSource(Uri appUri, string source) =>
        Uri.TryCreate(source, UriKind.Absolute, out var uri)
        && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp)
        && uri.Scheme == appUri.Scheme && uri.IdnHost == appUri.IdnHost && uri.Port == appUri.Port;

    public WebViewBridge(WebView2 view, Uri appUri)
    {
        _appUri = appUri;
        _ui = SynchronizationContext.Current ?? throw new InvalidOperationException("UI thread required");
        _view = view;
        _core = view.CoreWebView2;
        _core.NavigationStarting += OnNavigationStarting;
        _core.WebMessageReceived += OnWebMessageReceived;
    }

    private void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (!IsTrustedSource(_appUri, e.Uri))
        {
            e.Cancel = true;
            return;
        }
        ++_document;
        CloseTcp();
    }

    private async void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (_disposed || !IsTrustedSource(_appUri, e.Source) || !IsTrustedSource(_appUri, _core.Source)) return;
        var document = _document;
        var inbound = BridgeProtocol.ParseInbound(e.WebMessageAsJson);
        switch (inbound.Disposition)
        {
            case BridgeProtocol.Disposition.Ignore:
                // 非本桥消息或无法关联 id：忽略（无法回包）。
                return;
            case BridgeProtocol.Disposition.Reject:
                PostJson(BridgeProtocol.BuildError(inbound.Id, BridgeProtocol.ErrorPayloadInvalid, inbound.Reason));
                return;
        }

        try
        {
            await DispatchAsync(inbound.Id, inbound.Method, inbound.Params).ConfigureAwait(true);
        }
        catch (Exception ex)
        {
            // 边界兜底：任何未预期异常都回报给页面（不让 async void 事件处理器崩溃宿主）。
            if (document != _document) return;
            PostJson(BridgeProtocol.BuildError(inbound.Id, BridgeProtocol.ErrorUnknown, ex.Message));
        }
    }

    private async Task DispatchAsync(string id, string method, System.Text.Json.JsonElement parameters)
    {
        switch (method)
        {
            case "openTcp":
                await HandleOpenTcpAsync(id, parameters).ConfigureAwait(true);
                break;
            case "write":
                await HandleWriteAsync(id, parameters).ConfigureAwait(true);
                break;
            case "close":
                CloseTcp();
                PostJson(BridgeProtocol.BuildOk(id));
                break;
            case "setKeepScreenOn":
                if (!BridgeProtocol.TryParseEnabled(parameters, out var enabled))
                {
                    PostJson(BridgeProtocol.BuildError(id, BridgeProtocol.ErrorPayloadInvalid, "setKeepScreenOn.enabled must be a boolean"));
                    break;
                }
                PostJson(KeepAwake.Apply(enabled)
                    ? BridgeProtocol.BuildOk(id)
                    : BridgeProtocol.BuildError(id, BridgeProtocol.ErrorKeepAwakeFailed, "SetThreadExecutionState failed"));
                break;
            default:
                // listSerialPorts / openSerial 等不在本桥范围内（RTU 走页面内 Web Serial）。
                PostJson(BridgeProtocol.BuildError(id, BridgeProtocol.ErrorUnsupportedMethod, $"bridge method '{method}' is not supported by the WinForm host"));
                break;
        }
    }

    private async Task HandleOpenTcpAsync(string id, System.Text.Json.JsonElement parameters)
    {
        if (!BridgeProtocol.TryParseOpenTcp(parameters, out var args))
        {
            PostJson(BridgeProtocol.BuildError(id, BridgeProtocol.ErrorPayloadInvalid, "openTcp params are invalid"));
            return;
        }

        // 单连接语义：新连接前关闭旧连接（页面侧已保证串行，这里是防御）。
        CloseTcp();

        var document = _document;
        TcpLink? link = null;
        link = new TcpLink(
            bytes => _ui.Post(_ =>
            {
                if (link != null && ReferenceEquals(link, _tcp))
                    PostJson(BridgeProtocol.BuildEvent("data", new { data = Convert.ToBase64String(bytes), bytes = bytes.Length }));
            }, null),
            (code, message) => _ui.Post(_ =>
            {
                if (link == null || !ReferenceEquals(link, _tcp)) return;
                CloseTcp();
                PostJson(BridgeProtocol.BuildEvent("closed", new { code, message }));
            }, null));

        // 登记正在连接的对象，使 close、导航和窗口关闭均能取消它。
        _tcp = link;

        try
        {
            await link.ConnectAsync(args.Host, args.Port, args.ConnectTimeoutMs, CancellationToken.None).ConfigureAwait(true);
        }
        catch (Exception ex)
        {
            if (ReferenceEquals(_tcp, link)) CloseTcp();
            if (document == _document)
                PostJson(BridgeProtocol.BuildError(id, TcpLink.ConnectFailed, ex.Message));
            return;
        }

        if (!ReferenceEquals(_tcp, link))
        {
            if (document == _document)
                PostJson(BridgeProtocol.BuildError(id, TcpLink.ConnectFailed, "tcp open was cancelled"));
            return;
        }
        // 先发应答，再开始读：保证页面已标记 open 后才会收到首批字节（见 CapacitorTcpTransport.handleDataEvent）。
        PostJson(BridgeProtocol.BuildOk(id));
        _ = link.StartReading();
    }

    private async Task HandleWriteAsync(string id, System.Text.Json.JsonElement parameters)
    {
        if (!BridgeProtocol.TryParseWrite(parameters, out var bytes))
        {
            PostJson(BridgeProtocol.BuildError(id, BridgeProtocol.ErrorPayloadInvalid, "write.data must be a base64 string"));
            return;
        }

        var document = _document;
        var link = _tcp;
        if (link is null)
        {
            PostJson(BridgeProtocol.BuildError(id, BridgeProtocol.ErrorNotOpen, "tcp connection is not open"));
            return;
        }

        try
        {
            await link.WriteAsync(bytes).ConfigureAwait(true);
            if (document != _document) return;
            PostJson(BridgeProtocol.BuildOk(id));
        }
        catch (Exception ex) when (ex is IOException or SocketException or ObjectDisposedException)
        {
            if (document != _document) return;
            PostJson(BridgeProtocol.BuildError(id, TcpLink.WriteFailed, ex.Message));
        }
    }

    private void CloseTcp()
    {
        var link = _tcp;
        _tcp = null;
        link?.Dispose();
    }

    private void PostJson(string json)
    {
        if (!_disposed && !_view.IsDisposed && IsTrustedSource(_appUri, _core.Source))
        {
            _core.PostWebMessageAsJson(json);
        }
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        ++_document;
        _core.NavigationStarting -= OnNavigationStarting;
        _core.WebMessageReceived -= OnWebMessageReceived;
        CloseTcp();
    }
}
