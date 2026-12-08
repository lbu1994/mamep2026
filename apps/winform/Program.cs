namespace Mamep.WinForm;

/// <summary>
/// WinForm 宿主入口（docs/architecture 平台边界：仅提供 WebView2 容器与字节传输桥，
/// 会话、调度、Modbus 语义均在页面 JS 内）。
/// </summary>
internal static class Program
{
    [STAThread]
    private static void Main()
    {
        // Initialize visual styles before creating any window handles.
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new MainForm());
    }
}
