using System.Text.RegularExpressions;
using Xunit;

namespace SimuciokasUK.Tests;

/// <summary>
/// markersDB.js is a JS object literal keyed by marker group. A repeated key
/// isn't an error in JS: the later group silently replaces the earlier one, so
/// its pins vanish and its points show up under the wrong sidebar entry.
/// </summary>
public sealed class MapMarkerDataTests
{
    [Fact]
    public async Task MarkersDB_HasNoDuplicateGroupKeys()
    {
        var path = Path.Combine(
            new DirectoryInfo(AppContext.BaseDirectory).Parent!.Parent!.Parent!.Parent!.Parent!.FullName,
            "wwwroot", "databases", "map", "markersDB.js");
        Assert.True(File.Exists(path), $"could not locate markersDB.js at {path}");

        var js = await File.ReadAllTextAsync(path);
        var duplicates = Regex.Matches(js, @"^    ""([A-Za-z0-9_]+)"": \{", RegexOptions.Multiline)
            .Select(m => m.Groups[1].Value)
            .GroupBy(key => key)
            .Where(g => g.Count() > 1)
            .Select(g => g.Key)
            .ToList();

        Assert.Empty(duplicates);
    }
}
