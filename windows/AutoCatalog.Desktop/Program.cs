using System.Windows;
namespace AutoCatalog.Desktop;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        var application = new Application();
        if (args.Contains("--probe") || args.Contains("--benchmark") || args.Contains("--shared-probe"))
        {
            var window = Fixture.Create();
            window.Loaded += async (_, _) =>
            {
                try
                {
#if DEBUG
                    if (args.Contains("--shared-probe")) { application.Shutdown(await DesktopSharing.Run(window, args)); return; }
                    if (args.Contains("--benchmark")) { application.Shutdown(await DesktopBenchmark.Run(window)); return; }
#else
                    if (args.Contains("--benchmark")) { application.Shutdown(2); return; }
#endif
                    application.Shutdown(await Fixture.CheckAsync(window));
                }
                catch (Exception) { application.Shutdown(7); }
            };
            return application.Run(window);
        }
        if (args.Contains("--demo"))
        {
            var window = Fixture.Create();
            window.Show();
            var panel = new PanelWindow(new System.Windows.Interop.WindowInteropHelper(window).Handle);
            panel.Owner = window;
            panel.Closed += (_, _) => application.Shutdown();
            return application.Run(panel);
        }
        if (!args.Contains("--smoke")) return application.Run(new PanelWindow(IntPtr.Zero));
        // Keep the integration smoke test deterministic.
        application.Startup += (_, _) => application.Shutdown(0);
        return application.Run();
    }
}
