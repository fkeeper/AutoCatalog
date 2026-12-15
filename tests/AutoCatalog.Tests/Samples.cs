using System.Text.Json;
using AutoCatalog.Records;
namespace AutoCatalog.Tests;

internal static class Samples
{
    public static JsonElement Data { get; } = JsonSerializer.Deserialize<JsonElement>(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fixtures/conversations.json")));
    public static Turn[] Three => Data.GetProperty("turns").Deserialize<Turn[]>(JsonSerializerOptions.Web)!;
    public static Turn[] Generate(int size) => Enumerable.Range(1, size).Select(n => new Turn($"u{n}", $"问题 {n}", $"a{n}", ["步骤", "样例"])).ToArray();
}
