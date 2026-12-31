using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Mamep.WinForm;

/// <summary>
/// 主窗口：WebView2 内嵌共享界面（apps/web 的 winform 构建产物）。
/// 生产页面经虚拟域名（https，满足 Web Serial 的安全上下文要求）加载，不使用 file://。
/// 开发可用 MAMEP_WINFORM_DEV_URL 指向 dev server（对齐 Electron 的 VITE_DEV_SERVER_URL）。
/// </summary>
internal sealed class MainForm : Form
{
    /// <summary>页面可见的虚拟主机名（仅映射本地资源，不解析到网络）。</summary>
    internal const string VirtualHost = "mamep.local";

    private readonly WebView2 _webView = new() { Dock = DockStyle.Fill };
    private WebViewBridge? _bridge;

    private readonly bool _simulation;
    private MainForm? _simulationForm;

    public MainForm(bool simulation = false)
    {
        _simulation = simulation;
        Text = simulation ? "Mamep2026 · Simulation" : "mamep2026";
        Icon = LoadApplicationIcon();
        ClientSize = new Size(1280, 800);
        MinimumSize = new Size(800, 600);
        Controls.Add(_webView);
        FormClosed += (_, _) => _bridge?.Dispose();
    }

    /// <summary>
    /// 窗口图标：使用编译时嵌入的 assets/icons/icon.ico（多尺寸，与 exe 同源）。
    /// 嵌入资源缺失属于构建配置错误，直接抛出，不回退到系统默认图标。
    /// </summary>
    private static Icon LoadApplicationIcon()
    {
        using var stream = typeof(MainForm).Assembly.GetManifestResourceStream(AppIconResourceName)
            ?? throw new InvalidOperationException($"embedded resource '{AppIconResourceName}' is missing");
        return new Icon(stream);
    }

    private const string AppIconResourceName = "icon.ico";

    protected override async void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        try
        {
            await InitializeWebViewAsync().ConfigureAwait(true);
        }
        catch (Exception ex)
        {
            // 初始化失败（例如未安装 WebView2 Runtime）：明确报错，不静默白屏。
            MessageBox.Show(
                this,
                "WebView2 初始化失败。请确认已安装 WebView2 Runtime。\n\n" + ex.Message,
                "mamep2026",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            Close();
        }
    }

    private async Task InitializeWebViewAsync()
    {
        // 用户数据固定在 %LOCALAPPDATA%：IndexedDB（工作区 / 插件存储）位置稳定，不随 exe 目录变化。
        var userData = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "mamep2026",
            "WebView2");
        var environment = await CoreWebView2Environment.CreateAsync(null, userData).ConfigureAwait(true);
        await _webView.EnsureCoreWebView2Async(environment).ConfigureAwait(true);

        var core = _webView.CoreWebView2;
        core.Profile.PreferredColorScheme = CoreWebView2PreferredColorScheme.Auto;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.IsStatusBarEnabled = false;

        // 平台标记：页面据此识别 WinForm 宿主（不依赖 WebView2 的通用 chrome.webview）。
        var locale = System.Text.Json.JsonSerializer.Serialize(System.Globalization.CultureInfo.CurrentUICulture.Name);
        await core.AddScriptToExecuteOnDocumentCreatedAsync(
            "window.mamepWinForm = Object.freeze({ platform: 'winform', bridgeVersion: 0, locale: " +
            locale + " });").ConfigureAwait(true);


        var devUrl = Environment.GetEnvironmentVariable("MAMEP_WINFORM_DEV_URL");
        if (!string.IsNullOrWhiteSpace(devUrl))
        {
            Navigate(new Uri(devUrl));
            return;
        }

        var assets = Environment.GetEnvironmentVariable("MAMEP_WINFORM_ASSETS")
            ?? Path.Combine(AppContext.BaseDirectory, "web");
        core.SetVirtualHostNameToFolderMapping(
            VirtualHost,
            assets,
            CoreWebView2HostResourceAccessKind.Allow);
        Navigate(new Uri($"https://{VirtualHost}/index.html"));
    }

    private void Navigate(Uri appUri)
    {
        if (IsDisposed || Disposing) return;
        var core = _webView.CoreWebView2;
        if (_simulation)
        {
            appUri = new UriBuilder(appUri) { Query = "simulation=1" }.Uri;
            core.NavigationStarting += (_, e) => e.Cancel = e.Uri != appUri.AbsoluteUri;
            core.NewWindowRequested += (_, e) => e.Handled = true;
        }
        else
        {
            _bridge = new WebViewBridge(_webView, appUri);
            core.WebMessageReceived += (_, e) =>
            {
                if (!WebViewBridge.IsTrustedSource(appUri, e.Source) ||
                    e.WebMessageAsJson != "\"mamep.simulation.open.v1\"") return;
                if (_simulationForm == null || _simulationForm.IsDisposed)
                {
                    _simulationForm = new MainForm(true);
                    _simulationForm.Show();
                }
                if (_simulationForm.WindowState == FormWindowState.Minimized)
                    _simulationForm.WindowState = FormWindowState.Normal;
                _simulationForm.Activate();
                core.PostWebMessageAsString("mamep.simulation.opened.v1");
            };
        }
        _webView.Source = appUri;
    }
}
