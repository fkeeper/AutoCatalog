using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Interop;
namespace AutoCatalog.Desktop;

// Debug only. UIA may inspect the window created here, never the foreground application.
internal static class DesktopBenchmark
{
    internal static async Task<int> Run(Window window)
    {
        var list = (ListBox)window.Content;
        var panel = new PanelWindow(new WindowInteropHelper(window).Handle) { Owner = window, ShowActivated = false };
        panel.Show();
        var rows = (StackPanel)((DockPanel)panel.Content).Children.OfType<ScrollViewer>().Single().Content;
        List<long> small = [], large = [], stream = [];
        int switches = 0;
        List<string> expected = [];
        void Add(string id, string text)
        {
            var row = new ListBoxItem { Content = text, Height = 40 };
            AutomationProperties.SetName(row, text);
            AutomationProperties.SetAutomationId(row, id);
            list.Items.Add(row);
            if (id.StartsWith("question:") || id.StartsWith("heading:")) expected.Add(text);
        }
        void Fill(int count, string tag)
        {
            list.Items.Clear();
            expected.Clear();
            Add("conversation:" + tag, "sample");
            Add("total:" + count, "total");
            for (int i = 1; i <= count; i++)
            {
                Add("question:u" + i, tag + "问题" + i);
                Add("answer:a" + i, "回答");
                Add("heading:h" + i, "步骤" + i);
                Add("heading:s" + i, "样例" + i);
            }
        }
        async Task<long> Measure()
        {
            list.UpdateLayout();
            var clock = Stopwatch.StartNew();
            while (clock.ElapsedMilliseconds < 18000)
            {
                await Task.Delay(20);
                if (rows.Children.Count != expected.Count) continue;
                var buttons = rows.Children.OfType<DockPanel>().Select(p => p.Children.OfType<Button>().Last()).ToArray();
                if (!buttons.Select(b => b.ToolTip as string).SequenceEqual(expected)) continue;
                panel.UpdateLayout();
                if (buttons[0].IsVisible && buttons.All(b => b.IsEnabled)) return clock.ElapsedMilliseconds;
            }
            throw new TimeoutException();
        }
        try
        {
            foreach (int size in new[] { 100, 300 })
                for (int n = 0; n < 3; n++)
                {
                    Fill(size, $"trial{n}");
                    (size == 100 ? small : large).Add(await Measure());
                }
            Fill(3, "stream");
            await Measure();
            for (int i = 0; i < 10; i++)
            {
                Add("heading:new" + i, "新增" + i);
                stream.Add(await Measure());
            }
            for (int i = 0; i < 30; i++)
            {
                Fill(3, "switch" + i);
                await Measure(); switches++;
            }
            return small.Any(x => x > 2000) || large.Any(x => x > 5000) || stream.Any(x => x > 1000) ? 2 : 0;
        }
        finally
        {
            Directory.CreateDirectory(".cache");
            File.WriteAllText(".cache/desktop-timing.json", JsonSerializer.Serialize(new { small, large, stream, switches }));
        }
    }
}
