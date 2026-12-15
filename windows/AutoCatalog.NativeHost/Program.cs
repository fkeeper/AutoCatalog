using System.Text.Json;
using AutoCatalog.Records;

// The browser supplies the caller origin. Never use stdin as a shell or log sink.
if (args.Length == 0) return 0;
try
{
    var manifest = Path.Combine(AppContext.BaseDirectory, "host.json");
    var descriptor = JsonSerializer.Deserialize<JsonElement>(File.ReadAllText(manifest));
    var folder = descriptor.GetProperty("name").GetString()!.StartsWith("com.autocatalog.test_", StringComparison.Ordinal) ? AppContext.BaseDirectory : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AutoCatalog");
    var origins = descriptor.GetProperty("allowed_origins").Deserialize<string[]>()!;
    if (!Wire.OriginAllowed(args[0], origins)) return 2;
    using var input = Console.OpenStandardInput();
    using var output = Console.OpenStandardOutput();
    RecordStore? store = null;
    var ready = false;
    while (Wire.Read(input) is { } raw)
    {
        var request = Wire.Parse(raw);
        if (request == null || (!ready && request.Operation != "hello"))
        {
            Wire.Write(output, new { ok = false, error = new { code = "VALIDATION_ERROR", retryable = false, messageKey = "invalidRequest" } });
            break;
        }
        ready = true;
        try
        {
            object data;
            if (request.Operation == "hello") data = new { records = true };
            else
            {
                var scope = request.Scope.Deserialize<Scope>(Wire.Json)!;
                store ??= new RecordStore(folder);
                data = Execute(store, scope, request);
            }
            Wire.Write(output, new { request.Version, request.RequestId, request.Epoch, ok = true, data });
        }
        catch (Exception ex)
        {
            string code = ex switch
            {
                InvalidOperationException { Message: "REVISION_CONFLICT" } => "REVISION_CONFLICT",
                JsonException or ArgumentException => "VALIDATION_ERROR",
                _ => "STORE_UNAVAILABLE"
            };
            Wire.Write(output, new { request.Version, request.RequestId, request.Epoch, ok = false, error = new { code, retryable = code == "STORE_UNAVAILABLE", messageKey = code } });
        }
    }
    return 0;
}
catch (Exception) { return 3; }
static object Execute(RecordStore store, Scope scope, Message request)
{
    switch (request.Operation)
    {
        case "readRecords": return store.Read(scope, request.Payload.Deserialize<Page>(Wire.Json)!.Offset);
        case "setAnnotation": store.Set(scope, request.Payload.Deserialize<Change>(Wire.Json)!); break;
        case "savePosition": store.Position(scope, request.Payload.Deserialize<Reading>(Wire.Json)!); break;
        case "savePreferences": store.Preferences(scope, request.Payload.Deserialize<Preference>(Wire.Json)!.Folded); break;
        default: throw new ArgumentException();
    }
    return new { saved = true };
}
internal sealed record Page(int Offset);
internal sealed record Preference(bool Folded);
