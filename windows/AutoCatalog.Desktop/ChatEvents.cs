using System.Collections.Concurrent;
using System.Windows.Automation;

namespace AutoCatalog.Desktop;

// Add and remove UIA handlers on the same MTA thread, outside the WPF dispatcher.
internal sealed class ChatEvents : IDisposable
{
    private readonly BlockingCollection<AutomationElement?> queue = new();
    private readonly AutomationPropertyChangedEventHandler property;
    private readonly StructureChangedEventHandler structure;
    private readonly Action unavailable;

    public ChatEvents(Action wake, Action lost)
    {
        property = (_, _) => wake();
        structure = (_, _) => wake();
        unavailable = lost;
        var worker = new Thread(Listen) { IsBackground = true, Name = "AutoCatalog UIA" };
        worker.SetApartmentState(ApartmentState.MTA);
        worker.Start();
    }

    public void Watch(AutomationElement? element)
    {
        if (!queue.IsAddingCompleted) queue.Add(element);
    }

    private void Listen()
    {
        AutomationElement? watched = null;
        foreach (var next in queue.GetConsumingEnumerable())
        {
            if (watched != null) Remove(watched);
            watched = next;
            if (next == null) continue;
            try
            {
                Automation.AddStructureChangedEventHandler(next, TreeScope.Subtree, structure);
                Automation.AddAutomationPropertyChangedEventHandler(next, TreeScope.Subtree, property,
                    AutomationElement.NameProperty, AutomationElement.ItemStatusProperty, AutomationElement.AutomationIdProperty);
            }
            catch (Exception) { Remove(next); watched = null; unavailable(); }
        }
        if (watched != null) Remove(watched);
    }

    private void Remove(AutomationElement element)
    {
        try { Automation.RemoveStructureChangedEventHandler(element, structure); }
        catch (Exception) { unavailable(); }
        try { Automation.RemoveAutomationPropertyChangedEventHandler(element, property); }
        catch (Exception) { unavailable(); }
    }

    public void Dispose() => queue.CompleteAdding();
}
