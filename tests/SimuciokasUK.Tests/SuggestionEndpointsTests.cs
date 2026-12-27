using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.Data.Sqlite;
using Xunit;

namespace SimuciokasUK.Tests;

public sealed class SuggestionEndpointsTests : IClassFixture<TestApplicationFactory>
{
    private readonly TestApplicationFactory _factory;

    public SuggestionEndpointsTests(TestApplicationFactory factory)
    {
        _factory = factory;
    }

    private HttpClient ClientForIp(string ip)
    {
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Add("CF-Connecting-IP", ip);
        return client;
    }

    private static MultipartFormDataContent FormWith(string note, params (string Name, byte[] Bytes, string ContentType)[] files)
    {
        var form = new MultipartFormDataContent { { new StringContent(note), "Note" } };
        foreach (var (name, bytes, contentType) in files)
        {
            var file = new ByteArrayContent(bytes);
            file.Headers.ContentType = new MediaTypeHeaderValue(contentType);
            form.Add(file, "Attachments", name);
        }
        return form;
    }

    [Fact]
    public async Task ValidSuggestion_NoAttachments_Returns200()
    {
        var client = ClientForIp("198.51.100.1");

        var response = await client.PostAsync("/api/v2/suggestion/Other", FormWith("hello"));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task InvalidType_Returns400()
    {
        var client = ClientForIp("198.51.100.2");

        var response = await client.PostAsync("/api/v2/suggestion/NotAType", FormWith("x"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<MessageResponse>();
        Assert.Contains("Invalid", body!.message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task DisallowedExtension_Returns400()
    {
        var client = ClientForIp("198.51.100.3");

        var response = await client.PostAsync(
            "/api/v2/suggestion/Map",
            FormWith("x", ("evil.exe", new byte[] { 0, 1, 2 }, "application/octet-stream")));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<MessageResponse>();
        Assert.Contains(".exe", body!.message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task TooManyFiles_Returns400()
    {
        var client = ClientForIp("198.51.100.4");
        var bytes = new byte[] { 0xff };

        // Test config caps MaxFilesPerRequest=3; send 4
        var response = await client.PostAsync(
            "/api/v2/suggestion/Map",
            FormWith("x",
                ("a.png", bytes, "image/png"),
                ("b.png", bytes, "image/png"),
                ("c.png", bytes, "image/png"),
                ("d.png", bytes, "image/png")));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task RateLimit_Returns400_AfterConfiguredHourlyCap()
    {
        var client = ClientForIp("198.51.100.5");

        // Test config caps SuggestionLimitPerHour=5 per type. Send 5 OKs then expect 400.
        for (var i = 0; i < 5; i++)
        {
            var ok = await client.PostAsync("/api/v2/suggestion/Other", FormWith($"hello {i}"));
            Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        }

        var limited = await client.PostAsync("/api/v2/suggestion/Other", FormWith("over"));
        Assert.Equal(HttpStatusCode.BadRequest, limited.StatusCode);
        var body = await limited.Content.ReadFromJsonAsync<MessageResponse>();
        Assert.Contains("limit", body!.message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task TypeNormalization_AcceptsCaseInsensitive()
    {
        var client = ClientForIp("198.51.100.6");

        var response = await client.PostAsync("/api/v2/suggestion/oTher", FormWith("hello"));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task MapPinSuggestion_IsStoredWithItsType()
    {
        var client = ClientForIp("198.51.100.7");

        var response = await client.PostAsync("/api/v2/suggestion/MapPin", FormWith("Pin report\nPin: Brimhaven Charter"));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var conn = new SqliteConnection($"Data Source={_factory.DbPath}");
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Type FROM Suggestions WHERE IPAddress = @ip ORDER BY Id DESC LIMIT 1;";
        cmd.Parameters.AddWithValue("@ip", "198.51.100.7");
        Assert.Equal("MapPin", cmd.ExecuteScalar() as string);
    }

    [Fact]
    public async Task ValidSuggestion_WithImageAttachment_PersistsPathAndFile()
    {
        var client = ClientForIp("198.51.100.10");

        // Arbitrary bytes — the server doesn't validate magic. We just verify the
        // exact bytes round-trip through the multipart envelope onto disk.
        var imageBytes = new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0xDE, 0xAD, 0xBE, 0xEF };

        var response = await client.PostAsync(
            "/api/v2/suggestion/Map",
            FormWith("with image", ("roundtrip.png", imageBytes, "image/png")));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        // Inspect the test DB directly — AttachmentPaths is comma-joined relative URLs.
        string? attachmentPaths;
        using (var conn = new SqliteConnection($"Data Source={_factory.DbPath}"))
        {
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT AttachmentPaths FROM Suggestions WHERE IPAddress = @ip ORDER BY Id DESC LIMIT 1;";
            cmd.Parameters.AddWithValue("@ip", "198.51.100.10");
            attachmentPaths = cmd.ExecuteScalar() as string;
        }

        Assert.False(string.IsNullOrEmpty(attachmentPaths));
        Assert.StartsWith("/uploads/", attachmentPaths);
        Assert.EndsWith("_roundtrip.png", attachmentPaths);

        // Resolve to physical path and verify the bytes match what we sent.
        var relative = attachmentPaths!["/uploads/".Length..];
        var physicalPath = Path.Combine(_factory.ContentRoot, "uploads", relative);
        Assert.True(File.Exists(physicalPath), $"Expected uploaded file at {physicalPath}");

        try
        {
            var actualBytes = await File.ReadAllBytesAsync(physicalPath);
            Assert.Equal(imageBytes, actualBytes);
        }
        finally
        {
            // Don't leave files in the project's uploads/ directory between runs.
            try { File.Delete(physicalPath); } catch { /* best effort */ }
        }
    }

    private sealed record MessageResponse(string message);
}
