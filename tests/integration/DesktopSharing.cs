using System.IO;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Interop;
using AutoCatalog.Records;
namespace AutoCatalog.Desktop;

// This Debug-only participant uses the same synthetic messages as tests/integration/pages.mjs.
internal static class DesktopSharing
{
    internal static async Task<int> Run(Window window, string[] args)
    {
        if (args.Length != 3 || !Regex.IsMatch(args[1], @"\Acom\.autocatalog\.test_[a-f0-9]{12}\z") || args[2] is not ("forward" or "reverse")) return 31;
        var directory = Path.Combine(".cache", args[1]);
        if (!File.Exists(Path.Combine(directory, "records.db"))) return 32;
        var list = (ListBox)window.Content;
        list.Items.Clear();
        void Add(string id, string content)
        {
            var row = new ListBoxItem { Content = content, Height = 100 };
            AutomationProperties.SetAutomationId(row, id);
            AutomationProperties.SetName(row, content);
            list.Items.Add(row);
        }
        Add("account:test", "test");
        Add("conversation:case", "case");
        Add("total:55", "total");
        for (int n = 1; n <= 55; n++)
        {
            Add($"question:q{n}", $"问题{n}");
            Add($"answer:r{n}", "回答");
            Add($"heading:h{n}", $"步骤{n}");
            Add($"heading:s{n}", $"样例{n}");
        }
        list.UpdateLayout();
        var handle = new WindowInteropHelper(window).Handle;
        var store = new RecordStore(directory);
        var scope = new Scope("chatgpt", ChatWindow.Hash("test"), ChatWindow.Hash("case"), "windows");
        var catalog = new Catalog();
        var snapshot = await Task.Run(() => ChatWindow.Inspect(handle, true));
        catalog.Merge(catalog.Epoch, 1, snapshot!.Capture.Turns);
        var expected = ChatWindow.Hash(catalog.Items[49 * 3].Id);
        if (args[2] == "reverse" && store.Read(scope).Position?.Id != expected) return 35;
        var panel = new PanelWindow(handle) { Owner = window, ShowActivated = false, TestStoreDirectory = directory };
        panel.Show();
        var rows = (StackPanel)((DockPanel)panel.Content).Children.OfType<ScrollViewer>().Single().Content;
        async Task Wait(Func<bool> ready)
        {
            for (int i = 0; i < 150; i++) { if (ready()) return; await Task.Delay(80); }
            throw new TimeoutException();
        }
        await Wait(() => rows.Children.Count == 165);
        Button[] Buttons(int index) => ((DockPanel)rows.Children[index]).Children.OfType<Button>().ToArray();
        bool forward = args[2] == "forward";
        foreach (int k in new[] { 72, 73 })
        {
            var buttons = Buttons(k);
            string old = (forward ? "PRIVATE_LABEL" : "EDGE_LABEL") + k;
            if (buttons[^3].Content?.ToString() != "★" || buttons[^1].Content?.ToString() != old) return 33;
            string next = (forward ? "FROM_WIN_A" : "FROM_WIN_B") + k;
            // Drive the panel's own modal editor without sending keyboard input.
            _ = panel.Dispatcher.InvokeAsync(() =>
            {
                var editor = panel.OwnedWindows.OfType<Window>().Single();
                var controls = (StackPanel)editor.Content;
                controls.Children.OfType<TextBox>().Single().Text = next;
                controls.Children.OfType<Button>().Single().RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            });
            buttons[^2].RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            await Wait(() => Buttons(k)[^1].Content?.ToString() == next);
        }
        if (!forward)
        {
            var target = (ListBoxItem)list.Items[3 + 49 * 4];
            double top = target.TranslatePoint(new Point(0, 0), list).Y;
            if (!target.IsVisible || top < 0 || top + target.ActualHeight > list.ActualHeight) return 34;
        }
        else
        {
            Buttons(49 * 3)[^1].RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            await Wait(() => store.Read(scope).Position != null);
            await Task.Delay(1000);
            if (store.Read(scope).Position?.Id != expected) return 36;
        }
        return 0;
    }
}
