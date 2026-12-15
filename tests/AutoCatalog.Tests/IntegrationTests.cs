using AutoCatalog.Records;
using Microsoft.Data.Sqlite;
using Xunit;

namespace AutoCatalog.Tests;

public sealed class IntegrationTests
{
    private static string Id(int n) => n.ToString("x64");

    [Theory]
    [InlineData("chatgpt", "chrome", "edge")]
    [InlineData("chatgpt", "chrome", "windows")]
    [InlineData("chatgpt", "edge", "windows")]
    [InlineData("gemini", "chrome", "edge")]
    public void ReopenInBothDirections(string platform, string first, string second)
    {
        var dir = Directory.CreateTempSubdirectory();
        try
        {
            var a = new Scope(platform, Id(1), Id(2), first);
            var b = a with { Endpoint = second };
            var db = new RecordStore(dir.FullName);
            int Page(Scope scope) => scope.Endpoint switch { "chrome" => 10, "edge" => 30, _ => 50 };
            db.Preferences(a, true);
            foreach (var source in new[] { a, b })
            {
                db.Position(source, new Reading(Id(Page(source)), 0));
                var target = source == a ? b : a;
                foreach (int k in new[] { 25, 251 })
                {
                    string item = Id(k);
                    var revision = db.Read(source).Annotations.Find(x => x.Id == item)?.Revision ?? 0;
                    db.Set(source, new Change(item, revision, true, "TEST_LABEL_" + k));
                    var other = new RecordStore(dir.FullName);
                    var mark = Assert.Single(other.Read(target).Annotations, x => x.Id == item);
                    Assert.True(mark.Favorite);
                    Assert.Equal("TEST_LABEL_" + k, mark.Alias);
                    other.Set(target, mark with { Favorite = false, Alias = null });
                    var restored = Assert.Single(db.Read(source).Annotations, x => x.Id == item);
                    Assert.False(restored.Favorite);
                    Assert.Null(restored.Alias);
                }
            }
            var reopened = new RecordStore(dir.FullName);
            foreach (var scope in new[] { a, b })
            {
                var state = reopened.Read(scope);
                Assert.Equal(Id(Page(scope)), state.Position?.Id);
                Assert.Equal(scope == a, state.Folded);
                var other = reopened.Read(scope with { Conversation = Id(3) });
                Assert.Empty(other.Annotations);
                Assert.Null(other.Position);
            }
        }
        finally { dir.Delete(true); }
    }

    [Fact]
    public void WriterLockDoesNotCorruptExistingRecordAndRetrySucceeds()
    {
        var dir = Directory.CreateTempSubdirectory();
        try
        {
            var db = new RecordStore(dir.FullName);
            var a = new Scope("chatgpt", Id(1), Id(2), "chrome");
            var change = new Change(Id(25), 0, true, "TEST_ALIAS");
            db.Set(a, change);
            var update = change with { Revision = 1, Favorite = false };
            using (var other = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = Path.Combine(dir.FullName, "records.db"), Pooling = false }.ToString()))
            {
                other.Open();
                using var tx = other.BeginTransaction(deferred: false);
                Assert.Equal(5, Assert.Throws<SqliteException>(() => db.Set(a, update)).SqliteErrorCode);
                Assert.True(Assert.Single(db.Read(a).Annotations).Favorite);
                tx.Rollback();
            }
            db.Set(a, update);
            Assert.False(Assert.Single(db.Read(a).Annotations).Favorite);
        }
        finally { dir.Delete(true); }
    }
}
