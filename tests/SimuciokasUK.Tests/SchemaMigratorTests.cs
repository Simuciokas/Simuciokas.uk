using Dapper;
using Microsoft.Data.Sqlite;
using SimuciokasUK.Helpers;
using Xunit;

namespace SimuciokasUK.Tests;

public sealed class SchemaMigratorTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(
        Path.GetTempPath(),
        $"simuciokas-migrator-{Guid.NewGuid():N}.db");

    private SqliteConnection NewConnection()
    {
        var conn = new SqliteConnection($"Data Source={_dbPath}");
        conn.Open();
        return conn;
    }

    [Fact]
    public void FreshDb_AppliesAllMigrationsAndRecordsVersions()
    {
        using (var conn = NewConnection())
        {
            SchemaMigrator.Run(conn);
        }

        using var verify = NewConnection();
        var versions = verify.Query<int>("SELECT Version FROM SchemaVersion ORDER BY Version;").ToList();
        Assert.Equal(new[] { 1, 2, 3 }, versions);

        // v1 created the two tables
        Assert.NotNull(TableExists(verify, "Feedback"));
        Assert.NotNull(TableExists(verify, "Suggestions"));

        // v2 added AttachmentPaths
        var cols = verify.Query<string>("SELECT name FROM pragma_table_info('Suggestions');").ToList();
        Assert.Contains("AttachmentPaths", cols);

        // v3 created the indexes
        var indexes = verify.Query<string>("SELECT name FROM sqlite_master WHERE type='index';").ToList();
        Assert.Contains("IX_Suggestions_IP_Type_Created", indexes);
        Assert.Contains("IX_Feedback_IP_Created", indexes);
    }

    [Fact]
    public void LegacyDb_NoSchemaVersionTable_BackfillsAppliedVersions()
    {
        // Simulate a pre-versioned prod database: tables already exist (with the
        // v1 + v2 shape) but there's no SchemaVersion row to prove they did.
        using (var seed = NewConnection())
        {
            seed.Execute(@"
                CREATE TABLE Feedback (
                    Id INTEGER PRIMARY KEY AUTOINCREMENT,
                    IPAddress TEXT,
                    Rating INTEGER NOT NULL,
                    Notes TEXT,
                    Created TEXT NOT NULL
                );
                CREATE TABLE Suggestions (
                    Id INTEGER PRIMARY KEY AUTOINCREMENT,
                    IPAddress TEXT,
                    Type TEXT,
                    Notes TEXT,
                    Created TEXT NOT NULL,
                    AttachmentPaths TEXT
                );");
        }

        using (var conn = NewConnection())
        {
            SchemaMigrator.Run(conn);
        }

        using var verify = NewConnection();
        var versions = verify.Query<int>("SELECT Version FROM SchemaVersion ORDER BY Version;").ToList();
        // v1 + v2 were already present → backfilled. v3 (indexes) is new → applied.
        Assert.Equal(new[] { 1, 2, 3 }, versions);
    }

    [Fact]
    public void LegacyDb_OnlyV1Tables_BackfillsV1ButAppliesV2AndV3()
    {
        // Simulate an even older DB: tables exist but without AttachmentPaths.
        using (var seed = NewConnection())
        {
            seed.Execute(@"
                CREATE TABLE Feedback (
                    Id INTEGER PRIMARY KEY AUTOINCREMENT,
                    IPAddress TEXT,
                    Rating INTEGER NOT NULL,
                    Notes TEXT,
                    Created TEXT NOT NULL
                );
                CREATE TABLE Suggestions (
                    Id INTEGER PRIMARY KEY AUTOINCREMENT,
                    IPAddress TEXT,
                    Type TEXT,
                    Notes TEXT,
                    Created TEXT NOT NULL
                );");
        }

        using (var conn = NewConnection())
        {
            SchemaMigrator.Run(conn);
        }

        using var verify = NewConnection();
        var versions = verify.Query<int>("SELECT Version FROM SchemaVersion ORDER BY Version;").ToList();
        Assert.Equal(new[] { 1, 2, 3 }, versions);

        var cols = verify.Query<string>("SELECT name FROM pragma_table_info('Suggestions');").ToList();
        Assert.Contains("AttachmentPaths", cols);
    }

    [Fact]
    public void IsIdempotent_RunningTwiceDoesNotReapplyMigrations()
    {
        using (var conn = NewConnection())
        {
            SchemaMigrator.Run(conn);
            // Drop a sentinel row into the SchemaVersion table to detect re-runs.
            conn.Execute("UPDATE SchemaVersion SET Applied = '__sentinel__' WHERE Version = 2;");
        }

        using (var conn = NewConnection())
        {
            SchemaMigrator.Run(conn);
        }

        using var verify = NewConnection();
        var applied = verify.QuerySingle<string>(
            "SELECT Applied FROM SchemaVersion WHERE Version = 2;");
        Assert.Equal("__sentinel__", applied);
    }

    private static string? TableExists(SqliteConnection conn, string name) =>
        conn.QueryFirstOrDefault<string>(
            "SELECT name FROM sqlite_master WHERE type='table' AND name=@name;",
            new { name });

    public void Dispose()
    {
        try { if (File.Exists(_dbPath)) File.Delete(_dbPath); } catch { /* best effort */ }
    }
}
