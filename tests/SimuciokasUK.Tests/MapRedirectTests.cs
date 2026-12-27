using System.Net;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace SimuciokasUK.Tests;

/// <summary>
/// /MapNoOverlay is the old URL of /Map?overlay=false; links to it, and to the
/// even older /Minescape/MapNoOverlay, must keep landing on the panel-less map.
/// </summary>
public sealed class MapRedirectTests : IClassFixture<TestApplicationFactory>
{
    private readonly HttpClient _client;

    public MapRedirectTests(TestApplicationFactory factory)
    {
        _client = factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
    }

    [Theory]
    [InlineData("/MapNoOverlay", HttpStatusCode.Redirect)]
    [InlineData("/MapNoOverlay/", HttpStatusCode.Redirect)]
    [InlineData("/Minescape/MapNoOverlay", HttpStatusCode.MovedPermanently)]
    public async Task OldNoOverlayUrls_RedirectToMapWithoutOverlay(string path, HttpStatusCode expected)
    {
        var response = await _client.GetAsync(path);

        Assert.Equal(expected, response.StatusCode);
        Assert.Equal("/Map?overlay=false", response.Headers.Location?.OriginalString);
    }

    [Fact]
    public async Task NoOverlayRedirect_KeepsTheQueryString()
    {
        var response = await _client.GetAsync("/MapNoOverlay/?foo=1");

        var location = response.Headers.Location?.OriginalString ?? "";
        Assert.StartsWith("/Map?", location);
        Assert.Contains("foo=1", location);
        Assert.Contains("overlay=false", location);
    }
}
