namespace Mamep.WinForm.Tests;

/// <summary>Bound test waits on .NET Framework without leaving an active timer after success.</summary>
internal static class TaskTimeoutExtensions
{
    internal static async Task WaitAsync(this Task task, TimeSpan timeout)
    {
        using var timer = new CancellationTokenSource();
        var deadline = Task.Delay(timeout, timer.Token);
        if (await Task.WhenAny(task, deadline) != task)
        {
            throw new TimeoutException("The test operation did not complete before its deadline.");
        }
        timer.Cancel();
        await task;
    }

    internal static async Task<T> WaitAsync<T>(this Task<T> task, TimeSpan timeout)
    {
        await ((Task)task).WaitAsync(timeout);
        return await task;
    }
}
