using System.Text.Json;
using System.Text.Json.Nodes;
using AutoCatalog.Records;
using Xunit;

namespace AutoCatalog.Tests;

public sealed class ContractTests
{
    [Fact]
    public void BothRuntimesRejectTheSameInvalidSettings()
    {
        Assert.Equal(30, Settings.Default.Catalog.PreviewLength);
        var cases = JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fixtures/invalid-settings.json")))!.AsArray();
        foreach (var c in cases)
        {
            var node = JsonSerializer.SerializeToNode(Settings.Default, JsonSerializerOptions.Web)!;
            node[c!["group"]!.ToString()]![c["key"]!.ToString()] = c["value"]!.DeepClone();
            Assert.Throws<InvalidDataException>(() => Settings.Parse(node.ToJsonString()));
        }
    }

    [Fact]
    public void DiagnosticValuesAreBoundedAndRedacted()
    {
        var log = new Diagnostics();
        for (int i = 0; i < 110; i++) log.Record("chatgpt", "windows", "records", "STORE_UNAVAILABLE", 10, i);
        log.Record("chatgpt", "windows", "records", "SECRET", 0, 0);
        Assert.Equal(100, log.Snapshot().Count);
        Assert.Equal(10, log.Snapshot()[0].Count);
        Assert.DoesNotContain("SECRET", JsonSerializer.Serialize(log.Snapshot()));
    }
}
