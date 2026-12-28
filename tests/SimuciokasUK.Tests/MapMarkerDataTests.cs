using System.Text.Json;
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
        var js = await ReadDatabaseAsync("map", "markersDB.js");
        var duplicates = Regex.Matches(js, @"^    ""([A-Za-z0-9_]+)"": \{", RegexOptions.Multiline)
            .Select(m => m.Groups[1].Value)
            .GroupBy(key => key)
            .Where(g => g.Count() > 1)
            .Select(g => g.Key)
            .ToList();

        Assert.Empty(duplicates);
    }

    /// <summary>The Beacon solver finds a beacon by its short code, so its pin shows the same code.</summary>
    [Fact]
    public async Task BeaconPins_ShowTheCodeTheSolverUses()
    {
        var pins = Regex.Matches(await ReadDatabaseAsync("map", "markersDB.js"),
                @"""x"": (-?\d+),\s+""y"": -?\d+,\s+""z"": (-?\d+),\s+""text"": ""[^""]*'s beacon \(([A-Za-z-]+)(?:, underground)?\)""")
            .Select(m => (X: int.Parse(m.Groups[1].Value), Z: int.Parse(m.Groups[2].Value), Code: m.Groups[3].Value))
            .ToList();
        using var solver = JsonDocument.Parse(await ReadDatabaseAsync("beacons.json"));

        var missing = solver.RootElement.EnumerateObject()
            .Where(beacon =>
            {
                var at = beacon.Value.GetProperty("location").GetString()!.Split(',').Select(int.Parse).ToArray();
                return !pins.Any(p => p.Code == beacon.Name
                    && Math.Abs(p.X - at[0]) <= 5 && Math.Abs(p.Z - at[2]) <= 5);
            })
            .Select(beacon => beacon.Name)
            .ToList();

        Assert.Empty(missing);
    }

    private static async Task<string> ReadDatabaseAsync(params string[] file)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory).Parent!.Parent!.Parent!.Parent!.Parent!.FullName;
        var path = Path.Combine([root, "wwwroot", "databases", .. file]);
        Assert.True(File.Exists(path), $"could not locate {path}");
        return await File.ReadAllTextAsync(path);
    }
}
