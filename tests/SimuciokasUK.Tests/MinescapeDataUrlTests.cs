using System.Text.RegularExpressions;
using Xunit;

namespace SimuciokasUK.Tests;

/// <summary>
/// /Minescape hands data.js versioned URLs for its lookup tables. Prod's
/// Cloudflare tells browsers to keep plain /Data files for a year, so without a
/// content hash in the URL an edited table never reaches returning visitors.
/// </summary>
public sealed class MinescapeDataUrlTests : IClassFixture<TestApplicationFactory>
{
    private static readonly string[] Tables = { "anagrams", "beacons", "chests", "hotcold", "maps" };

    private readonly HttpClient _client;

    public MinescapeDataUrlTests(TestApplicationFactory factory)
    {
        _client = factory.CreateClient();
    }

    [Fact]
    public async Task EveryLookupTable_HasAVersionedUrl_ThatTheScriptAndPreloadShare()
    {
        var html = await _client.GetStringAsync("/Minescape");

        foreach (var table in Tables)
        {
            var attr = Regex.Match(html, $"data-{table}=\"([^\"]+)\"");
            Assert.True(attr.Success, $"no data-{table} attribute on the bundle's script tag");
            var url = attr.Groups[1].Value;
            Assert.Matches($"^/databases/{table}\\.json\\?v=[A-Za-z0-9_-]+$", url);
            Assert.Contains($"<link rel=\"preload\" href=\"{url}\"", html);

            var response = await _client.GetAsync(url);
            response.EnsureSuccessStatusCode();
            Assert.Contains("immutable", response.Headers.CacheControl?.ToString());
        }
    }
}
