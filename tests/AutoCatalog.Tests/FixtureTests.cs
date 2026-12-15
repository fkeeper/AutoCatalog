using System.Text.Json;
using AutoCatalog.Records;
using Xunit;
namespace AutoCatalog.Tests;

public sealed class FixtureTests
{
    [Fact]
    public void SharedFixtureHasIndependentExpectedCounts()
    {
        Assert.Equal(new[] { 2, 0, 1 }, Samples.Three.Select(t => t.Headings.Length));
        foreach (var spec in Samples.Data.GetProperty("sizes").EnumerateArray())
        {
            int n = spec.GetProperty("turns").GetInt32();
            var turns = Samples.Generate(n);
            Assert.Equal(n, turns.DistinctBy(t => t.Id).Count());
            Assert.Equal(spec.GetProperty("sections").GetInt32(), turns.Sum(t => t.Headings.Length));
        }
    }
}
