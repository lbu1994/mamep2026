using System.Runtime.InteropServices;

namespace Mamep.WinForm;

/// <summary>
/// setKeepScreenOn 的 Windows 实现：SetThreadExecutionState 阻止系统休眠与关屏。
/// 由页面在「持续轮询 / 追踪」期间驱动（与 Android KeepAwake 语义一致），仅在 UI 线程调用。
/// </summary>
internal static class KeepAwake
{
    private const uint EsContinuous = 0x80000000;
    private const uint EsSystemRequired = 0x00000001;
    private const uint EsDisplayRequired = 0x00000002;

    /// <summary>应用保持唤醒状态；失败返回 false（调用方回报错误，不静默成功）。</summary>
    internal static bool Apply(bool enabled)
    {
        var flags = enabled
            ? EsContinuous | EsSystemRequired | EsDisplayRequired
            : EsContinuous;
        return SetThreadExecutionState(flags) != 0;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint SetThreadExecutionState(uint esFlags);
}
