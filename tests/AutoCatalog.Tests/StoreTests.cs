using AutoCatalog.Records;
using Xunit;
namespace AutoCatalog.Tests;

public class StoreTests
{
    [Fact]
    public void PagesSharedMarksAndRejectsNewerOrBrokenSchemas()
    {
        var dir = Directory.CreateTempSubdirectory();
        try
        {
            var store = new RecordStore(dir.FullName);
            var scope = new Scope("chatgpt", new string('a', 64), new string('b', 64), "chrome");
            var desktop = scope with { Endpoint = "windows" };
            for (int i = 0; i < 35; i++) store.Set(scope, new Change(i.ToString("x64"), 0, true, "测试标题"));
            var page = store.Read(desktop).Annotations;
            Assert.Equal(32, page.Count);
            Assert.Equal(35, page.Concat(store.Read(desktop, 32).Annotations).Select(m => m.Id).Distinct().Count());
            store.Preferences(desktop, true);
            Assert.True(store.Read(desktop).Folded);
            Assert.False(store.Read(scope).Folded);
            Assert.False(store.Read(scope).HasPreference);
            store.Preferences(scope, false);
            Assert.True(store.Read(scope).HasPreference);
            Assert.False(store.Read(scope).Folded);
            string file = Path.Combine(dir.FullName, "records.db");
            using var db = new Microsoft.Data.Sqlite.SqliteConnection(new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder { DataSource = file, Pooling = false }.ToString());
            db.Open();
            using var cmd = db.CreateCommand();
            cmd.CommandText = "PRAGMA user_version=2;";
            cmd.ExecuteNonQuery();
            Assert.Throws<InvalidDataException>(() => new RecordStore(dir.FullName));
            cmd.CommandText = "PRAGMA user_version=0; DROP TABLE meta;";
            cmd.ExecuteNonQuery();
            Assert.Throws<Microsoft.Data.Sqlite.SqliteException>(() => new RecordStore(dir.FullName));
            cmd.CommandText = "SELECT COUNT(*) FROM sqlite_master WHERE name='meta';";
            Assert.Equal(0L, cmd.ExecuteScalar());
        }
        finally { dir.Delete(true); }
    }
    [Fact]
    public void SharedAnnotationsAndIndependentProgressAreProtected()
    {
        var dir = Directory.CreateTempSubdirectory();
        try
        {
            var store = new RecordStore(dir.FullName);
            var a = new Scope("chatgpt", new string('a', 64), new string('b', 64), "chrome");
            var b = a with { Endpoint = "edge" };
            string id = new string('c', 64);
            Assert.Empty(store.Read(a).Annotations);
            store.Set(a, new Change(id, 0, true, "SENSITIVE_ALIAS"));
            Assert.Throws<InvalidOperationException>(() => store.Set(b, new Change(id, 0, false, null)));
            store.Position(a, new Reading(id, 0.2));
            var reopened = new RecordStore(dir.FullName);
            var state = reopened.Read(b);
            Assert.Equal("SENSITIVE_ALIAS", state.Annotations.Single().Alias);
            Assert.Null(state.Position);
            Assert.Equal(id, reopened.Read(a).Position!.Id);
            Assert.Empty(store.Read(a with { Platform = "gemini" }).Annotations);
            Assert.Throws<ArgumentException>(() => store.Read(a with { Platform = "unsupported" }));
            Assert.Empty(store.Read(a with { Account = new string('d', 64) }).Annotations);
            Assert.Throws<ArgumentException>(() => store.Read(a with { Account = "" }));
            store.Set(b, new Change(id, 1, false, null));
            Assert.False(store.Read(a).Annotations.Single().Favorite);
            Assert.DoesNotContain("SENSITIVE_ALIAS", File.ReadAllText(Path.Combine(dir.FullName, "records.db")));
        }
        finally { dir.Delete(true); }
    }
}
