using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Interop;
namespace AutoCatalog.Desktop;

// Explicit test mode uses this process's window only, never the foreground desktop.
internal static class Fixture
{
    internal static Window Create()
    {
        var list = new ListBox();
        ScrollViewer.SetCanContentScroll(list, false);
        VirtualizingPanel.SetIsVirtualizing(list, false);
        AutomationProperties.SetAutomationId(list, "chat-conversation");
        void Add(string id, string label)
        {
            var item = new ListBoxItem { Content = label, Height = 90 };
            AutomationProperties.SetAutomationId(item, id);
            AutomationProperties.SetName(item, label);
            list.Items.Add(item);
        }
        Add("total:3", "合成会话 · 共 3 轮");
        Add("question:u1", "如何准备数据？");
        Add("answer:a1", "回答 1");
        Add("heading:h1", "步骤");
        Add("heading:h2", "样例");
        Add("question:u2", "只返回代码");
        Add("answer:a2", "回答 2");
        Add("question:u3", "如何验证？");
        Add("answer:a3", "回答 3");
        Add("heading:h3", "步骤");
        return new Window { Title = "AutoCatalog · 合成会话", Content = list, Height = 440, Width = 800, ShowActivated = false, WindowStartupLocation = WindowStartupLocation.CenterScreen };
    }
    internal static async Task<int> CheckAsync(Window window)
    {
        var handle = new WindowInteropHelper(window).Handle;
        var panel = new PanelWindow(handle) { Owner = window, ShowActivated = false };
        panel.Show();
        var layout = (DockPanel)panel.Content;
        var entries = (StackPanel)layout.Children.OfType<ScrollViewer>().Single().Content;
        for (int n = 0; n < 35 && entries.Children.Count != 6; n++) await Task.Delay(100);
        if (entries.Children.Count != 6) return 8;
        var search = layout.Children.OfType<TextBox>().Single();
        search.Text = "步骤";
        if (entries.Children.Count != 4) return 9;
        search.Text = "";
        var list = (ListBox)window.Content;
        AutomationProperties.SetItemStatus(list, "dark");
        for (int n = 0; n < 25 && panel.Background != System.Windows.Media.Brushes.Black; n++) await Task.Delay(100);
        if (panel.Background != System.Windows.Media.Brushes.Black) return 10;
        var last = (ListBoxItem)list.Items[^1];
        AutomationProperties.SetName(last, "流式更新");
        search.Text = "流式更新";
        for (int i = 0; i < 25 && entries.Children.Count != 2; i++) await Task.Delay(100);
        if (entries.Children.Count != 2) return 11;
        AutomationProperties.SetName(last, "步骤");
        search.Text = "";
        await Task.Delay(600);
        var view = await Task.Run(() => ChatWindow.Inspect(handle, true));
        if (view == null || !view.Capture.Turns.Select(x => x.Headings.Length).SequenceEqual([2, 0, 1])) return 4;
        var offsets = new HashSet<double>();
        list.AddHandler(ScrollViewer.ScrollChangedEvent, new ScrollChangedEventHandler((_, e) => offsets.Add(e.VerticalOffset)));
        var jump = await Task.Run(() => ChatWindow.Jump(view, 5, true));
        if (!jump) return 5;
        await Task.Delay(100);
        if (offsets.Count < 3) return 15;
        if (!await Task.Run(() => ChatWindow.Jump(view, 0, true))) return 6;
        AutomationProperties.SetAutomationId((ListBoxItem)list.Items[0], "total:4");
        var commands = layout.Children.OfType<WrapPanel>().Single();
        var load = commands.Children.OfType<Button>().FirstOrDefault(b => b.Content?.ToString() == "加载完整目录");
        if (load == null) return 12;
        for (int i = 0; i < 20 && !load.IsEnabled; i++) await Task.Delay(100);
        load.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if (load.Content?.ToString() != "取消加载") return 13;
        load.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        for (int i = 0; i < 20 && load.Content?.ToString() == "取消加载"; i++) await Task.Delay(100);
        if (load.Content?.ToString() != "加载完整目录") return 14;
        foreach (string mode in new[] { "Work", "Codex" })
        {
            AutomationProperties.SetItemStatus(list, mode);
            if (await Task.Run(() => ChatWindow.Inspect(handle, true)) != null) return 16;
        }
        return 0;
    }
}
