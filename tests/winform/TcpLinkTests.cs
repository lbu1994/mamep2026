using System.Net;
using System.Net.Sockets;
using Xunit;

namespace Mamep.WinForm.Tests;

/// <summary>
/// TCP 字节管道（<see cref="TcpLink"/>）测试：使用本机回环端口与进程内对端，不依赖网络与真实设备。
/// 覆盖：连接 / 写 / 读回显、远端断开、本地关闭（不回调）、连接失败、取消、未连接写入。
/// </summary>
public sealed class TcpLinkTests
{
    private static readonly TimeSpan WaitLimit = TimeSpan.FromSeconds(10);

    private static TcpListener StartListener()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        return listener;
    }

    private static int PortOf(TcpListener listener) => ((IPEndPoint)listener.LocalEndpoint).Port;

    [Fact]
    public async Task ConnectWriteAndReceiveEcho_RoundTripsBytes()
    {
        var listener = StartListener();
        try
        {
            var port = PortOf(listener);
            var peer = Task.Run(async () =>
            {
                using var client = await listener.AcceptTcpClientAsync();
                var stream = client.GetStream();
                var buffer = new byte[64];
                var count = await stream.ReadAsync(buffer, 0, buffer.Length);
                await stream.WriteAsync(buffer, 0, count);
            });

            var echoed = new List<byte>();
            var gotEcho = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            using var link = new TcpLink(
                bytes =>
                {
                    lock (echoed)
                    {
                        echoed.AddRange(bytes);
                        if (echoed.Count >= 2)
                        {
                            gotEcho.TrySetResult(true);
                        }
                    }
                },
                (_, _) => { });

            await link.ConnectAsync("127.0.0.1", port, 3000, CancellationToken.None);
            _ = link.StartReading();
            await link.WriteAsync(new byte[] { 0x01, 0x03 });
            await gotEcho.Task.WaitAsync(WaitLimit);
            await peer.WaitAsync(WaitLimit);

            lock (echoed)
            {
                Assert.Equal(new byte[] { 0x01, 0x03 }, echoed.ToArray());
            }
        }
        finally
        {
            listener.Stop();
        }
    }

    [Fact]
    public async Task RemotePeerClosing_ReportsRemoteClosed()
    {
        var listener = StartListener();
        try
        {
            var port = PortOf(listener);
            var peer = Task.Run(async () =>
            {
                using var client = await listener.AcceptTcpClientAsync();
                // 对端立即关闭：本端读到 EOF。
            });

            var closed = new TaskCompletionSource<string>();
            using var link = new TcpLink(_ => { }, (code, _) => closed.TrySetResult(code));

            await link.ConnectAsync("127.0.0.1", port, 3000, CancellationToken.None);
            _ = link.StartReading();
            await peer.WaitAsync(WaitLimit);

            Assert.Equal("REMOTE_CLOSED", await closed.Task.WaitAsync(WaitLimit));
        }
        finally
        {
            listener.Stop();
        }
    }

    [Fact]
    public async Task LocalDispose_DoesNotReportClosed()
    {
        var listener = StartListener();
        try
        {
            var port = PortOf(listener);
            var accepted = listener.AcceptTcpClientAsync();

            var callbacks = 0;
            using var link = new TcpLink(_ => { }, (_, _) => Interlocked.Increment(ref callbacks));
            await link.ConnectAsync("127.0.0.1", port, 3000, CancellationToken.None);
            var reading = link.StartReading();
            using var peer = await accepted.WaitAsync(WaitLimit);

            link.Dispose();

            // Wait for the read loop to exit before checking that local close stays silent.
            await reading.WaitAsync(WaitLimit);
            Assert.Equal(0, Volatile.Read(ref callbacks));
        }
        finally
        {
            listener.Stop();
        }
    }

    [Fact]
    public void Dispose_IsIdempotent()
    {
        var link = new TcpLink(_ => { }, (_, _) => { });

        link.Dispose();
        link.Dispose();
    }

    [Fact]
    public async Task ConnectToClosedPort_ThrowsSocketException()
    {
        var listener = StartListener();
        var port = PortOf(listener);
        listener.Stop(); // 端口已释放，连接应被拒绝。

        using var link = new TcpLink(_ => { }, (_, _) => { });

        await Assert.ThrowsAnyAsync<SocketException>(() =>
            link.ConnectAsync("127.0.0.1", port, 3000, CancellationToken.None));
    }

    [Fact]
    public async Task ConnectWithCancelledToken_ThrowsOperationCanceled()
    {
        var listener = StartListener();
        try
        {
            var port = PortOf(listener);
            using var cancellation = new CancellationTokenSource();
            cancellation.Cancel();

            using var link = new TcpLink(_ => { }, (_, _) => { });

            await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
                link.ConnectAsync("127.0.0.1", port, 3000, cancellation.Token));
        }
        finally
        {
            listener.Stop();
        }
    }

    [Fact]
    public async Task WriteBeforeConnect_ThrowsIOException()
    {
        using var link = new TcpLink(_ => { }, (_, _) => { });

        await Assert.ThrowsAsync<IOException>(() => link.WriteAsync(new byte[] { 0x01 }));
    }

    [Fact]
    public async Task WriteAfterDispose_ThrowsIOException()
    {
        var link = new TcpLink(_ => { }, (_, _) => { });
        link.Dispose();

        await Assert.ThrowsAsync<IOException>(() => link.WriteAsync(new byte[] { 0x01 }));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task PendingConnect_CancellationOrTimeout_AbortsWithoutWaitingForConnect(bool timeout)
    {
        var pending = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var cancellation = new CancellationTokenSource();
        var aborted = 0;
        var waiting = TcpLink.WaitForConnectAsync(pending.Task, () => Interlocked.Increment(ref aborted), cancellation.Token);

        if (timeout) cancellation.CancelAfter(1);
        else cancellation.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => waiting.WaitAsync(WaitLimit));
        Assert.Equal(1, Volatile.Read(ref aborted));
        Assert.False(pending.Task.IsCompleted);
        // A DNS or socket failure may arrive after the caller has already received cancellation.
        pending.SetException(new SocketException((int)SocketError.OperationAborted));
    }

    [Fact]
    public async Task CompletedConnect_UnregistersCancellationWithoutClosingSocket()
    {
        using var cancellation = new CancellationTokenSource();
        var aborted = 0;
        await TcpLink.WaitForConnectAsync(Task.CompletedTask, () => ++aborted, cancellation.Token);
        cancellation.Cancel();
        Assert.Equal(0, aborted);
    }

    [Fact]
    public async Task FailedConnect_PreservesSocketError()
    {
        var failure = new SocketException((int)SocketError.ConnectionRefused);
        var aborted = 0;
        var error = await Assert.ThrowsAsync<SocketException>(() => TcpLink.WaitForConnectAsync(
            Task.FromException(failure), () => ++aborted, CancellationToken.None));
        Assert.Same(failure, error);
        Assert.Equal(0, aborted);
    }
}

/// <summary>保持唤醒（SetThreadExecutionState）的 Windows 原生调用冒烟测试。</summary>
public sealed class KeepAwakeTests
{
    [Fact]
    public void Apply_EnableAndDisable_BothSucceed()
    {
        Assert.True(KeepAwake.Apply(true));
        Assert.True(KeepAwake.Apply(false));
    }
}
