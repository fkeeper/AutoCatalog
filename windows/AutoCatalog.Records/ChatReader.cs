namespace AutoCatalog.Records;

public sealed record ChatNode(string Role, string Id, string Text);
public sealed record ChatCapture(Turn[] Turns, int[] Targets);
public static class ChatReader
{
    // Ignore tool output and preserve a one-to-one mapping to verified UIA nodes.
    public static ChatCapture? Read(string view, IReadOnlyList<ChatNode> nodes)
    {
        if (view != "Chat") return null;
        List<Turn> turns = [];
        List<int> targets = [];
        for (int i = 0; i < nodes.Count; i++)
        {
            var n = nodes[i];
            if (n.Role == "question")
            {
                turns.Add(new(n.Id, string.IsNullOrWhiteSpace(n.Text) ? $"附件提问 {turns.Count + 1}" : n.Text, "", []));
                targets.Add(i);
            }
            else if (n.Role == "answer" && turns.Count > 0)
            {
                if (turns[^1].Revision != "") return null;
                turns[^1] = turns[^1] with { Revision = n.Id };
            }
            else if (n.Role == "heading" && turns.Count > 0 && turns[^1].Revision != "" && n.Text.Length > 0)
            {
                turns[^1] = turns[^1] with { Headings = [.. turns[^1].Headings, n.Text] };
                targets.Add(i);
            }
        }
        return turns.Count == 0 ? null : new(turns.ToArray(), targets.ToArray());
    }
}
