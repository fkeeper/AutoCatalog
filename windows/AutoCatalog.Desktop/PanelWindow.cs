using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using AutoCatalog.Records;
using Microsoft.Win32;
namespace AutoCatalog.Desktop;

internal sealed class PanelWindow : Window
{
    private readonly IntPtr demo;
    internal string? TestStoreDirectory { get; init; }
    private readonly TextBox query = new() { Margin = new Thickness(6), Padding = new Thickness(5), ToolTip = "搜索提问、标题或别名" };
    private readonly TextBlock note = new() { TextWrapping = TextWrapping.Wrap, Margin = new Thickness(8) };
    private readonly StackPanel rows = new();
    private readonly Catalog catalog = new();
    private readonly HashSet<string> folded = [];
    private Dictionary<string, Change> marks = [];
    private View? current;
    private readonly Diagnostics diagnostics = new();
    private readonly ChatEvents events;
    private int pending;
    private bool closed;
    private bool bound;
    private IntPtr windowHandle;
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool RegisterHotKey(IntPtr handle, int id, uint modifiers, uint key);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool UnregisterHotKey(IntPtr handle, int id);

    private void Hotkey(bool enable)
    {
        if (demo != 0 || bound == enable) return;
        if (enable) bound = RegisterHotKey(windowHandle, 1, 0x4005, (uint)KeyInterop.VirtualKeyFromKey(Key.O));
        else { UnregisterHotKey(windowHandle, 1); bound = false; }
    }
    private IntPtr OnMessage(IntPtr hwnd, int message, IntPtr code, IntPtr data, ref bool handled)
    {
        if (message == 0x312 && code == 1 && current != null && (IsActive || ChatWindow.GetForegroundWindow() == current.Handle))
        { Toggle(); handled = true; }
        return IntPtr.Zero;
    }
    private void Schedule()
    {
        if (Interlocked.Exchange(ref pending, 1) != 0) return;
        _ = Dispatcher.InvokeAsync(async () =>
        {
            await Task.Delay(Settings.Default.Catalog.UpdateMs);
            Interlocked.Exchange(ref pending, 0);
            if (!closed) await RefreshAsync();
        });
    }
    private bool? dark;
    private void ApplyTheme(bool value)
    {
        if (dark == value) return;
        dark = value;
        Background = value ? Brushes.Black : Brushes.White;
        Foreground = value ? Brushes.White : Brushes.Black;
        query.Background = value ? Brushes.DarkSlateGray : Brushes.White;
        query.Foreground = Foreground;
        var buttons = new Style(typeof(Button));
        buttons.Setters.Add(new Setter(BackgroundProperty, value ? Brushes.DarkSlateGray : Brushes.WhiteSmoke));
        buttons.Setters.Add(new Setter(ForegroundProperty, Foreground));
        Resources[typeof(Button)] = buttons;
    }
    private bool favorites;
    private bool busy;
    private bool jumping;
    private int jumpVersion;
    private (int Target, int Line)? landing;
    private readonly Button load;
    private CancellationTokenSource? history;
    private bool minimized;
    private int visible = -1;
    private readonly DispatcherTimer timer = new() { Interval = TimeSpan.FromMilliseconds(500) };
    private RecordStore? store;
    private readonly DockPanel panel = new();
    private readonly ScrollViewer scroll = new() { VerticalScrollBarVisibility = ScrollBarVisibility.Auto };
    private static Button ActionButton(string label, Action click)
    {
        var b = new Button { Content = label, Padding = new Thickness(5, 3, 5, 3), Margin = new Thickness(2), BorderThickness = new Thickness(0) };
        b.Click += (_, _) => click();
        return b;
    }
    public PanelWindow(IntPtr fixture)
    {
        demo = fixture;
        events = new ChatEvents(Schedule, () => diagnostics.Record("chatgpt", "windows", "adapter", "OBSERVER_LOST", 0, 0));
        SourceInitialized += (_, _) =>
        {
            windowHandle = new WindowInteropHelper(this).Handle;
            HwndSource.FromHwnd(windowHandle)?.AddHook(OnMessage);
        };
        Title = "AutoCatalog · 会话目录"; Width = 320; Height = 520; MinWidth = 230;
        Content = panel;
        void Add(UIElement control, Dock side) { DockPanel.SetDock(control, side); panel.Children.Add(control); }
        var commands = new WrapPanel();
        commands.Children.Add(ActionButton("收藏", () => { favorites = !favorites; Render(); }));
        commands.Children.Add(ActionButton("↑", () => _ = JumpAsync(0)));
        commands.Children.Add(ActionButton("↓", () => _ = JumpAsync(catalog.Items.Count - 1)));
        load = ActionButton("加载完整目录", () => _ = LoadAsync());
        load.IsEnabled = false;
        commands.Children.Add(load);
        commands.Children.Add(ActionButton("导出", Export));
        commands.Children.Add(ActionButton("折叠", Toggle));
        Add(commands, Dock.Top); Add(query, Dock.Top); Add(note, Dock.Bottom);
        scroll.Content = rows; panel.Children.Add(scroll);
        query.TextChanged += (_, _) => Render();
        PreviewKeyDown += (_, e) =>
        {
            if (e.SystemKey == Key.O && Keyboard.Modifiers == (ModifierKeys.Alt | ModifierKeys.Shift)) { Toggle(); e.Handled = true; }
        };
        note.Text = "请切换到 ChatGPT 的 Chat 会话。未识别到可用的消息结构时将暂停读取。";
        timer.Tick += async (_, _) => await RefreshAsync();
        Loaded += (_, _) => timer.Start();
        Closed += (_, _) => { closed = true; timer.Stop(); history?.Cancel(); events.Dispose(); Hotkey(false); };
    }
    private void Toggle()
    {
        minimized = !minimized;
        query.Visibility = scroll.Visibility = minimized ? Visibility.Collapsed : Visibility.Visible;
        Height = minimized ? 135 : 520;
        if (current?.Scope is { } s && store != null) _ = PersistAsync(() => store.Preferences(s, minimized));
    }
    private void ClearView()
    {
        if (current == null) return;
        events.Watch(null);
        Hotkey(false);
        if (demo == 0) WindowState = WindowState.Minimized;
        history?.Cancel();
        load.IsEnabled = false;
        catalog.Reset(); current = null; visible = -1; marks.Clear(); folded.Clear(); query.Clear(); rows.Children.Clear();
        Topmost = false;
        note.Text = "会话未识别，目录已暂停。";
    }
    private async Task RefreshAsync()
    {
        if (busy || jumping) return;
        int version = jumpVersion;
        busy = true;
        try
        {
            var foreground = ChatWindow.GetForegroundWindow();
            var handle = demo != 0 ? demo : IsActive ? current?.Handle ?? 0 : foreground;
            var next = await Task.Run(() => ChatWindow.Inspect(handle, demo != 0));
            if (closed || version != jumpVersion) return;
            if (next == null || demo == 0 && !IsActive && ChatWindow.GetForegroundWindow() != handle) { ClearView(); return; }
            bool newSession = next.Session != current?.Session;
            if (newSession) events.Watch(next.Chat);
            if (newSession && WindowState == WindowState.Minimized) { ShowActivated = false; WindowState = WindowState.Normal; }
            Hotkey(true);
            if (newSession) history?.Cancel();
            bool changed = current == null || newSession || current.Complete != next.Complete || !ChatWindow.SameTurns(next.Capture, current.Capture);
            current = next;
            ApplyTheme(next.Dark);
            var dpi = VisualTreeHelper.GetDpi(this);
            if (!next.Bounds.IsEmpty)
            {
                Left = next.Bounds.Right / dpi.DpiScaleX - ActualWidth - 14;
                Top = next.Bounds.Top / dpi.DpiScaleY + 56;
            }
            Topmost = IsActive || handle == foreground;
            if (changed)
            {
                landing = null;
                catalog.Reset(); catalog.Merge(catalog.Epoch, 1, next.Capture.Turns, next.Complete ? next.Capture.Turns.Length : null);
                load.IsEnabled = !catalog.Complete;
                var missingPosition = false;
                if (newSession)
                {
                    marks.Clear(); folded.Clear(); query.Clear(); favorites = false; rows.Children.Clear();
                    if (next.Scope is { } s && await ReadAsync(s) is { } data)
                    {
                        if (closed) return;
                        marks = data.Annotations.ToDictionary(m => m.Id);
                        if (minimized != data.Folded) Toggle();
                        if (data.Position is { } pos)
                        {
                            int index = catalog.Items.ToList().FindIndex(t => ChatWindow.Hash(t.Id) == pos.Id);
                            if (index >= 0) await JumpAsync(index, restoring: true);
                            else missingPosition = true;
                        }
                    }
                }
                note.Text = $"{catalog.Turns.Count} 轮 · {(catalog.Complete ? "已完整" : "完整性未确认")} · {(next.Scope == null || store == null ? "仅本次会话" : "本机记录")}";
                if (missingPosition) note.Text += " · 上次位置尚未加载或已变化";
                if (demo == 0 && !bound) note.Text += " · 快捷键被占用，可用折叠按钮";
            }
            // ScrollIntoView may place the selected row at the bottom. Retain
            // the explicit selection until the reading line moves to another row.
            if (!newSession && landing is { } anchor && anchor.Line != next.Visible) landing = null;
            int selected = landing?.Target ?? next.Visible;
            if (changed || visible != selected)
            {
                visible = selected; Render();
                if (!newSession && history == null && visible >= 0 && visible < catalog.Items.Count && store != null && next.Scope is { } scope)
                {
                    var item = ChatWindow.Hash(catalog.Items[visible].Id);
                    await PersistAsync(() => store.Position(scope, new Reading(item, 0)));
                }
            }
        }
        catch (Exception) { diagnostics.Record("chatgpt", "windows", "adapter", "OBSERVER_LOST", 0, 0); ClearView(); note.Text = "当前窗口或本机记录暂不可用，将自动重新检测。"; }
        finally { busy = false; }
    }
    // A record failure must leave the in-memory directory usable.
    private async Task<State?> ReadAsync(Scope scope)
    {
        try
        {
            return await Task.Run(() =>
            {
                var directory = demo != 0 ? TestStoreDirectory ?? throw new InvalidOperationException() :
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AutoCatalog");
                store ??= new RecordStore(directory);
                var state = store.Read(scope);
                while (state.Annotations.Count > 0 && state.Annotations.Count % 32 == 0)
                {
                    var batch = store.Read(scope, state.Annotations.Count).Annotations;
                    if (batch.Count == 0) break;
                    state.Annotations.AddRange(batch);
                }
                return state;
            });
        }
        catch (Exception)
        {
            store = null;
            diagnostics.Record("chatgpt", "windows", "records", "STORE_UNAVAILABLE", 0, 0);
            return null;
        }
    }
    private async Task<bool> PersistAsync(Action save)
    {
        try { await Task.Run(save); return true; }
        catch (Exception) { note.Text = "记录保存失败或已被其他窗口修改，请重新打开会话核对。"; return false; }
    }
    private async Task MarkAsync(Change mark)
    {
        var session = current?.Session;
        if (store != null && current?.Scope is { } scope)
        {
            if (!await PersistAsync(() => store.Set(scope, mark))) return;
            mark = mark with { Revision = mark.Revision + 1 };
        }
        if (session == current?.Session) { marks[mark.Id] = mark; Render(); }
    }
    private void Rename(Change mark)
    {
        var field = new TextBox { Text = mark.Alias ?? "", MaxLength = 512, Margin = new Thickness(8) };
        var box = new Window { Owner = this, Title = "改名 · 留空恢复默认", Width = 300, SizeToContent = SizeToContent.Height, WindowStartupLocation = WindowStartupLocation.CenterOwner };
        var layout = new StackPanel(); layout.Children.Add(field);
        layout.Children.Add(ActionButton("保存", () => box.DialogResult = true));
        box.Content = layout; var session = current?.Session;
        timer.Stop();
        try
        {
            if (box.ShowDialog() == true && current?.Session == session)
                _ = MarkAsync(mark with { Alias = string.IsNullOrWhiteSpace(field.Text) ? null : field.Text.Trim() });
        }
        finally { timer.Start(); }
    }
    private void Render()
    {
        rows.Children.Clear();
        var items = catalog.Items;
        var matches = new HashSet<string>();
        foreach (var item in items)
        {
            var mark = marks.GetValueOrDefault(ChatWindow.Hash(item.Id));
            if (favorites && mark?.Favorite != true) continue;
            if (!item.Title.Contains(query.Text, StringComparison.OrdinalIgnoreCase) && mark?.Alias?.Contains(query.Text, StringComparison.OrdinalIgnoreCase) != true) continue;
            matches.Add(item.Id); if (item.Parent != null) matches.Add(item.Parent);
        }
        foreach (var (item, index) in items.Select((t, i) => (t, i)))
        {
            if (!matches.Contains(item.Id) || item.Parent != null && folded.Contains(item.Parent) && query.Text == "" && !favorites) continue;
            var line = new DockPanel { Margin = new Thickness(item.Parent == null ? 0 : 20, 0, 0, 0) };
            var key = ChatWindow.Hash(item.Id);
            var mark = marks.GetValueOrDefault(key) ?? new Change(key, 0, false, null);
            void Add(Button b, Dock dock) { DockPanel.SetDock(b, dock); line.Children.Add(b); }
            if (item.Parent == null) Add(ActionButton(folded.Contains(item.Id) ? "▸" : "▾", () => { if (!folded.Remove(item.Id)) folded.Add(item.Id); Render(); }), Dock.Left);
            Add(ActionButton(mark.Favorite ? "★" : "☆", () => _ = MarkAsync(mark with { Favorite = !mark.Favorite })), Dock.Right);
            Add(ActionButton("✎", () => Rename(mark)), Dock.Right);
            var button = ActionButton(Catalog.Preview(mark.Alias ?? item.Title), () => _ = JumpAsync(index));
            button.ToolTip = item.Title; button.HorizontalContentAlignment = HorizontalAlignment.Left;
            if (index == visible || (visible >= 0 && visible < items.Count && items[visible].Parent == item.Id && folded.Contains(item.Id) && query.Text == "" && !favorites)) { button.Background = Brushes.Teal; button.Foreground = Brushes.White; }
            line.Children.Add(button); rows.Children.Add(line);
        }
        if (rows.Children.Count == 0) rows.Children.Add(new TextBlock { Text = "没有匹配的目录项" });
    }
    private async Task JumpAsync(int index, bool restoring = false)
    {
        if (jumping || current is not { } view || index < 0 || index >= view.Capture.Targets.Length) return;
        // Discard any pending viewport sample and resample after the animation.
        jumping = true;
        jumpVersion++;
        try
        {
            var landed = await Task.Run(() => ChatWindow.Jump(view, index, demo != 0)
                ? ChatWindow.Inspect(view.Handle, demo != 0) : null);
            if (closed) return;
            if (landed?.Session != view.Session || !ChatWindow.SameTurns(view.Capture, landed.Capture))
            {
                note.Text = "目标暂不可用，无法确认跳转。";
                return;
            }
            if (history != null) return;
            landing = (index, landed.Visible);
            if (restoring) return;
            visible = index;
            Render();
            if (store != null && view.Scope is { } scope)
            {
                var id = ChatWindow.Hash(catalog.Items[index].Id);
                await PersistAsync(() => store.Position(scope, new Reading(id, 0)));
            }
        }
        catch (Exception) { note.Text = "位置已变化，请重试。"; }
        finally { jumping = false; Schedule(); }
    }
    private async Task LoadAsync()
    {
        if (history != null) { history.Cancel(); return; }
        if (current == null || catalog.Complete) return;
        string session = current.Session;
        var anchor = catalog.Items.ElementAtOrDefault(visible);
        var limits = Settings.Default.History;
        using var cancel = history = new CancellationTokenSource();
        var elapsed = System.Diagnostics.Stopwatch.StartNew();
        load.Content = "取消加载";
        try
        {
            int stalls = 0;
            while (current?.Session == session && !catalog.Complete && stalls < limits.MaxStalls && elapsed.ElapsedMilliseconds < limits.BudgetMs)
            {
                cancel.Token.ThrowIfCancellationRequested();
                int count = catalog.Turns.Count;
                note.Text = $"正在加载，已收录 {count} 轮";
                await JumpAsync(0);
                long deadline = Math.Min(limits.BudgetMs, elapsed.ElapsedMilliseconds + limits.WaitMs);
                while (!catalog.Complete && elapsed.ElapsedMilliseconds < deadline && catalog.Turns.Count == count)
                    await Task.Delay(Settings.Default.Catalog.UpdateMs, cancel.Token);
                stalls = catalog.Turns.Count > count ? 0 : stalls + 1;
            }
            cancel.Token.ThrowIfCancellationRequested();
            if (current?.Session != session) return;
            if (anchor != null) await JumpAsync(catalog.Items.ToList().FindIndex(t => t.Id == anchor.Id));
            if (!catalog.Complete) note.Text = "已保留可用目录，完整性未确认。可重试。";
        }
        catch (OperationCanceledException)
        {
            if (current?.Session == session) note.Text = "已取消加载，可重试。";
        }
        finally { history = null; load.Content = "加载完整目录"; }
    }
    private void Export()
    {
        if (current == null) return;
        var save = new SaveFileDialog { Title = "导出文件含提问和标题", FileName = "AutoCatalog.md", Filter = "Markdown|*.md" };
        if (save.ShowDialog(this) != true) return;
        try
        {
            var lines = catalog.Items.Select(t =>
            {
                var title = marks.GetValueOrDefault(ChatWindow.Hash(t.Id))?.Alias ?? t.Title;
                var escaped = Regex.Replace(Regex.Replace(title, @"\s+", " "), @"[\\\x60*_{}\[\]()#+.!<>|~-]", @"\$0");
                return (t.Parent == null ? "- " : "  - ") + escaped;
            });
            File.WriteAllLines(save.FileName, new[] { "# 会话目录", "", catalog.Complete ? "已确认完整" : "完整性未确认", "" }.Concat(lines), Encoding.UTF8);
        }
        catch (Exception) { note.Text = "写入失败，请选择其他文件夹。"; }
    }
}
