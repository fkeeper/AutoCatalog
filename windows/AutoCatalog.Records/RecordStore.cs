using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;
namespace AutoCatalog.Records;

public sealed record Scope(string Platform, string Account, string Conversation, string Endpoint);
public sealed record Change(string Id, long Revision, bool Favorite, string? Alias);
public sealed record Reading(string Id, double Offset);
public sealed record State(List<Change> Annotations, Reading? Position, bool Folded = false, bool HasPreference = false);
public sealed class RecordStore
{
    private readonly string connection;
    private readonly byte[] key;
    private static readonly Regex Digest = new("^[0-9a-f]{64}\\z", RegexOptions.CultureInvariant);
    private static byte[] Protect(string value) => ProtectedData.Protect(Encoding.UTF8.GetBytes(value), null, DataProtectionScope.CurrentUser);
    private static string Open(byte[] value) => Encoding.UTF8.GetString(ProtectedData.Unprotect(value, null, DataProtectionScope.CurrentUser));
    public RecordStore(string directory)
    {
        Directory.CreateDirectory(directory);
        connection = new SqliteConnectionStringBuilder { DataSource = Path.Combine(directory, "records.db"), Pooling = false, DefaultTimeout = (int)Math.Ceiling(Settings.Default.Storage.TimeoutMs / 1000d) }.ToString();
        using var db = Connect();
        using var journal = Command(db, "PRAGMA journal_mode=WAL;");
        journal.ExecuteNonQuery();
        using var tx = db.BeginTransaction();
        using var version = Command(db, "PRAGMA user_version;");
        version.Transaction = tx;
        long current = (long)version.ExecuteScalar()!;
        if (current > 1) throw new InvalidDataException();
        if (current == 0)
        {
            using var schema = Command(db, """
 CREATE TABLE meta(secret BLOB NOT NULL);
 CREATE TABLE annotations(scope TEXT,item TEXT,ref BLOB,rev INTEGER,fav INTEGER,alias BLOB,PRIMARY KEY(scope,item));
 CREATE TABLE positions(scope TEXT PRIMARY KEY,ref BLOB,offset REAL);
 CREATE TABLE preferences(scope TEXT PRIMARY KEY,folded INTEGER);
 INSERT INTO meta VALUES ($secret);
 PRAGMA user_version=1;
 """, ("$secret", ProtectedData.Protect(RandomNumberGenerator.GetBytes(32), null, DataProtectionScope.CurrentUser)));
            schema.Transaction = tx; schema.ExecuteNonQuery();
        }
        using var secret = Command(db, "SELECT secret FROM meta");
        secret.Transaction = tx;
        key = ProtectedData.Unprotect((byte[])secret.ExecuteScalar()!, null, DataProtectionScope.CurrentUser);
        tx.Commit();
    }
    private SqliteConnection Connect()
    {
        var db = new SqliteConnection(connection);
        db.Open(); return db;
    }
    private static SqliteCommand Command(SqliteConnection db, string sql, params (string name, object? value)[] values)
    {
        var cmd = db.CreateCommand(); cmd.CommandText = sql;
        foreach (var (name, value) in values) cmd.Parameters.AddWithValue(name, value ?? DBNull.Value);
        return cmd;
    }
    private string Token(string value) => Convert.ToHexString(HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(value)));
    private string Partition(Scope s, bool local = false, bool preferences = false)
    {
        if (s.Platform is not ("chatgpt" or "gemini") || !Digest.IsMatch(s.Account) || !Digest.IsMatch(s.Conversation)
        || !Regex.IsMatch(s.Endpoint, @"\A(chrome|edge)(-[a-f0-9]{32})?\z|\Awindows\z") || (s.Endpoint == "windows" && s.Platform != "chatgpt")) throw new ArgumentException();
        return Token($"v1|{s.Platform}|{s.Account}|{(preferences ? "" : s.Conversation)}|{(local ? s.Endpoint : "")}");
    }
    // Only encrypted references and user-authored labels may enter the database.
    public State Read(Scope s, int offset = 0)
    {
        if (offset < 0) throw new ArgumentException();
        using var db = Connect();
        using var query = Command(db, "SELECT ref,rev,fav,alias FROM annotations WHERE scope=$s ORDER BY item LIMIT 32 OFFSET $o", ("$s", Partition(s)), ("$o", offset));
        List<Change> entries = [];
        using (var reader = query.ExecuteReader())
        {
            while (reader.Read()) entries.Add(new(Open((byte[])reader[0]), reader.GetInt64(1), reader.GetBoolean(2), reader.IsDBNull(3) ? null : Open((byte[])reader[3])));
        }
        using var pos = Command(db, "SELECT ref,offset FROM positions WHERE scope=$s", ("$s", Partition(s, true)));
        using var row = pos.ExecuteReader();
        Reading? reading = row.Read() ? new(Open((byte[])row[0]), row.GetDouble(1)) : null;
        using var pref = Command(db, "SELECT folded FROM preferences WHERE scope=$s", ("$s", Partition(s, true, true)));
        var folded = pref.ExecuteScalar();
        return new(entries, reading, folded is 1L, folded != null);
    }
    public void Set(Scope s, Change c)
    {
        if (!Digest.IsMatch(c.Id) || c.Revision < 0 || c.Alias?.Length > 512) throw new ArgumentException();
        var scope = Partition(s);
        using var db = Connect();
        // A stale writer must never recreate a removed title or lose a concurrent favorite.
        using var cmd = Command(db, c.Revision == 0 ?
        "INSERT OR IGNORE INTO annotations VALUES($s,$i,$ref,1,$fav,$a)" :
        "UPDATE annotations SET fav=$fav,alias=$a,rev=rev+1 WHERE scope=$s AND item=$i AND rev=$rev",
        ("$s", scope), ("$i", Token(scope + c.Id)), ("$ref", Protect(c.Id)), ("$fav", c.Favorite), ("$a", c.Alias == null ? null : Protect(c.Alias)), ("$rev", c.Revision));
        if (cmd.ExecuteNonQuery() != 1) throw new InvalidOperationException("REVISION_CONFLICT");
    }
    public void Position(Scope s, Reading p)
    {
        if (!Digest.IsMatch(p.Id) || !double.IsFinite(p.Offset) || p.Offset < 0 || p.Offset > 1) throw new ArgumentException();
        using var db = Connect();
        using var cmd = Command(db, "INSERT OR REPLACE INTO positions VALUES($s,$i,$o)", ("$s", Partition(s, true)), ("$i", Protect(p.Id)), ("$o", p.Offset));
        cmd.ExecuteNonQuery();
    }
    public void Preferences(Scope s, bool folded)
    {
        using var db = Connect();
        using var cmd = Command(db, "INSERT OR REPLACE INTO preferences VALUES($s,$f)", ("$s", Partition(s, true, true)), ("$f", folded));
        cmd.ExecuteNonQuery();
    }
}
