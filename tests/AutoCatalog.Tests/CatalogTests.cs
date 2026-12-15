using AutoCatalog.Records;
using Xunit;
namespace AutoCatalog.Tests;

public class CatalogTests
{
    [Fact]
    public void BranchChangesAndDelayedEventsAreIsolated()
    {
        var c = new Catalog();
        var epoch = c.Reset();
        c.Merge(epoch, 1, Samples.Three);
        Assert.Equal(6, c.Items.Count);
        Assert.Equal(6, c.Items.DistinctBy(t => t.Id).Count());
        var old = c.Items[1].Id;
        c.Merge(epoch, 1, [Samples.Three[0] with { Revision = "a4", Headings = ["新标题"] }]);
        Assert.Null(c.Locate(old));
        c.Reset(); c.Reset();
        Assert.False(c.Merge(epoch, 1, Samples.Three));
        Assert.Empty(c.Items);
        Assert.Equal(new string('中', 30) + "…", Catalog.Preview(new string('中', 31)));
    }
    [Fact]
    public void MissingWindowsKeepHistoryPartial()
    {
        var c = new Catalog(); var e = c.Reset(); var turns = Samples.Generate(120);
        foreach (var w in Samples.Data.GetProperty("history").EnumerateArray())
        {
            int start = w.GetProperty("start").GetInt32(), end = w.GetProperty("end").GetInt32();
            Assert.True(c.Merge(e, start, turns[(start - 1)..end], 120));
            Assert.Equal(w.GetProperty("count").GetInt32(), c.Turns.Count);
            Assert.Equal(w.GetProperty("complete").GetBoolean(), c.Complete);
        }
        Assert.False(c.Merge(e, 1, [turns[2]], 120));
        Assert.False(c.Complete);
    }
}
