using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Automation;
using AutoCatalog.Records;
namespace AutoCatalog.Desktop;

internal sealed record View(IntPtr Handle, Rect Bounds, ChatCapture Capture,
    AutomationElement[] Nodes, Scope? Scope, int Visible, bool Complete, bool Dark, AutomationElement Chat, string Session);

internal static class ChatWindow
{
    private const double ReadingLine = 0.25;
    [DllImport("user32.dll")] internal static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr handle, out uint id);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr handle);

    // Called on a worker thread. Never enumerate other applications' document text.
    internal static View? Inspect(IntPtr handle, bool fixture = false)
    {
        if (handle == IntPtr.Zero || IsIconic(handle)) return null;
        GetWindowThreadProcessId(handle, out var id);
        using var process = Process.GetProcessById((int)id);
        if (fixture ? id != Environment.ProcessId : !process.ProcessName.Equals("ChatGPT", StringComparison.OrdinalIgnoreCase)) return null;
        var host = AutomationElement.FromHandle(handle);
        var region = new OrCondition(
            new PropertyCondition(AutomationElement.AutomationIdProperty, "chat-conversation"),
            new PropertyCondition(AutomationElement.AutomationIdProperty, "conversation-turns"));
        var chat = host.FindFirst(TreeScope.Children, region) ?? host.FindFirst(TreeScope.Descendants, region);
        if (chat == null || chat.Current.IsOffscreen || chat.Current.ItemStatus is "Work" or "Codex") return null;
        List<ChatNode> nodes = []; List<AutomationElement> refs = [];
        string account = "", conversation = "";
        int? total = null;
        int visible = -1;
        var viewport = chat.Current.BoundingRectangle;
        double closest = double.PositiveInfinity;
        // Batch properties in one UIA request on the verified chat subtree. Keep live
        // references for navigation, but never issue one Current call per property.
        var cache = new CacheRequest { TreeScope = TreeScope.Element };
        cache.Add(AutomationElement.AutomationIdProperty);
        cache.Add(AutomationElement.NameProperty);
        cache.Add(AutomationElement.IsOffscreenProperty);
        // Flat role-labelled lists need no recursive walk of every text fragment.
        // Fall back to a subtree walk for grouped or mixed containers.
        AutomationElementCollection elements;
        using (cache.Activate())
        {
            elements = chat.FindAll(TreeScope.Children, System.Windows.Automation.Condition.TrueCondition);
            if (!elements.Cast<AutomationElement>().Any(e => e.Cached.AutomationId.StartsWith("heading:", StringComparison.Ordinal)) ||
                elements.Cast<AutomationElement>().Any(e => e.Cached.AutomationId.Split(':', 2)[0] is not ("question" or "answer" or "heading" or "total" or "account" or "conversation")))
                elements = chat.FindAll(TreeScope.Descendants, System.Windows.Automation.Condition.TrueCondition);
        }
        foreach (AutomationElement e in elements)
        {
            var key = e.Cached.AutomationId;
            if (key.StartsWith("account:", StringComparison.Ordinal)) { account = key[8..]; continue; }
            if (key.StartsWith("conversation:", StringComparison.Ordinal)) { conversation = key[13..]; continue; }
            if (key.StartsWith("total:", StringComparison.Ordinal) && int.TryParse(key[6..], out int count)) { total = count; continue; }
            var role = key.Split(':', 2)[0];
            if (role is not ("question" or "answer" or "heading")) continue;
            if (!key.Contains(':') || key.EndsWith(':')) continue;
            // Match the landing line used by Jump, even if the previous heading
            // is still partially visible at the very top of the viewport.
            if (!e.Cached.IsOffscreen && role != "answer")
            {
                var bounds = e.Current.BoundingRectangle;
                if (viewport.IntersectsWith(bounds))
                {
                    double distance = Math.Abs(bounds.Top - viewport.Top - viewport.Height * ReadingLine);
                    if (distance < closest) { closest = distance; visible = nodes.Count; }
                }
            }
            nodes.Add(new(role, key[(role.Length + 1)..], role == "answer" ? "" : e.Cached.Name.Trim()));
            refs.Add(e);
        }
        var result = ChatReader.Read("Chat", nodes);
        if (result == null || result.Turns.DistinctBy(t => t.Id).Count() != result.Turns.Length) return null;
        Scope? scope = account != "" && conversation != "" ? new Scope("chatgpt", Hash(account), Hash(conversation), "windows") : null;
        return new(handle, host.Current.BoundingRectangle, result, refs.ToArray(), scope,
            Array.IndexOf(result.Targets, visible), total == result.Turns.Length, chat.Current.ItemStatus == "dark", chat,
            $"{handle}|{account}|{conversation}|{(conversation.Length == 0 ? result.Turns[0].Id : "")}");
    }
    internal static string Hash(string text) => Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(text)));

    internal static bool Jump(View view, int index, bool fixture = false)
    {
        // Re-read the target before moving. An obsolete UIA handle can be reused.
        var current = Inspect(view.Handle, fixture);
        if (current?.Session != view.Session || !SameTurns(current.Capture, view.Capture)) return false;
        var element = current.Nodes[current.Capture.Targets[index]];
        using var self = Process.GetCurrentProcess();
        if (!fixture && GetForegroundWindow() != view.Handle && GetForegroundWindow() != self.MainWindowHandle) return false;
        if (current.Chat.TryGetCurrentPattern(ScrollPattern.Pattern, out var scroll) &&
            scroll is ScrollPattern movable && movable.Current.VerticallyScrollable)
        {
            var target = element.Current.BoundingRectangle;
            var viewport = current.Chat.Current.BoundingRectangle;
            var info = movable.Current;
            if (!target.IsEmpty && !viewport.IsEmpty && info.VerticalViewSize is > 0 and < 100)
            {
                double range = viewport.Height * (100 / info.VerticalViewSize - 1);
                double start = info.VerticalScrollPercent;
                double end = Math.Clamp(start + 100 * (target.Top - viewport.Top - viewport.Height * ReadingLine) / range, 0, 100);
                double previous = start;
                // Stop when another scroll or a foreground switch interrupts the animation.
                IntPtr foreground = GetForegroundWindow();
                for (int i = 1; i <= 12; i++)
                {
                    if ((!fixture && GetForegroundWindow() != foreground) || Math.Abs(movable.Current.VerticalScrollPercent - previous) > 2) return false;
                    double percent = start + (end - start) * (1 - Math.Pow(1 - i / 12d, 3));
                    movable.SetScrollPercent(ScrollPattern.NoScroll, percent);
                    Thread.Sleep(20);
                    previous = movable.Current.VerticalScrollPercent;
                }
                if (!element.Current.IsOffscreen && viewport.IntersectsWith(element.Current.BoundingRectangle)) return true;
            }
        }
        if (element.TryGetCurrentPattern(ScrollItemPattern.Pattern, out var pattern))
            ((ScrollItemPattern)pattern).ScrollIntoView();
        else if (element.TryGetCurrentPattern(TextPattern.Pattern, out var range))
            ((TextPattern)range).DocumentRange.ScrollIntoView(true);
        else if (element.Current.IsOffscreen) return false;
        return !element.Current.IsOffscreen;
    }

    internal static bool SameTurns(ChatCapture a, ChatCapture b) => a.Turns.Length == b.Turns.Length &&
        a.Turns.Zip(b.Turns).All(pair => pair.First.Id == pair.Second.Id && pair.First.Question == pair.Second.Question &&
        pair.First.Revision == pair.Second.Revision && pair.First.Headings.SequenceEqual(pair.Second.Headings));
}
