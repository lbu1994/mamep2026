using System.Net.Sockets;
using System.Threading;

namespace Mamep.WinForm;

/// <summary>
/// 单条 TCP 字节管道（只做 连接 / 读 / 写 / 关闭）。不解析 Modbus、不做分帧与 CRC（留在页面 JS 的 communication 层）。
/// 错误码与 packages/platform/platform-android 的 ANDROID_NATIVE_ERROR_CODES 同源，JS 侧据此映射统一错误模型。
/// </summary>
internal sealed class TcpLink : IDisposable
{
    internal const string ConnectFailed = "TCP_CONNECT_FAILED";
    internal const string WriteFailed = "WRITE_FAILED";
    internal const string RemoteClosed = "REMOTE_CLOSED";
    internal const string ConnectionReset = "CONNECTION_RESET";

    private const int ReadBufferSize = 4096;

    private readonly TcpClient _client = new() { NoDelay = true };
    private readonly CancellationTokenSource _lifetime = new();
    private readonly Action<byte[]> _onData;
    private readonly Action<string, string> _onClosed;
    private NetworkStream? _stream;
    private int _disposed;

    /// <param name="onData">收到字节（可能在线程池线程调用，调用方负责切回 UI 线程）。</param>
    /// <param name="onClosed">远端断开或读错误（本地 Dispose 导致的结束不回调）。</param>
    public TcpLink(Action<byte[]> onData, Action<string, string> onClosed)
    {
        _onData = onData;
        _onClosed = onClosed;
    }

    /// <summary>连接（超时由 timeoutMs 控制）；失败抛出 SocketException / OperationCanceledException / IOException。</summary>
    public async Task ConnectAsync(string host, int port, int timeoutMs, CancellationToken cancellation)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(_lifetime.Token, cancellation);
        timeout.CancelAfter(timeoutMs);
        timeout.Token.ThrowIfCancellationRequested();
        await WaitForConnectAsync(_client.ConnectAsync(host, port), _client.Close, timeout.Token).ConfigureAwait(true);
        _stream = _client.GetStream();
    }

    /// <summary>
    /// Wait for a Framework connect operation. Cancellation closes the socket and ends the wait,
    /// including while DNS is pending. Observe any later failure of the original operation.
    /// </summary>
    internal static async Task WaitForConnectAsync(Task connectTask, Action abortConnect, CancellationToken cancellation)
    {
        var cancelled = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var registration = cancellation.Register(() => cancelled.TrySetResult(true));
        await Task.WhenAny(connectTask, cancelled.Task).ConfigureAwait(false);
        if (cancellation.IsCancellationRequested)
        {
            abortConnect();
            _ = connectTask.ContinueWith(
                completed => { _ = completed.Exception; },
                CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously,
                TaskScheduler.Default);
            cancellation.ThrowIfCancellationRequested();
        }
        await connectTask.ConfigureAwait(false);
    }

    /// <summary>Start reading after the open response. The returned task completes when reading stops.</summary>
    public Task StartReading()
    {
        return Task.Run(ReadLoopAsync);
    }

    /// <summary>写入字节；未连接或已关闭时抛出 IOException。</summary>
    public async Task WriteAsync(byte[] bytes)
    {
        var stream = _stream;
        if (stream is null || Volatile.Read(ref _disposed) != 0)
        {
            throw new IOException("tcp link is not connected");
        }
        await stream.WriteAsync(bytes, 0, bytes.Length, _lifetime.Token).ConfigureAwait(true);
    }

    private async Task ReadLoopAsync()
    {
        var buffer = new byte[ReadBufferSize];
        try
        {
            var stream = _stream ?? throw new IOException("tcp link is not connected");
            while (true)
            {
                var count = await stream.ReadAsync(buffer, 0, buffer.Length, _lifetime.Token).ConfigureAwait(false);
                if (count == 0)
                {
                    ReportClosed(RemoteClosed, "remote peer closed the connection");
                    return;
                }
                var received = new byte[count];
                Buffer.BlockCopy(buffer, 0, received, 0, count);
                _onData(received);
            }
        }
        catch (OperationCanceledException)
        {
            // 本地关闭：静默结束。
        }
        catch (ObjectDisposedException)
        {
            // 本地关闭：静默结束。
        }
        catch (IOException ex)
        {
            ReportClosed(ConnectionReset, ex.Message);
        }
        catch (SocketException ex)
        {
            ReportClosed(ConnectionReset, ex.Message);
        }
    }

    private void ReportClosed(string code, string message)
    {
        if (Volatile.Read(ref _disposed) == 0)
        {
            _onClosed(code, message);
        }
    }

    public void Dispose()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0)
        {
            return;
        }
        _lifetime.Cancel();
        _client.Dispose();
        _lifetime.Dispose();
    }
}
