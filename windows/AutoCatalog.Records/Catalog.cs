using System.Globalization;
namespace AutoCatalog.Records;

public sealed class Catalog
{
    private readonly SortedDictionary<int, Turn> rows = new();
    private int? total;
    public int Epoch { get; private set; }
    public int Reset() { rows.Clear(); total = null; return ++Epoch; }
    public IReadOnlyList<Turn> Turns => rows.Values.ToArray();
    public bool Complete => total == rows.Count;
    public static string Preview(string text)
    {
        var elements = StringInfo.ParseCombiningCharacters(text);
        int length = Settings.Default.Catalog.PreviewLength;
        return elements.Length > length ? text[..elements[length]] + "…" : text;
    }
    private static string Part(string text) => $"{text.Length}:{text}";
    public IReadOnlyList<Item> Items
    {
        get
        {
            List<Item> result = [];
            foreach (var t in rows.Values)
            {
                string id = Part(t.Id) + Part(t.Question);
                result.Add(new(id, t.Question));
                for (int i = 0; i < t.Headings.Length; i++)
                    result.Add(new(id + Part(t.Revision) + Part(t.Headings[i]) + i, t.Headings[i], id));
            }
            return result;
        }
    }
    public Item? Locate(string id) => Items.FirstOrDefault(item => item.Id == id);

    // Validate the entire segment before applying it. Recycled nodes are not deletions.
    public bool Merge(int epoch, int start, Turn[] turns, int? size = null)
    {
        if (epoch != Epoch) return false;
        size ??= total;
        total = null;
        if (start < 1 || (long)start + turns.Length - 1 > (size ?? int.MaxValue) || rows.Keys.Any(k => k > size)) return false;
        var positions = rows.ToDictionary(p => p.Value.Id, p => p.Key);
        for (int i = 0; i < turns.Length; i++)
        {
            int pos = start + i;
            var id = turns[i].Id;
            if (string.IsNullOrEmpty(id) || (rows.TryGetValue(pos, out var old) && old.Id != id) || positions.GetValueOrDefault(id, pos) != pos) return false;
            positions[id] = pos;
        }
        for (int i = 0; i < turns.Length; i++) rows[start + i] = turns[i];
        total = size;
        return true;
    }
}
