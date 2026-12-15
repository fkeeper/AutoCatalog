using System.Text.Json;

namespace AutoCatalog.Records;

public sealed record Capabilities(bool Read, bool Navigate, bool History, bool Records);
public sealed record Turn(string Id, string Question, string Revision, string[] Headings);
public sealed record Item(string Id, string Title, string? Parent = null);
public sealed record Message(int Version, string RequestId, long Epoch, string Operation, JsonElement Scope, JsonElement Payload);
public sealed record CatalogSettings(int PreviewLength, int UpdateMs, int PositionMs);
public sealed record HistorySettings(int WaitMs, int MaxStalls, int BudgetMs);
public sealed record TransportSettings(int Version, int MaxBytes);
public sealed record StorageSettings(int TimeoutMs);
public sealed record Settings(CatalogSettings Catalog, HistorySettings History, TransportSettings Transport, StorageSettings Storage)
{
    internal static string ReadResource(string name)
    {
        using var input = new StreamReader(typeof(Settings).Assembly.GetManifestResourceStream(name)!);
        return input.ReadToEnd();
    }

    public static Settings Default { get; } = Parse(ReadResource("defaults.json"));

    public static Settings Parse(string json)
    {
        try
        {
            using var rules = JsonDocument.Parse(ReadResource("settings.schema.json"));
            using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { AllowDuplicateProperties = false });
            if (Conforms(doc.RootElement, rules.RootElement))
                return doc.RootElement.Deserialize<Settings>(JsonSerializerOptions.Web)!;
        }
        catch (JsonException) { throw new InvalidDataException("VALIDATION_ERROR"); }
        throw new InvalidDataException("VALIDATION_ERROR");
    }

    // Only the two node types used by the bundled settings schema are allowed.
    private static bool Conforms(JsonElement value, JsonElement rule)
    {
        if (rule.GetProperty("type").GetString() == "integer")
            return value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var n)
                && n >= rule.GetProperty("minimum").GetInt32() && n <= rule.GetProperty("maximum").GetInt32();
        if (value.ValueKind != JsonValueKind.Object) return false;
        var props = rule.GetProperty("properties");
        return value.EnumerateObject().Count() == props.EnumerateObject().Count() &&
            props.EnumerateObject().All(p => value.TryGetProperty(p.Name, out var child) && Conforms(child, p.Value));
    }
}

public sealed record Diagnostic(DateTimeOffset TimestampUtc, string Platform, string Endpoint, string Module, string Code, int ElapsedMs, int Count);
public sealed class Diagnostics
{
    private static readonly Dictionary<string, string[]> Allowed = JsonSerializer.Deserialize<Dictionary<string, string[]>>(Settings.ReadResource("vocabulary.json"))!;
    private readonly Queue<Diagnostic> events = new();
    public void Record(string platform, string endpoint, string module, string code, int elapsedMs, int count)
    {
        if (!Allowed["platform"].Contains(platform) || !Allowed["endpoint"].Contains(endpoint)
            || !Allowed["module"].Contains(module) || !Allowed["code"].Contains(code) || elapsedMs < 0 || count < 0) return;
        lock (events)
        {
            if (events.Count == 100) events.Dequeue();
            events.Enqueue(new(DateTimeOffset.UtcNow, platform, endpoint, module, code, elapsedMs, count));
        }
    }
    public IReadOnlyList<Diagnostic> Snapshot() { lock (events) return events.ToArray(); }
}
