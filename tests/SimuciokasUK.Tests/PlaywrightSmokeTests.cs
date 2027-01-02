using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using Xunit;
using static Microsoft.Playwright.Assertions;

namespace SimuciokasUK.Tests;

[Trait("Category", "E2E")]
public sealed class PlaywrightSmokeTests : IClassFixture<PlaywrightFixture>
{
    private readonly PlaywrightFixture _fx;

    public PlaywrightSmokeTests(PlaywrightFixture fx)
    {
        _fx = fx;
    }

    private static string FixturePath(params string[] parts) =>
        Path.Combine(AppContext.BaseDirectory, "fixtures", Path.Combine(parts));

    private async Task<(IBrowserContext, IPage)> OpenAsync(string path = "/")
    {
        var (ctx, page) = await _fx.NewPageAsync();
        // Wait until the bundle's data.js Promise.allSettled has resolved and
        // each solver module has attached its input listeners. Defer-loaded
        // scripts run after DOMContentLoaded, so the default "load" criterion
        // returns too early — especially against the dev tunnel.
        var response = await page.GotoAsync(path, new() { WaitUntil = WaitUntilState.NetworkIdle });
        Assert.NotNull(response);
        Assert.Equal(200, response!.Status);
        return (ctx, page);
    }

    // ---------- Static pages ----------

    [Fact]
    public async Task Home_Loads()
    {
        var (ctx, page) = await OpenAsync("/");
        await using var _ = ctx;
        await Expect(page).ToHaveTitleAsync(new System.Text.RegularExpressions.Regex("Simuciokas\\.uk"));
    }

    [Fact]
    public async Task Privacy_Loads_AndHasContent()
    {
        var (ctx, page) = await OpenAsync("/Privacy");
        await using var _ = ctx;
        await Expect(page.Locator("h1")).ToHaveTextAsync("Privacy Policy");
        await Expect(page.Locator("h2", new() { HasTextString = "What is stored" })).ToBeVisibleAsync();
    }

    // ---------- Tabs ----------

    [Fact]
    public async Task Minescape_Tabs_SwitchOnRadioClick()
    {
        var (ctx, page) = await OpenAsync("/Minescape");
        await using var _ = ctx;

        await Expect(page.Locator("#Puzzle")).ToBeVisibleAsync();
        await Expect(page.Locator("#Anagram")).ToBeHiddenAsync();

        await page.Locator("label[for=rAnagram]").ClickAsync();
        await Expect(page.Locator("#Anagram")).ToBeVisibleAsync();
        await Expect(page.Locator("#Puzzle")).ToBeHiddenAsync();

        await page.Locator("label[for=rBeacon]").ClickAsync();
        await Expect(page.Locator("#Beacon")).ToBeVisibleAsync();
        await Expect(page.Locator("#Anagram")).ToBeHiddenAsync();
    }

    [Fact]
    public async Task Minescape_FetchesEachLookupTableOnce_ByItsVersionedUrl()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        var requested = new List<string>();
        page.Request += (_, request) => requested.Add(new Uri(request.Url).PathAndQuery);

        await page.GotoAsync("/Minescape", new() { WaitUntil = WaitUntilState.NetworkIdle });

        foreach (var table in new[] { "anagrams", "beacons", "chests", "hotcold", "maps" })
        {
            // The preload and data.js's fetch share one URL, so one request.
            Assert.Single(requested, url => url.StartsWith($"/databases/{table}.json?v="));
            Assert.DoesNotContain(requested, url => url.StartsWith($"/Data/{table}.json"));
        }
    }

    // ---------- Typeahead solvers ----------

    [Fact]
    public async Task Anagram_Typeahead_FindsAndSelectsRealEntry()
    {
        var (ctx, page) = await OpenAsync("/Minescape#Anagram");
        await using var _ = ctx;

        await page.Locator("#AnagramInput").FillAsync("Lilal");
        var results = page.Locator("#searchResultsAnagram div");
        await Expect(results.First).ToHaveTextAsync("Lilal");

        await results.First.ClickAsync();
        await Expect(page.Locator("#solution-anagram-name")).ToHaveTextAsync("Lalli");
        await Expect(page.Locator("#solution-anagram-url")).ToHaveTextAsync("-1741, 74, -1056");
    }

    [Fact]
    public async Task Beacon_Typeahead_FindsAndSelectsRealEntry()
    {
        var (ctx, page) = await OpenAsync("/Minescape#Beacon");
        await using var _ = ctx;

        await page.Locator("#BeaconInput").FillAsync("Al-");
        var results = page.Locator("#searchResultsBeacon div");
        await Expect(results.First).ToBeVisibleAsync();

        await results.First.ClickAsync();
        await Expect(page.Locator("#solution-beacon-url")).ToHaveTextAsync("-115, 69, 279");
    }

    // ---------- Cypher ----------

    [Fact]
    public async Task Cypher_DecodesShiftedAnagramId()
    {
        var (ctx, page) = await OpenAsync("/Minescape#Cypher");
        await using var _ = ctx;

        // The anagrams JSON has an entry with id "doomsayer". Cypher tries
        // every Caesar shift, so unshifted input must produce a direct match.
        await page.Locator("#CypherInput").FillAsync("doomsayer");

        await Expect(page.Locator("#solution-cypher-name")).ToHaveTextAsync("doomsayer");
        await Expect(page.Locator("#solution-cypher-url")).ToHaveTextAsync("-311, 68, 138");
    }

    [Fact]
    public async Task Cypher_DecodesNonZeroShift()
    {
        var (ctx, page) = await OpenAsync("/Minescape#Cypher");
        await using var _ = ctx;

        // "lalli" shifted +3 => "odoool"... wait: l->o a->d l->o l->o i->l => "odool"
        // (5 chars, still >= MIN_CIPHER_LENGTH). The cypher tries all 26 shifts so
        // shift 23 will produce "lalli" from "odool" and match the anagram entry.
        await page.Locator("#CypherInput").FillAsync("odool");
        await Expect(page.Locator("#solution-cypher-name")).ToHaveTextAsync("lalli");
    }

    // ---------- Suggestion modal ----------

    [Fact]
    public async Task Suggestion_Modal_OpensFromNavbarAndSubmits()
    {
        var (ctx, page) = await OpenAsync("/Minescape");
        await using var _ = ctx;

        await page.Locator("button[data-suggestion]").ClickAsync();
        await Expect(page.Locator("#suggestionModal")).ToBeVisibleAsync();

        // Tag the note so it's easy to spot if these end up against a real DB.
        var marker = $"[E2E TEST {DateTime.UtcNow:yyyy-MM-ddTHH:mm:ssZ}] playwright suggestion";
        await page.Locator("#suggestionNote").FillAsync(marker);
        await page.Locator("#suggestionSubmit").ClickAsync();

        // The endpoint either accepts the suggestion or returns the rate-limit
        // message. When E2E_BASE_URL points at a real deploy and the cap (5/hr
        // per IP per type) is exhausted, treat the limit reply as "the form
        // worked"; otherwise insist on success.
        var msg = page.Locator("#suggestionMessage");
        await Expect(msg).ToBeVisibleAsync(new() { Timeout = 5000 });
        var text = (await msg.InnerTextAsync()).ToLowerInvariant();
        if (_fx.IsExternalTarget && text.Contains("limit reached"))
            return;
        Assert.Contains("submitted", text);
    }

    // ---------- Map ----------

    [Fact]
    public async Task Map_TierRadioRendersCards()
    {
        var (ctx, page) = await OpenAsync("/Minescape#Map");
        await using var _ = ctx;

        await Expect(page.Locator("#Map")).ToBeVisibleAsync();
        await Expect(page.Locator("#solution-map > label").First).ToBeVisibleAsync();
    }

    [Fact]
    public async Task Map_EveryClueCard_HasAPictureOrTheNoImageOne()
    {
        var (ctx, page) = await OpenAsync("/Minescape#Map");
        await using var _ = ctx;

        foreach (var (tier, withoutPicture) in new[] { ("Beginner", 0), ("Easy", 0), ("Medium", 0), ("Hard", 2), ("Elite", 1) })
        {
            await page.Locator($"label[for=r{tier}M]").ClickAsync();
            var images = page.Locator("#solution-map img");
            await Expect(images.First).ToHaveAttributeAsync("alt", new Regex($"_{tier.ToLowerInvariant()}_"));
            var broken = await images.EvaluateAllAsync<string[]>(@"async images => {
                await Promise.all(images.map(image => image.decode().catch(() => {})));
                return images.filter(image => !image.naturalWidth).map(image => image.src);
            }");
            Assert.Empty(broken);
            await Expect(page.GetByAltText("No image", new() { Exact = true })).ToHaveCountAsync(withoutPicture);
        }

        await page.GetByAltText("No image", new() { Exact = true }).ClickAsync();
        await Expect(page.Locator("#solution-map-map iframe"))
            .ToHaveAttributeAsync("src", "/Map?overlay=false#/109/70/504/-2/minescape/minescape");
    }

    // ---------- HotCold (synthetic) ----------

    [Fact]
    public async Task HotCold_TrySolve_FiltersByDistance()
    {
        var (ctx, page) = await OpenAsync("/Minescape#HotCold");
        await using var _ = ctx;

        // hotcold.js parses x and z from a map URL using regex `#/(-*\d+)/-*\d+/(-*\d+)`.
        // Build a synthetic URL pointing at the origin and give a small distance,
        // then click the solve button.
        await page.Locator("#HotColdMap").FillAsync("/Map/#/0/0/0/-2/minescape/minescape");
        await page.Locator("#HotColdMap").BlurAsync(); // triggers change-driven UpdateLabels()
        await page.Locator("#HotColdDistance").FillAsync("500");
        await page.Locator("#HotColdSolve").ClickAsync();

        // After solve, the possible-locations header text reflects how many items
        // were filtered in for the current tier.
        await Expect(page.Locator("#solution-hotcold-header")).ToContainTextAsync("Possible Locations");
    }

    // ---------- GE (with API mocked at the network layer) ----------

    [Fact]
    public async Task GE_RendersInitialOffersFromMockedApi()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;

        var mockExchange = JsonSerializer.Serialize(new[]
        {
            new { symbol = "MS.IRON_ORE", buy = new { name = "Iron Ore" } },
            new { symbol = "MS.COAL",     buy = new { name = "Coal" } },
        });
        var mockSell = JsonSerializer.Serialize(new[]
        {
            new { symbol = "MS.IRON_ORE", type = "sell", price = 100, amount = 5, user = "alice", timestamp = 1_700_000_000 },
        });
        var mockBuy = JsonSerializer.Serialize(new[]
        {
            new { symbol = "MS.COAL", type = "buy", price = 80, amount = 12, user = "bob", timestamp = 1_700_000_500 },
        });

        await ctx.RouteAsync("**/exchange/", async route =>
            await route.FulfillAsync(new() { ContentType = "application/json", Body = mockExchange }));
        await ctx.RouteAsync("**/exchange/orders/MS.*/sell?*", async route =>
            await route.FulfillAsync(new() { ContentType = "application/json", Body = mockSell }));
        await ctx.RouteAsync("**/exchange/orders/MS.*/buy?*", async route =>
            await route.FulfillAsync(new() { ContentType = "application/json", Body = mockBuy }));

        await page.GotoAsync("/Minescape#GE");

        // GE Startup() merges sell+buy into the initial offers table, sorted by timestamp desc.
        // The buy row (timestamp 1_700_000_500) is newer, so Coal should appear first.
        // Don't assert on the username — it's resolved through a separate API call we
        // haven't mocked, so the cell will read "undefined".
        var firstRow = page.Locator("#detailsTable tbody tr").First;
        await Expect(firstRow).ToContainTextAsync("Coal", new() { Timeout = 10_000 });
        await Expect(page.Locator("#detailsTable tbody tr")).ToHaveCountAsync(2);
        await Expect(page.Locator("#detailsTable tbody")).ToContainTextAsync("Iron Ore");
    }

    // Opens one item in the GE tab with its offers and daily chart mocked, and
    // returns the page. Usernames resolve to the user id.
    private async Task<(IBrowserContext, IPage)> OpenGeItemAsync(object offers, object candles)
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await MockGeItemAsync(ctx, offers, candles);

        await page.GotoAsync("/Minescape#GE", new() { WaitUntil = WaitUntilState.NetworkIdle });
        await page.Locator("#searchInput").FillAsync("Test Item");
        await page.Locator("#searchResults div", new() { HasTextString = "Test Item" }).First.ClickAsync();
        await Expect(page.Locator("#viewLatestOffers")).ToBeVisibleAsync(new() { Timeout = 10_000 });
        return (ctx, page);
    }

    // Mocks the GE API with one item, "Test Item" (MS_TEST_ITEM), and its
    // offers and daily chart.
    private static async Task MockGeItemAsync(IBrowserContext ctx, object offers, object candles)
    {
        var exchange = JsonSerializer.Serialize(new[] { new { symbol = "MS_TEST_ITEM", buy = new { name = "Test Item" } } });
        await ctx.RouteAsync(new System.Text.RegularExpressions.Regex(@"/exchange/$"), route =>
            route.FulfillAsync(new() { ContentType = "application/json", Body = exchange }));
        // The first page has every offer, the ones after it are empty.
        var sides = JsonSerializer.SerializeToElement(offers);
        await ctx.RouteAsync(new System.Text.RegularExpressions.Regex(@"/exchange/orders/[^/]*MS_TEST_ITEM[^/]*/(buy|sell)\?"), route =>
        {
            var url = new Uri(route.Request.Url);
            var side = sides.GetProperty(url.AbsolutePath.Split('/').Last());
            return route.FulfillAsync(new() { ContentType = "application/json", Body = url.Query.Contains("page=1&") ? side.GetRawText() : "[]" });
        });
        await ctx.RouteAsync(new System.Text.RegularExpressions.Regex(@"/exchange/symbol/MS_TEST_ITEM/candles"), route =>
            route.FulfillAsync(new() { ContentType = "application/json", Body = JsonSerializer.Serialize(candles) }));
        await ctx.RouteAsync(new System.Text.RegularExpressions.Regex(@"/users/(\w+)$"), route =>
            route.FulfillAsync(new() { ContentType = "application/json", Body = JsonSerializer.Serialize(new { name = route.Request.Url.Split('/').Last() }) }));
    }

    private static readonly object TestItemOffers = new
    {
        buy = new[] { Offer("buy", 10, 220_000, "alice") },
        sell = new[] { Offer("sell", 1, 1_000_000, "carol") },
    };
    private static readonly object TestItemCandles = new[]
    {
        new { timestamp = 1_790_000_000_000, open = 500_000, high = 500_000, low = 500_000, close = 500_000, volume = 2 },
    };

    [Fact]
    public async Task GE_ItemLink_OpensTheItem_AndTheAddressFollowsTheView()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await MockGeItemAsync(ctx, TestItemOffers, TestItemCandles);

        await page.GotoAsync("/Minescape#GE/MS_TEST_ITEM", new() { WaitUntil = WaitUntilState.NetworkIdle });
        await Expect(page.Locator("#viewLatestOffers")).ToBeVisibleAsync(new() { Timeout = 10_000 });
        await Expect(page.Locator("#searchInput")).ToHaveValueAsync("Test Item");
        await Expect(page.Locator("#detailsTable tbody tr")).ToHaveCountAsync(2);
        Assert.EndsWith("/Minescape#GE/MS_TEST_ITEM", page.Url);

        await page.Locator("#viewLatestOffers").ClickAsync();
        await Expect(page).ToHaveURLAsync(new System.Text.RegularExpressions.Regex("/Minescape#GE$"));

        await page.Locator("#searchInput").FillAsync("Test Item");
        await page.Locator("#searchResults div", new() { HasTextString = "Test Item" }).First.ClickAsync();
        await Expect(page).ToHaveURLAsync(new System.Text.RegularExpressions.Regex("/Minescape#GE/MS_TEST_ITEM$"));
    }

    [Fact]
    public async Task GE_RowMenu_CopiesTheItemLinkAndText()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await ctx.GrantPermissionsAsync(new[] { "clipboard-read", "clipboard-write" });
        await MockGeItemAsync(ctx, TestItemOffers, TestItemCandles);
        await page.GotoAsync("/Minescape#GE/MS_TEST_ITEM", new() { WaitUntil = WaitUntilState.NetworkIdle });
        var buyRow = page.Locator("#detailsTable tbody tr", new() { HasTextString = "alice" });
        await Expect(buyRow).ToBeVisibleAsync(new() { Timeout = 10_000 });

        await buyRow.ClickAsync(new() { Button = MouseButton.Right });
        await page.Locator(".ge-row-menu button", new() { HasTextString = "Copy text" }).ClickAsync();
        await Expect(page.Locator(".ge-copy-toast")).ToHaveTextAsync("Text copied");
        Assert.Equal("Test Item - 220,000", await page.EvaluateAsync<string>("navigator.clipboard.readText()"));
        await Expect(page.Locator(".ge-row-menu")).ToHaveCountAsync(0);

        await buyRow.ClickAsync(new() { Button = MouseButton.Right });
        await page.Locator(".ge-row-menu button", new() { HasTextString = "Copy link" }).ClickAsync();
        var link = await page.EvaluateAsync<string>("navigator.clipboard.readText()");
        Assert.EndsWith("/Minescape#GE/MS_TEST_ITEM", link);
        Assert.StartsWith("http", link);

        // Escape closes the menu without copying.
        await buyRow.ClickAsync(new() { Button = MouseButton.Right });
        await page.Keyboard.PressAsync("Escape");
        await Expect(page.Locator(".ge-row-menu")).ToHaveCountAsync(0);
    }

    [Theory]
    [InlineData("Anagram", "Carpet Ahoy", "solution-anagram-tip", "Varrock behind hole")]
    [InlineData("Beacon", "Bur", "solution-beacon-tip", "Skills Necklace to Warrior's Guild / Taverley")]
    [InlineData("Chest", "Careful! It might erupt at any time.", "solution-chest-tip", "Glory Amulet to Karamja")]
    public async Task ClueLink_OpensTheEntry_AndPickingOneUpdatesTheAddress(string tab, string entry, string tipId, string tip)
    {
        var (ctx, page) = await OpenAsync($"/Minescape#{tab}/{Uri.EscapeDataString(entry)}");
        await using var _ = ctx;

        await Expect(page.Locator($"#{tab}")).ToBeVisibleAsync();
        await Expect(page.Locator($"#{tab}Input")).ToHaveValueAsync(entry);
        await Expect(page.Locator($"#{tipId}")).ToHaveTextAsync(tip);
        await Expect(page.Locator($"#searchResults{tab}")).ToBeHiddenAsync();

        // A link pasted into the address bar applies without a reload.
        await page.EvaluateAsync($"location.hash = '#{tab}'");
        await page.Locator($"#{tab}Input").FillAsync("");
        await page.EvaluateAsync($"location.hash = '#{tab}/' + encodeURIComponent({JsonSerializer.Serialize(entry)})");
        await Expect(page.Locator($"#{tab}Input")).ToHaveValueAsync(entry);

        // Picking from the dropdown puts the entry in the address.
        await page.EvaluateAsync($"history.replaceState(null, '', '#{tab}')");
        await page.Locator($"#{tab}Input").FillAsync(entry);
        await page.Locator($"#searchResults{tab} div").Filter(new()
        {
            HasTextRegex = new System.Text.RegularExpressions.Regex("^" + System.Text.RegularExpressions.Regex.Escape(entry) + "$"),
        }).ClickAsync();
        Assert.Equal($"#{tab}/{entry}", await page.EvaluateAsync<string>("decodeURIComponent(location.hash)"));
    }

    private static object Offer(string type, int amount, long price, string user) =>
        new { id = $"{type}-{user}-{price}", type, amount, price, user, timestamp = 1_790_000_000_000 };

    [Fact]
    public async Task GE_ItemView_CollapsesOffersFarFromTheLastTrade()
    {
        var offers = new
        {
            buy = new[] { Offer("buy", 10, 220_000, "alice"), Offer("buy", 1, 1, "bob") },
            sell = new[] { Offer("sell", 1, 1_000_000, "carol"), Offer("sell", 1, 13_900_000, "dave") },
        };
        var candles = new[] { new { timestamp = 1_790_000_000_000, open = 500_000, high = 500_000, low = 500_000, close = 500_000, volume = 2 } };
        var (ctx, page) = await OpenGeItemAsync(offers, candles);
        await using var _ = ctx;

        var rows = page.Locator("#detailsTable tbody tr");
        var toggle = page.Locator("tr.ge-unusual-toggle");
        await Expect(rows).ToHaveCountAsync(5);
        await Expect(toggle).ToContainTextAsync("Show 2 offers far from the market price");
        await Expect(toggle).ToContainTextAsync("last trade (500.00k)");
        await Expect(page.Locator("tr.ge-unusual", new() { HasTextString = "bob" })).ToBeHiddenAsync();
        await Expect(page.Locator("tr.ge-unusual", new() { HasTextString = "dave" })).ToBeHiddenAsync();
        await Expect(page.Locator("#detailsTable tbody tr:visible")).ToHaveCountAsync(3);

        await toggle.Locator("button").ClickAsync();
        await Expect(toggle).ToContainTextAsync("Hide 2 offers");
        await Expect(page.Locator("#detailsTable tbody tr:visible")).ToHaveCountAsync(5);

        // Sorting by price keeps the far-off offers under their row.
        await page.Locator("#detailsTable th", new() { HasTextString = "Price" }).ClickAsync();
        await Expect(rows.Nth(2)).ToHaveClassAsync("ge-unusual-toggle");
        await Expect(rows.Nth(0)).ToContainTextAsync("220");
        await Expect(rows.Nth(3)).ToContainTextAsync("bob");
    }

    [Fact]
    public async Task GE_ItemView_WithoutTrades_CollapsesOnlyBuysFarBelowTheCheapestSell()
    {
        var offers = new
        {
            buy = new[] { Offer("buy", 1, 1, "bob"), Offer("buy", 1, 500, "erin") },
            sell = new[] { Offer("sell", 1, 20_000_000, "carol") },
        };
        // The chart's placeholder candle when nothing has traded.
        var candles = new[] { new { timestamp = 1_790_000_000_000, open = -1, high = -1, low = -1, close = -1, volume = 0 } };
        var (ctx, page) = await OpenGeItemAsync(offers, candles);
        await using var _ = ctx;

        var toggle = page.Locator("tr.ge-unusual-toggle");
        await Expect(toggle).ToContainTextAsync("Show 2 offers far from the market price");
        await Expect(toggle).ToContainTextAsync("no trades yet");
        // The sell is the only sign of the price, so it stays visible above the row.
        await Expect(page.Locator("#detailsTable tbody tr:visible")).ToHaveCountAsync(2);
        await Expect(page.Locator("#detailsTable tbody tr").First).ToContainTextAsync("carol");
    }

    [Fact]
    public async Task GE_ItemView_HasNoCollapsedRow_WhenEveryOfferIsNearTheMarket()
    {
        var offers = new
        {
            buy = new[] { Offer("buy", 5, 90, "alice") },
            sell = new[] { Offer("sell", 5, 110, "carol") },
        };
        var candles = new[] { new { timestamp = 1_790_000_000_000, open = 100, high = 100, low = 100, close = 100, volume = 9 } };
        var (ctx, page) = await OpenGeItemAsync(offers, candles);
        await using var _ = ctx;

        await Expect(page.Locator("#detailsTable tbody tr")).ToHaveCountAsync(2);
        await Expect(page.Locator("tr.ge-unusual-toggle")).ToHaveCountAsync(0);
    }

    [Fact]
    public async Task GE_ShowsBannerWhenApiFails()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;

        // Override the fixture's default api.gameslabs.net mock with 500s so
        // ge.js Startup() hits its degraded path.
        await ctx.RouteAsync("**/api.gameslabs.net/**", async route =>
            await route.FulfillAsync(new() { Status = 500, Body = "boom" }));

        await page.GotoAsync("/Minescape#GE", new() { WaitUntil = WaitUntilState.NetworkIdle });

        // It comes after the retries, which take 12 seconds.
        await Expect(page.Locator("#ge-data-warning")).ToBeVisibleAsync(new() { Timeout = 20_000 });
        await Expect(page.Locator("#ge-data-warning")).ToContainTextAsync("Grand Exchange data is unavailable");
    }

    // ---------- Puzzle (file upload) ----------

    [Fact]
    public async Task Puzzle_AcceptsUploadAndRunsSolver()
    {
        var (ctx, page) = await OpenAsync("/Minescape");
        await using var _ = ctx;

        // PuzzleInput is the visible file dropzone for the Puzzle tab.
        var puzzleImage = FixturePath("puzzle", "puzzle1.png");
        Assert.True(File.Exists(puzzleImage), $"missing fixture: {puzzleImage}");

        await page.Locator("#PuzzleInput").SetInputFilesAsync(puzzleImage);

        // The solver runs on a web worker; the step-through drawing appears
        // when it finishes. Generous timeout (the pattern databases load first).
        await Expect(page.Locator("#solution")).ToContainTextAsync("Click the picture", new() { Timeout = 60_000 });
    }

    // The pattern databases are 4.4 MB and the Puzzle tab is the default one, so
    // they load on first use of the Puzzle box, once, inside the solver worker.
    [Fact]
    public async Task Minescape_DownloadsPuzzleDatabases_OnlyWhenThePuzzleBoxIsUsed()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        var databaseRequests = new System.Collections.Concurrent.ConcurrentQueue<string>();
        ctx.Request += (_, request) =>
        {
            if (request.Url.Contains("/Data/15/")) databaseRequests.Enqueue(new Uri(request.Url).AbsolutePath);
        };

        await page.GotoAsync("/Minescape", new() { WaitUntil = WaitUntilState.NetworkIdle });
        await page.WaitForTimeoutAsync(1000);
        Assert.Empty(databaseRequests);

        await page.Locator("#PuzzleInput").SetInputFilesAsync(FixturePath("puzzle", "puzzle1.png"));
        await Expect(page.Locator("#solution")).ToContainTextAsync("Click the picture", new() { Timeout = 60_000 });
        var afterFirst = databaseRequests.OrderBy(p => p).ToArray();
        Assert.Equal(4, afterFirst.Length);   // info.json and three zips
        Assert.Equal(afterFirst.Distinct().Count(), afterFirst.Length);

        await page.Locator("#PuzzleInput").SetInputFilesAsync(FixturePath("puzzle", "puzzle2.png"));
        await Expect(page.Locator("#solution")).ToHaveAttributeAsync("data-state", "12,10,3,9,5,8,0,15,13,11,2,6,1,14,7,4");
        await Expect(page.Locator("#solution")).ToContainTextAsync("Click the picture", new() { Timeout = 60_000 });
        Assert.Equal(afterFirst, databaseRequests.OrderBy(p => p).ToArray());
    }

    // puzzle2..5 are one puzzle at GUI scales 4, 5, 2 and 1; puzzle4 is GUI
    // scale 2 as the game draws it, one tile column a pixel off. The others are
    // made from puzzle5 and puzzle4: GUI scale 6, screenshots resized by nearest
    // pixel and smoothly, and a dark, speckled backdrop like a full-screen
    // capture at night.
    [Theory]
    [InlineData("puzzle1.png", "15,14,13,3,4,7,8,10,1,0,12,9,11,2,5,6")]
    [InlineData("puzzle2.png", "12,10,3,9,5,8,0,15,13,11,2,6,1,14,7,4")]
    [InlineData("puzzle3.png", "12,10,3,9,5,8,0,15,13,11,2,6,1,14,7,4")]
    [InlineData("puzzle4.png", "12,10,3,9,5,8,0,15,13,11,2,6,1,14,7,4")]
    [InlineData("puzzle5.png", "12,10,3,9,5,8,0,15,13,11,2,6,1,14,7,4")]
    [InlineData("puzzle5-gui-scale-6.png", "12,10,3,9,5,8,0,15,13,11,2,6,1,14,7,4")]
    [InlineData("puzzle5-resized-150pct.png", "12,10,3,9,5,8,0,15,13,11,2,6,1,14,7,4")]
    [InlineData("puzzle5-resized-330pct-smooth.png", "12,10,3,9,5,8,0,15,13,11,2,6,1,14,7,4")]
    [InlineData("puzzle4-dark-surroundings.png", "12,10,3,9,5,8,0,15,13,11,2,6,1,14,7,4")]
    public async Task Puzzle_ReadsTheGrid_AtAnyScale(string file, string expectedState)
    {
        var (ctx, page) = await OpenAsync("/Minescape");
        await using var _ = ctx;

        await page.Locator("#PuzzleInput").SetInputFilesAsync(FixturePath("puzzle", file));

        await Expect(page.Locator("#solution")).ToHaveAttributeAsync("data-state", expectedState, new() { Timeout = 10_000 });
    }

    [Fact]
    public async Task Puzzle_SaysBadImage_ForAPictureWithoutAPuzzle()
    {
        var (ctx, page) = await OpenAsync("/Minescape");
        await using var _ = ctx;

        await page.Locator("#PuzzleInput").SetInputFilesAsync(FixturePath("light", "Initial.png"));

        await Expect(page.Locator("#solution")).ToContainTextAsync("Bad image", new() { Timeout = 10_000 });
        await Expect(page.Locator("#solution")).Not.ToHaveAttributeAsync("data-state", new System.Text.RegularExpressions.Regex("."));
    }

    // ---------- Light (9-step file upload flow) ----------

    [Fact]
    public async Task Light_AcceptsAllUploads_AndReachesSolution()
    {
        var (ctx, page) = await OpenAsync("/Minescape#Light");
        await using var _ = ctx;

        var steps = new (string inputId, string file)[]
        {
            ("LightInput0", "Initial.png"),
            ("LightInput1", "A.png"),
            ("LightInput2", "B.png"),
            ("LightInput3", "C.png"),
            ("LightInput4", "D.png"),
            ("LightInput5", "E.png"),
            ("LightInput6", "F.png"),
            ("LightInput7", "G.png"),
            ("LightInput8", "H.png"),
        };

        for (var i = 0; i < steps.Length; i++)
        {
            var (inputId, file) = steps[i];
            var path = FixturePath("light", file);
            Assert.True(File.Exists(path), $"missing fixture: {path}");

            await page.Locator($"#{inputId}").SetInputFilesAsync(path);

            // light.js shares one module-level lightIndex across all uploads. After
            // each image processes, it EITHER reveals the next input OR (once it
            // has enough state) triggers TrySolveMidWay and shows LightSolution.
            // Wait for either signal before moving to the next step.
            if (i < steps.Length - 1)
            {
                var nextInput = page.Locator($"#{steps[i + 1].inputId}");
                var solution = page.Locator("#LightSolution");
                await Task.WhenAny(
                    Expect(nextInput).ToBeVisibleAsync(new() { Timeout = 10_000 }),
                    Expect(solution).ToBeVisibleAsync(new() { Timeout = 10_000 })
                );
                if (await solution.IsVisibleAsync()) break;
            }
        }

        await Expect(page.Locator("#LightSolution")).ToHaveTextAsync("Solution found early: AD", new() { Timeout = 30_000 });
    }

    // AllOn.png and AllOnButBottomRight.png are Initial.png with lit bulbs
    // pasted over the dark ones.
    private static async Task UploadLightAsync(IPage page, int step, string file)
    {
        var path = FixturePath("light", file);
        Assert.True(File.Exists(path), $"missing fixture: {path}");
        await page.Locator($"#LightInput{step}").SetInputFilesAsync(path);
    }

    [Fact]
    public async Task Light_SaysSolved_WhenAScreenshotShowsEveryBulbLit()
    {
        var (ctx, page) = await OpenAsync("/Minescape#Light");
        await using var _ = ctx;

        await UploadLightAsync(page, 0, "Initial.png");
        await Expect(page.Locator("#LightInput1")).ToBeVisibleAsync(new() { Timeout = 10_000 });
        await UploadLightAsync(page, 1, "AllOn.png");

        await Expect(page.Locator("#LightSolution")).ToHaveTextAsync("All lights are on, the box is solved.", new() { Timeout = 10_000 });
        await Expect(page.Locator("#LightInput2")).ToBeHiddenAsync();
    }

    [Fact]
    public async Task Light_KeepsAsking_WhileTheLastRowOrColumnHasADarkBulb()
    {
        var (ctx, page) = await OpenAsync("/Minescape#Light");
        await using var _ = ctx;

        await UploadLightAsync(page, 0, "Initial.png");
        await Expect(page.Locator("#LightInput1")).ToBeVisibleAsync(new() { Timeout = 10_000 });
        await UploadLightAsync(page, 1, "AllOnButBottomRight.png");

        await Expect(page.Locator("#LightInput2")).ToBeVisibleAsync(new() { Timeout = 10_000 });
        await Expect(page.Locator("#LightSolution")).ToBeHiddenAsync();
    }

    [Fact]
    public async Task Map_LoadsMarkersAfterDeferAndDynamicScripts()
    {
        // baseMarkers.js dynamically injects marker DB scripts (markersDB.js,
        // markers.js, regions.js) at module load. Those injected scripts load
        // between DOMContentLoaded and window.load — so initialize() has to
        // wait for the load event, not just DOMContentLoaded, or the marker
        // globals will be undefined when initialize() iterates them.
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;

        var response = await page.GotoAsync("/Map", new() { WaitUntil = WaitUntilState.NetworkIdle, Timeout = 30_000 });
        Assert.NotNull(response);
        Assert.Equal(200, response!.Status);

        var probe = await page.EvaluateAsync<JsonElement>(@"
            () => ({
                isReady: window.overviewer?.util?.isReady === true,
                markersDefined: typeof window.markers !== 'undefined',
                markersDBDefined: typeof window.markersDB !== 'undefined',
                groupCount: window.overviewer?.current_layer?.minescape?.tileSetConfig?.marker_groups
                    ? Object.keys(window.overviewer.current_layer.minescape.tileSetConfig.marker_groups).length : 0,
                domMarkerCount: document.querySelectorAll('.ov-marker').length,
            })
        ");

        Assert.True(probe.GetProperty("isReady").GetBoolean(), "overviewer did not finish initializing");
        Assert.True(probe.GetProperty("markersDefined").GetBoolean(), "window.markers was undefined");
        Assert.True(probe.GetProperty("markersDBDefined").GetBoolean(), "window.markersDB was undefined");
        Assert.True(probe.GetProperty("groupCount").GetInt32() > 0, "no marker_groups were created");
        Assert.True(probe.GetProperty("domMarkerCount").GetInt32() > 0, "no .ov-marker elements in the DOM");
    }

    private const string MapCoords = "#/-1155/70/373/-2/minescape/minescape";

    private static async Task OpenMapAsync(IPage page, string url)
    {
        await page.GotoAsync(url, new() { WaitUntil = WaitUntilState.NetworkIdle, Timeout = 30_000 });
        await page.WaitForFunctionAsync("() => window.overviewer?.util?.isReady === true");
    }

    // Display names of the categories currently drawn on the map.
    private static Task<string[]> ShownCategoriesAsync(IPage page) =>
        page.EvaluateAsync<string[]>(@"() => {
            const groups = overviewer.current_layer.minescape.tileSetConfig.marker_groups;
            return Object.keys(groups).filter(name => overviewer.map.hasLayer(groups[name]));
        }");

    [Fact]
    public async Task Map_WithPanel_StartsWithEveryCategory_AndTogglesAll()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;

        // Coordinates in the URL must not hide the panel on /Map.
        await OpenMapAsync(page, "/Map" + MapCoords);

        var allCategories = await page.EvaluateAsync<string[]>("() => markers.minescape.map(m => m.displayName)");
        var toggle = page.Locator(".ov-toggle-all");
        await Expect(toggle).ToBeVisibleAsync();
        await Expect(toggle).ToHaveTextAsync("Hide all");
        Assert.Equal(allCategories.OrderBy(n => n), (await ShownCategoriesAsync(page)).OrderBy(n => n));

        await toggle.ClickAsync();
        // There is one world, so no selector for it.
        await Expect(page.Locator(".leaflet-control-layers:visible")).ToHaveCountAsync(0);
        await Expect(toggle).ToHaveTextAsync("Show all");
        Assert.Empty(await ShownCategoriesAsync(page));
        await Expect(page.Locator(".ov-cat[aria-pressed=true]")).ToHaveCountAsync(0);

        await toggle.ClickAsync();
        await Expect(toggle).ToHaveTextAsync("Hide all");
        Assert.Equal(allCategories.Length, (await ShownCategoriesAsync(page)).Length);
        await Expect(page.Locator(".ov-cat[aria-pressed=true]")).ToHaveCountAsync(allCategories.Length);
    }

    [Fact]
    public async Task Map_HiddenCategories_StayHiddenOnTheNextVisit()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        ILocator Row(string category) => page.Locator($".ov-cat[data-category='{category}']");
        async Task<string[]> HiddenAsync() => await page.EvaluateAsync<string[]>(
            "shown => markers.minescape.map(m => m.displayName).filter(name => !shown.includes(name))", await ShownCategoriesAsync(page));

        await OpenMapAsync(page, "/Map");
        await page.GetByRole(AriaRole.Button, new() { Name = "Hide all Implings", Exact = true }).ClickAsync();
        await Row("Teleports Canoe").ClickAsync();
        // A flash shows a hidden category only for a moment.
        await page.GetByRole(AriaRole.Button, new() { Name = "Flash Teleports Canoe on the map" }).ClickAsync();
        await Row("Beacons").ClickAsync();

        await OpenMapAsync(page, "/Map");
        Assert.Equal(new[] { "Beacons", "Implings Low tier", "Implings Middle tier", "Implings High tier", "Teleports Canoe" }, await HiddenAsync());
        await Expect(Row("Beacons")).ToHaveAttributeAsync("aria-pressed", "false");
        await Expect(page.Locator(".ov-toggle-all")).ToHaveTextAsync("Show all");

        // The clue solvers' maps show what they always do.
        await OpenMapAsync(page, "/Map?overlay=false");
        Assert.Contains("Beacons", await ShownCategoriesAsync(page));

        await OpenMapAsync(page, "/Map");
        await page.Locator(".ov-toggle-all").ClickAsync();
        await OpenMapAsync(page, "/Map");
        Assert.Empty(await HiddenAsync());

        await page.EvaluateAsync("() => localStorage.setItem('mapHiddenCategories', '{broken')");
        await OpenMapAsync(page, "/Map");
        Assert.Empty(await HiddenAsync());
    }

    // Pins are drawn at the image's own size, so an SVG without width and
    // height, or a wrong path in markers.js, shows up here.
    [Fact]
    public async Task Map_EveryCategoryIcon_LoadsAtPinSize()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");

        var wrong = await page.EvaluateAsync<string[]>(@"async () => {
            const checks = markers.minescape.map(m => new Promise(done => {
                const image = new Image();
                image.onload = () => done(image.naturalWidth === 32 && image.naturalHeight === 32 ? null
                    : `${m.icon} is ${image.naturalWidth}x${image.naturalHeight}`);
                image.onerror = () => done(`${m.icon} did not load`);
                image.src = m.icon;
            }));
            return (await Promise.all(checks)).filter(Boolean);
        }");
        Assert.Empty(wrong);
    }

    [Theory]
    [InlineData("Karamja <-> Crandor", null, "Hide the other end", "Crandor <-> Karamja")]
    [InlineData("Port-Sarim -> Entrana", null, "Hide the other end", "Entrana <-> Crandor")]
    [InlineData("Port-Sarim -> Crandor", null, "Hide the other end", "Crandor <-> Entrana")]
    [InlineData("Catherby Charter", "Show all 6 connections", "Hide connections",
        "Brimhaven Charter|East Ardougne Charter|Entrana Charter|Musa point Charter|Port Phasmatys Charter|Port-Sarim Charter")]
    public async Task Map_CharterPopup_ShowsTheConnectedPins(string charter, string? showButton, string hideButton, string connected)
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");

        await OpenPinPopupAsync(page, charter);
        var linked = page.Locator(".leaflet-marker-icon.ov-linked");
        var expected = connected.Split('|');
        await Expect(page.Locator(".ov-route-go")).ToHaveCountAsync(expected.Length);
        var oneWay = charter.Contains("->") && !charter.Contains("<->");
        await Expect(page.Locator(".leaflet-popup-content small")).ToHaveTextAsync("Teleports Charter" + (oneWay ? " · One-way" : ""));
        if (oneWay) await Expect(page.Locator($".leaflet-marker-icon[title='{charter} (one-way)']")).ToHaveCountAsync(1);
        // A single connection shows as soon as the pop-up opens, several on request.
        if (showButton != null)
        {
            await Expect(linked).ToHaveCountAsync(0);
            await page.GetByRole(AriaRole.Button, new() { Name = showButton }).ClickAsync();
        }
        await Expect(linked).ToHaveCountAsync(expected.Length);
        Assert.Equal(expected, (await linked.EvaluateAllAsync<string[]>("pins => pins.map(p => p.title)")).Order(StringComparer.Ordinal));
        // Two strokes a line: a dark edge and white dashes.
        await Expect(page.Locator(".leaflet-overlay-pane > svg path")).ToHaveCountAsync(2 * expected.Length);
        // They come into view with the pop-up, once the map has finished moving.
        Assert.True(await page.EvaluateAsync<bool>(@"async () => {
            const inView = pin => {
                const b = pin.getBoundingClientRect();
                return b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight;
            };
            for (let i = 0; i < 50; i++) {
                if ([...document.querySelectorAll('.ov-linked .ov-marker, .ov-linked-from .ov-marker, .leaflet-popup-content-wrapper')].every(inView)) return true;
                await new Promise(done => setTimeout(done, 100));
            }
            return false;
        }"));

        // A one-way line has arrows, turned from this pin to the other.
        var arrows = page.Locator(".ov-route-arrow svg");
        await Expect(arrows).ToHaveCountAsync(oneWay ? 3 : 0);
        foreach (var arrow in await arrows.AllAsync())
        {
            var off = await arrow.EvaluateAsync<double>(@"svg => {
                const centre = pin => { const b = document.querySelector(pin + ' .ov-marker').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; };
                const [x1, y1] = centre('.ov-linked-from'), [x2, y2] = centre('.ov-linked');
                return Number(svg.style.transform.match(/rotate\((.*)deg/)[1]) - Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
            }");
            Assert.InRange(off, -1, 1);
        }

        await page.GetByRole(AriaRole.Button, new() { Name = hideButton }).ClickAsync();
        await Expect(linked).ToHaveCountAsync(0);
        await Expect(page.Locator(".ov-route-go")).ToHaveCountAsync(expected.Length);
        await page.Locator(".ov-route-show").ClickAsync();
        await Expect(linked).ToHaveCountAsync(expected.Length);
        await page.EvaluateAsync("() => overviewer.map.closePopup()");
        await Expect(linked).ToHaveCountAsync(0);
        await Expect(page.Locator(".leaflet-overlay-pane > svg path")).ToHaveCountAsync(0);
        await Expect(page.Locator(".ov-connections")).ToHaveCountAsync(0);
    }

    [Fact]
    public async Task Map_GliderPopup_GoesToAnotherGlider()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");
        await OpenPinPopupAsync(page, "Digsite (Lemanto Andra)");

        var popup = page.Locator(".leaflet-popup-content");
        await Expect(popup.Locator(".ov-route-go")).ToHaveCountAsync(6);
        await Expect(page.Locator(".ov-linked")).ToHaveCountAsync(0);
        await popup.GetByText("Al-Kharid (Kar-Hewo)").ClickAsync();

        // Its pop-up is open, over its pin, and leads back.
        await Expect(popup.Locator(".ov-route-go", new() { HasText = "Al-Kharid" })).ToHaveCountAsync(0);
        await Expect(popup.Locator("strong")).ToHaveTextAsync("Al-Kharid (Kar-Hewo)");
        await Expect(popup.GetByText("Digsite (Lemanto Andra)")).ToBeVisibleAsync();
        await Expect(page.Locator(".leaflet-marker-icon[title='Al-Kharid (Kar-Hewo)'] .ov-marker")).ToBeInViewportAsync();
    }

    [Theory]
    [InlineData("Hot Air Balloon to Varrock (willow log)", 5)]
    [InlineData("Lever at Edgeville", 1)]
    [InlineData("Lever at Mage Arena Bank, Wilderness", 0)]
    public async Task Map_BalloonAndLeverPopups_ListWhereTheyGo(string pin, int others)
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");
        await OpenPinPopupAsync(page, pin);
        await Expect(page.Locator(".leaflet-popup-content strong")).ToHaveTextAsync(pin);
        await Expect(page.Locator(".ov-route-go")).ToHaveCountAsync(others);
    }

    [Fact]
    public async Task Map_Implings_HaveTheirOwnHeading_LowestTierFirst()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");
        await Expect(page.Locator(".ov-section", new() { HasText = "Implings" }).Locator(".ov-cat"))
            .ToHaveTextAsync(new[] { "Low tier", "Middle tier", "High tier" });

        await page.GetByRole(AriaRole.Button, new() { Name = "Hide all Implings", Exact = true }).ClickAsync();
        await Expect(page.Locator(".ov-zone")).ToHaveCountAsync(0);
        await page.Locator(".ov-cat[data-category='Implings High tier']").ClickAsync();
        await Expect(page.Locator(".ov-zone", new() { HasText = "High tier implings" }).First).ToBeAttachedAsync();
        await Expect(page.Locator(".ov-zone", new() { HasText = "Low tier implings" })).ToHaveCountAsync(0);
    }

    // Canoes only go downstream, which is north: a pop-up offers the stops after its own.
    [Theory]
    [InlineData("Lumbridge", "Champion Guild|Barbarian Village|Edgeville|Wilderness Moss Giants", "Show all 4 connections")]
    [InlineData("Barbarian Village", "Edgeville|Wilderness Moss Giants", "Show both connections")]
    [InlineData("Edgeville", "Wilderness Moss Giants", null)]
    [InlineData("Wilderness Moss Giants", "", null)]
    public async Task Map_CanoePopup_ShowsTheStopsDownstream(string stop, string downstream, string? showButton)
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");
        await OpenPinPopupAsync(page, stop, "Teleports Canoe");

        var stops = downstream.Split('|', StringSplitOptions.RemoveEmptyEntries);
        await Expect(page.Locator(".leaflet-popup-content strong")).ToHaveTextAsync(stop);
        await Expect(page.Locator(".leaflet-popup-content small"))
            .ToHaveTextAsync("Teleports Canoe · " + (stops.Length > 0 ? "One-way" : "Last stop"));
        await Expect(page.Locator(".ov-route-go")).ToHaveTextAsync(stops);
        if (showButton != null) await page.GetByRole(AriaRole.Button, new() { Name = showButton }).ClickAsync();
        await Expect(page.Locator(".leaflet-marker-icon.ov-linked")).ToHaveCountAsync(stops.Length);
        await Expect(page.Locator(".ov-route-arrow")).ToHaveCountAsync(stops.Length == 1 ? 3 : stops.Length);

        // The lines run from stop to stop, so each point but the ends is on two of them.
        var corners = await page.EvaluateAsync<string[]>(@"() => {
            const lines = [];
            overviewer.map.eachLayer(layer => {
                if (layer instanceof L.Polyline && layer.options.color === '#fff') lines.push(layer.getLatLngs().map(String));
            });
            return lines.flat();
        }");
        Assert.Equal(2 * stops.Length, corners.Length);
        Assert.Equal(stops.Length == 0 ? 0 : stops.Length + 1, corners.Distinct().Count());
    }

    [Fact]
    public async Task Map_PopupOfAnUnconnectedPin_HasNoButton()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");
        await OpenPinPopupAsync(page, "Glory Amulet to Karamja");
        await Expect(page.Locator(".leaflet-popup-content strong")).ToHaveTextAsync("Glory Amulet to Karamja");
        await Expect(page.Locator(".leaflet-popup-content small")).ToHaveTextAsync("Teleports Glory");
        await Expect(page.Locator(".leaflet-popup-content button")).ToHaveCountAsync(0);
    }

    // The category tells apart pins that share a text.
    private static Task OpenPinPopupAsync(IPage page, string text, string? category = null) =>
        page.EvaluateAsync(@"([text, category]) => {
            for (const [name, group] of Object.entries(overviewer.current_layer.minescape.tileSetConfig.marker_groups))
                group.eachLayer(marker => {
                    if (marker.options.pin.text !== text || (category && name !== category)) return;
                    overviewer.map.setView(marker.getLatLng(), overviewer.map.getMaxZoom() - 2, { animate: false });
                    marker.openPopup();
                });
        }", new[] { text, category });

    [Fact]
    public async Task Map_FallenStars_AreListedUnderOther_WithTheirPlaceAndRegion()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");
        await Expect(page.Locator(".ov-section", new() { HasText = "Other" }).Locator(".ov-cat"))
            .ToHaveTextAsync(new[] { "Beacons", "Fallen Stars" });
        await Expect(page.Locator(".leaflet-marker-icon[title^='Fallen Star ']")).ToHaveCountAsync(48);

        await OpenPinPopupAsync(page, "Fallen Star at Catherby Bank, Kandarin");
        await Expect(page.Locator(".leaflet-popup-content small")).ToHaveTextAsync("Fallen Stars");
    }

    [Fact]
    public async Task Map_LabelsLieOverPins_WithoutBlockingThem()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");
        await Expect(page.Locator(".wcLabel").First).ToBeAttachedAsync();

        var result = await page.EvaluateAsync<JsonElement>(@"() => {
            const layer = e => Number(getComputedStyle(e.closest('.leaflet-pane:not(.leaflet-map-pane)')).zIndex);
            const labels = [...document.querySelectorAll('.wcLabel span')].map(e => ({ e, box: e.getBoundingClientRect() }));
            let covered = 0, blocked = 0, below = 0;
            for (const pin of document.querySelectorAll('.ov-marker')) {
                const box = pin.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
                const over = labels.filter(l => x > l.box.left && x < l.box.right && y > l.box.top && y < l.box.bottom);
                const hit = document.elementFromPoint(x, y);
                if (!over.length || !hit || hit.closest('.leaflet-control')) continue;
                covered++;
                if (hit.closest('.wcLabel')) blocked++;
                if (over.some(l => layer(l.e) <= layer(pin))) below++;
            }
            return { covered, blocked, below };
        }");
        Assert.True(result.GetProperty("covered").GetInt32() > 0, "expected pins under labels");
        Assert.Equal(0, result.GetProperty("blocked").GetInt32());
        Assert.Equal(0, result.GetProperty("below").GetInt32());
    }

    [Fact]
    public async Task Map_WithoutPanel_ShowsOnlyFlaggedCategories()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;

        // A category without showWithoutOverlay: it belongs on /Map only.
        await ctx.RouteAsync("**/databases/map/markers.js*", async route =>
        {
            var original = await route.FetchAsync();
            var body = await original.TextAsync() +
                "\nmarkers.minescape.push({ groupName: 'teleportsGlory', displayName: 'Unflagged Test', icon: 'icons/beacon.png', createInfoWindow: true });\n";
            await route.FulfillAsync(new() { Response = original, Body = body });
        });

        await OpenMapAsync(page, "/Map?overlay=false" + MapCoords);

        await Expect(page.Locator(".leaflet-control-layers:visible, .ov-panel:visible, .ov-panel-open:visible")).ToHaveCountAsync(0);
        var flagged = await page.EvaluateAsync<string[]>(
            "() => markers.minescape.filter(m => m.showWithoutOverlay === true).map(m => m.displayName)");
        Assert.Contains("Teleports Cape", flagged);
        Assert.Contains("Teleports Balloon", flagged);
        Assert.Contains("Teleports Lever", flagged);
        foreach (var name in new[] { "Fallen Stars", "Implings Low tier" })
            Assert.DoesNotContain(name, flagged);
        Assert.Equal(flagged.OrderBy(n => n), (await ShownCategoriesAsync(page)).OrderBy(n => n));

        await OpenMapAsync(page, "/Map");
        Assert.Contains("Unflagged Test", await ShownCategoriesAsync(page));
    }

    [Fact]
    public async Task MapNoOverlay_RedirectsToMapWithoutPanel_KeepingCoordinates()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;

        await OpenMapAsync(page, "/MapNoOverlay/" + MapCoords);

        Assert.EndsWith("/Map?overlay=false" + MapCoords, page.Url);
        await Expect(page.Locator(".leaflet-control-layers:visible")).ToHaveCountAsync(0);
    }

    // The map rewrites the hash from its centre after opening a link; that must
    // give back the coordinates it was opened with, at any height and zoom.
    [Theory]
    [InlineData("/Map", "#/-2004/64/-369/-4/minescape/minescape")]
    [InlineData("/Map?overlay=false", "#/-2004/64/-369/-4/minescape/minescape")]
    [InlineData("/Map", "#/-1155/70/373/-2/minescape/minescape")]
    [InlineData("/Map", "#/777/90/-1234/-7/minescape/minescape")]
    [InlineData("/Map", "#/0/64/0/-8/minescape/minescape")]
    [InlineData("/Map", "#/-471/69/-702/max/minescape/minescape")]
    public async Task Map_KeepsTheLinkedCoordinates(string path, string hash)
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;

        await OpenMapAsync(page, path + hash);

        Assert.Equal(hash, new Uri(page.Url).Fragment);
    }

    // ---------- Map right-click menu ----------

    // At max zoom a block is many pixels wide, so the centre pixel is inside
    // the linked block even though Leaflet rounds the view to whole pixels.
    private const string MaxZoomCoords = "#/-2004/64/-369/max/minescape/minescape";

    private static async Task RightClickAsync(IPage page, string pointExpression)
    {
        var xy = await page.EvaluateAsync<double[]>($@"() => {{
            const p = {pointExpression};
            const box = overviewer.map.getContainer().getBoundingClientRect();
            return [box.left + p.x, box.top + p.y];
        }}");
        await page.Mouse.ClickAsync((float)xy[0], (float)xy[1], new() { Button = MouseButton.Right });
        await Expect(page.Locator(".ov-menu")).ToBeVisibleAsync();
    }

    private static Task RightClickCentreAsync(IPage page) =>
        RightClickAsync(page, "overviewer.map.getSize().divideBy(2)");

    // Captures what the menu sends instead of storing it, so the test can run
    // against dev without leaving rows behind.
    private static async Task<List<string>> CaptureMapPinPostsAsync(IBrowserContext ctx)
    {
        var notes = new List<string>();
        await ctx.RouteAsync("**/api/v2/suggestion/MapPin", async route =>
        {
            notes.Add(route.Request.PostData ?? "");
            await route.FulfillAsync(new() { ContentType = "application/json", Body = "{\"message\":\"Thank you!\"}" });
        });
        return notes;
    }

    [Fact]
    public async Task Map_RightClick_CopiesLink_AndHidesTheLinkedMarker()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await ctx.GrantPermissionsAsync(new[] { "clipboard-read", "clipboard-write" });
        await OpenMapAsync(page, "/Map" + MaxZoomCoords);

        await RightClickCentreAsync(page);
        await page.Locator(".ov-menu").GetByText("Copy link to this position").ClickAsync();
        Assert.Equal(_fx.BaseUrl + "/Map" + MaxZoomCoords,
            await page.EvaluateAsync<string>("() => navigator.clipboard.readText()"));
        await Expect(page.Locator(".ov-menu")).ToHaveCountAsync(0);

        // The centre is also where the link's "Linked location" marker stands.
        await RightClickCentreAsync(page);
        await page.Locator(".ov-menu").GetByText("Hide the linked-location marker").ClickAsync();
        Assert.False(await page.EvaluateAsync<bool>(
            "() => overviewer.map.hasLayer(overviewer.collections.locationMarker)"));
    }

    // The theme main.js stores in localStorage "theme"; unset or "auto" means
    // the system's. Dark is Bootstrap's body background, as on /Minescape.
    [Theory]
    [InlineData("dark", "light", "rgb(33, 37, 41)")]
    [InlineData("light", "dark", "rgb(255, 255, 255)")]
    [InlineData("auto", "dark", "rgb(33, 37, 41)")]
    [InlineData(null, "dark", "rgb(33, 37, 41)")]
    [InlineData(null, "light", "rgb(255, 255, 255)")]
    public async Task Map_MenuAndDialogs_FollowTheSiteTheme(string? stored, string system, string background)
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await page.EmulateMediaAsync(new() { ColorScheme = system == "dark" ? ColorScheme.Dark : ColorScheme.Light });
        if (stored != null)
            await ctx.AddInitScriptAsync($"localStorage.setItem('theme', '{stored}')");
        await OpenMapAsync(page, "/Map" + MaxZoomCoords);

        await RightClickCentreAsync(page);
        Assert.Equal(background, await page.Locator(".ov-menu").EvaluateAsync<string>("e => getComputedStyle(e).backgroundColor"));
        await page.Locator(".ov-menu").GetByText("Suggest a pin here…").ClickAsync();
        Assert.Equal(background, await page.Locator("dialog.ov-dialog").EvaluateAsync<string>("e => getComputedStyle(e).backgroundColor"));
        await page.Locator("dialog.ov-dialog").GetByRole(AriaRole.Button, new() { Name = "Close" }).ClickAsync();

        await OpenPinPopupAsync(page, "Al Kharid's beacon (Al-)");
        foreach (var part in new[] { ".leaflet-popup-content-wrapper", ".leaflet-popup-tip" })
            Assert.Equal(background, await page.Locator(part).EvaluateAsync<string>("e => getComputedStyle(e).backgroundColor"));
    }

    [Fact]
    public async Task Map_PinsAreCentredOnTheirPoint_AndPopupArrowsOnThePins()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");
        await OpenPinPopupAsync(page, "Al Kharid's beacon (Al-)");

        // Offsets in px: pin from its point (x, y), arrow from the pin (x), arrow tip's box from the pin's top.
        var off = await page.EvaluateAsync<double[]>(@"() => {
            const map = overviewer.map, popup = map._popup, at = map.latLngToContainerPoint(popup.getLatLng());
            const box = map.getContainer().getBoundingClientRect();
            const pin = popup._source.getElement().querySelector('.ov-marker').getBoundingClientRect();
            const tip = popup.getElement().querySelector('.leaflet-popup-tip').getBoundingClientRect();
            const x = pin.left + pin.width / 2, y = pin.top + pin.height / 2;
            return [x - box.left - at.x, y - box.top - at.y, tip.left + tip.width / 2 - x, tip.bottom - pin.top];
        }");
        Assert.All(off[..3], value => Assert.InRange(value, -1, 1));
        Assert.InRange(off[3], -4, 4);
    }

    [Fact]
    public async Task Map_FollowsAThemeChangeMadeOnAnotherPage()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await page.EmulateMediaAsync(new() { ColorScheme = ColorScheme.Light });
        await OpenMapAsync(page, "/Map");
        await Expect(page.Locator("html")).ToHaveAttributeAsync("data-bs-theme", "light");

        // As if the theme switcher on /Minescape were used in another tab.
        var other = await ctx.NewPageAsync();
        await other.GotoAsync("/Privacy");
        await other.EvaluateAsync("() => localStorage.setItem('theme', 'dark')");

        await Expect(page.Locator("html")).ToHaveAttributeAsync("data-bs-theme", "dark");
    }

    [Fact]
    public async Task Map_SuggestPin_SendsPositionCategoryAndName()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        var notes = await CaptureMapPinPostsAsync(ctx);
        await OpenMapAsync(page, "/Map" + MaxZoomCoords);

        await RightClickCentreAsync(page);
        await page.Locator(".ov-menu").GetByText("Suggest a pin here…").ClickAsync();
        var dialog = page.Locator("dialog.ov-dialog");
        await Expect(dialog.Locator("input[name=position]")).ToHaveValueAsync("-2004, 64, -369");

        await dialog.Locator("select[name=category]").SelectOptionAsync("Teleports Cape");
        await dialog.Locator("input[name=name]").FillAsync("Test pin");

        // A position that isn't three whole numbers is refused before sending.
        await dialog.Locator("input[name=position]").FillAsync("-2004, 64");
        await dialog.GetByText("Send").ClickAsync();
        Assert.Empty(notes);

        await dialog.Locator("input[name=position]").FillAsync("-2004, 70, -369");
        await dialog.GetByText("Send").ClickAsync();
        await Expect(dialog.Locator(".ov-status")).ToHaveTextAsync("Thank you!");
        await Expect(page.Locator("dialog.ov-dialog")).ToHaveCountAsync(0);

        var note = Assert.Single(notes);
        Assert.Contains("Suggested pin", note);
        Assert.Contains("Position: -2004, 70, -369", note);
        Assert.Contains("Category: Teleports Cape", note);
        Assert.Contains("Name: Test pin", note);
        Assert.Contains("Map: " + _fx.BaseUrl + "/Map#/-2004/70/-369/max/minescape/minescape", note);
    }

    [Fact]
    public async Task Map_SidebarRow_HidesItsPins_AndDoesNotSelectItsName()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");

        var category = page.Locator(".ov-cat[data-category='Teleports Canoe']");
        await Expect(category).ToHaveTextAsync("Canoe");
        await category.ClickAsync();
        await Expect(category).ToHaveAttributeAsync("aria-pressed", "false");
        Assert.DoesNotContain("Teleports Canoe", await ShownCategoriesAsync(page));
        Assert.Contains("line-through", await category.Locator(".ov-cat-name").EvaluateAsync<string>("e => getComputedStyle(e).textDecorationLine"));
        await category.ClickAsync();
        Assert.Contains("Teleports Canoe", await ShownCategoriesAsync(page));

        await category.Locator(".ov-cat-name").DblClickAsync();
        Assert.Equal("", await page.EvaluateAsync<string>("() => getSelection().toString()"));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Map_FlashingACategory_PulsesItsPins(bool withCtrl)
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");
        var category = page.Locator(".ov-cat[data-category='Teleports Dueling']");
        var flash = page.GetByRole(AriaRole.Button, new() { Name = "Flash Teleports Dueling on the map" });
        var flashing = page.Locator(".leaflet-marker-icon.ov-flash");

        // A hidden category shows up for the flash only.
        await category.ClickAsync();
        if (withCtrl) await category.ClickAsync(new() { Modifiers = new[] { KeyboardModifier.Control } });
        else await flash.ClickAsync();
        await Expect(flashing).ToHaveCountAsync(2);
        // The place names lie over the pins, so they fade meanwhile.
        await Expect(page.Locator(".leaflet-labels-pane")).ToHaveCSSAsync("opacity", "0.2");
        await Expect(flashing).ToHaveCountAsync(0);
        await Expect(page.Locator(".leaflet-labels-pane")).ToHaveCSSAsync("opacity", "1");
        Assert.DoesNotContain("Teleports Dueling", await ShownCategoriesAsync(page));

        // With none of its pins in view, the map moves to them.
        await category.ClickAsync();
        await page.EvaluateAsync("() => overviewer.map.setZoom(overviewer.map.getMaxZoom(), { animate: false }).panBy([5000, 0], { animate: false })");
        await flash.ClickAsync();
        await Expect(flashing).ToHaveCountAsync(2);
        await Expect(flashing.First).ToBeInViewportAsync();
        Assert.Contains("Teleports Dueling", await ShownCategoriesAsync(page));
    }

    // With the pins out of view the map moves first, and the clicks go on meanwhile.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Map_FlashingACategory_RunsOnceHoweverOftenItsClicked(bool outOfView)
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");
        await page.Locator(".ov-cat[data-category='Teleports Dueling']").ClickAsync();
        if (outOfView)
            await page.EvaluateAsync("() => overviewer.map.setZoom(overviewer.map.getMaxZoom(), { animate: false }).panBy([5000, 0], { animate: false })");

        // Clicks for 2 s, then watches every frame until the pins are gone: how long
        // they were flashing, and how long of that without their animation running.
        var ms = await page.EvaluateAsync<double[]>(@"async () => {
            const button = document.querySelector('[aria-label=""Flash Teleports Dueling on the map""]');
            const begin = performance.now();
            let last = begin, clicked = 0, flashing = 0, still = 0, seen = false;
            while (last - begin < 10000) {
                const now = await new Promise(requestAnimationFrame);
                const pin = document.querySelector('.ov-flash .ov-marker');
                if (pin) {
                    seen = true;
                    flashing += now - last;
                    if (!pin.getAnimations().some(a => a.playState === 'running')) still += now - last;
                } else if (seen) break;
                last = now;
                if (now - begin < 2000 && now - clicked > 120) { button.click(); clicked = now; }
            }
            return [flashing, still];
        }");
        Assert.InRange(ms[0], 2000, 2900);
        Assert.InRange(ms[1], 0, 150);
        Assert.DoesNotContain("Teleports Dueling", await ShownCategoriesAsync(page));
    }

    [Fact]
    public async Task Map_Sidebar_FloatsOverTheMap_WithoutMovingIt()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");

        var map = (await page.Locator("#mcmap").BoundingBoxAsync())!;
        var panel = (await page.Locator(".ov-panel").BoundingBoxAsync())!;
        var compass = (await page.Locator(".compass").BoundingBoxAsync())!;
        var (width, height) = (page.ViewportSize!.Width, page.ViewportSize.Height);
        Assert.Equal((0, 0, width, height), (map.X, map.Y, map.Width, map.Height));
        Assert.InRange(width - (panel.X + panel.Width), 1, 20);
        Assert.InRange(panel.Y, 1, 20);
        Assert.InRange(panel.Y + panel.Height, 0, height - 1);
        Assert.InRange(compass.X + compass.Width, 0, panel.X);

        // Where a pin is drawn, which neither closing nor opening may change.
        Task<double[]> PinPositionAsync() => page.EvaluateAsync<double[]>(@"() => {
            const pin = document.querySelector('.leaflet-marker-icon .ov-marker').getBoundingClientRect();
            return [pin.left, pin.top];
        }");
        var before = await PinPositionAsync();
        await page.GetByRole(AriaRole.Button, new() { Name = "Close the sidebar" }).ClickAsync();
        await Expect(page.Locator(".ov-panel")).ToBeHiddenAsync();
        Assert.Equal(before, await PinPositionAsync());

        await page.GetByRole(AriaRole.Button, new() { Name = "Pins", Exact = true }).ClickAsync();
        await Expect(page.Locator(".ov-panel")).ToBeVisibleAsync();
        Assert.Equal(before, await PinPositionAsync());
    }

    [Fact]
    public async Task Map_SidebarHeadings_CollapseTheirRows_AndLeaveThePinsShown()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");
        var headings = page.Locator(".ov-section-name");
        await Expect(headings).ToHaveTextAsync(new[] { "Teleports", "Implings", "Other" });
        var beacons = page.Locator(".ov-section", new() { HasText = "Other" }).Locator(".ov-cat[data-category='Beacons']");
        var canoe = page.Locator(".ov-section", new() { HasText = "Teleports" }).Locator(".ov-cat[data-category='Teleports Canoe']");
        var shown = await ShownCategoriesAsync(page);

        await headings.First.ClickAsync();
        await Expect(canoe).ToBeHiddenAsync();
        await Expect(beacons).ToBeVisibleAsync();
        Assert.Equal(shown, await ShownCategoriesAsync(page));

        await headings.First.ClickAsync();
        await Expect(canoe).ToBeVisibleAsync();
        await headings.Last.ClickAsync();
        await Expect(beacons).ToBeHiddenAsync();
    }

    [Fact]
    public async Task Map_SidebarHeading_HidesAndShowsAllItsPins()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");
        var all = await ShownCategoriesAsync(page);
        ILocator Named(string name) => page.GetByRole(AriaRole.Button, new() { Name = name, Exact = true });

        await Named("Hide all Teleports").ClickAsync();
        Assert.Equal(all.Where(name => !name.StartsWith("Teleports ")), await ShownCategoriesAsync(page));
        await Expect(Named("Hide all Other")).ToBeVisibleAsync();
        await Expect(page.Locator(".ov-toggle-all")).ToHaveTextAsync("Show all");

        // One of them back on: the rest are still to be shown.
        await page.Locator(".ov-cat[data-category='Teleports Canoe']").ClickAsync();
        await Named("Show all Teleports").ClickAsync();
        Assert.Equal(all.Order(), (await ShownCategoriesAsync(page)).Order());
        await Expect(page.Locator(".ov-toggle-all")).ToHaveTextAsync("Hide all");
    }

    [Fact]
    public async Task Map_WhatIsShown_StaysClearOfTheSidebar()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");
        var panel = (await page.Locator(".ov-panel").BoundingBoxAsync())!;

        // Puts a pin at a distance left of the sidebar, or under it when negative.
        Task PlacePinAsync(string text, int left) => page.EvaluateAsync(@"([text, x]) => {
            const map = overviewer.map;
            for (const group of Object.values(overviewer.current_layer.minescape.tileSetConfig.marker_groups))
                group.eachLayer(marker => {
                    if (marker.options.pin.text !== text) return;
                    map.setView(marker.getLatLng(), map.getMaxZoom(), { animate: false });
                    map.panBy([map.getSize().x / 2 - x, 0], { animate: false });
                });
        }", new object[] { text, (double)(panel.X - left) }); // a float would arrive as NaN

        // A pop-up that opens beside the sidebar moves the map until it's clear.
        const string beacon = "Al Kharid's beacon (Al-)";
        await PlacePinAsync(beacon, 30);
        await page.EvaluateAsync(@"text => {
            for (const group of Object.values(overviewer.current_layer.minescape.tileSetConfig.marker_groups))
                group.eachLayer(marker => { if (marker.options.pin.text === text) marker.openPopup(); });
        }", beacon);
        var popup = page.Locator(".leaflet-popup-content-wrapper");
        await ExpectRightEdgeWithinAsync(popup, panel.X);
        await page.EvaluateAsync("() => overviewer.map.closePopup()");

        // A pin under the sidebar isn't in view, so a flash brings it out.
        await PlacePinAsync("Ring of Dueling to Castle Wars", -60);
        await page.GetByRole(AriaRole.Button, new() { Name = "Flash Teleports Dueling on the map" }).ClickAsync();
        var flashing = page.Locator(".leaflet-marker-icon.ov-flash");
        await Expect(flashing).ToHaveCountAsync(2);
        foreach (var pin in await flashing.AllAsync()) await ExpectRightEdgeWithinAsync(pin, panel.X);
    }

    private static async Task ExpectRightEdgeWithinAsync(ILocator element, double limit)
    {
        var edge = double.MaxValue;
        for (var i = 0; i < 20 && edge > limit; i++)
        {
            await Task.Delay(100);
            if (await element.BoundingBoxAsync() is { } box) edge = box.X + box.Width;
        }
        Assert.InRange(edge, 0, limit);
    }

    [Fact]
    public async Task Map_SuggestPinDialog_ClosesWithTheXInItsTopRightCorner()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        var notes = await CaptureMapPinPostsAsync(ctx);
        await OpenMapAsync(page, "/Map" + MaxZoomCoords);

        await RightClickCentreAsync(page);
        await page.Locator(".ov-menu").GetByText("Suggest a pin here…").ClickAsync();
        var dialog = page.Locator("dialog.ov-dialog");
        // Opening still focuses the first field, not the X.
        await Expect(dialog.Locator("input[name=position]")).ToBeFocusedAsync();

        var close = dialog.GetByRole(AriaRole.Button, new() { Name = "Close" });
        var box = (await dialog.BoundingBoxAsync())!;
        var x = (await close.BoundingBoxAsync())!;
        Assert.InRange(box.X + box.Width - (x.X + x.Width), 0, 24);
        Assert.InRange(x.Y - box.Y, 0, 24);

        await close.ClickAsync();
        await Expect(page.Locator("dialog.ov-dialog")).ToHaveCountAsync(0);
        Assert.Empty(notes);
    }

    [Fact]
    public async Task Map_RightClickOnOverlappingPins_ReportsTheChosenOne()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        var notes = await CaptureMapPinPostsAsync(ctx);
        // Zoomed right out, so pins pile up on each other.
        await OpenMapAsync(page, "/Map#/-1155/70/373/min/minescape/minescape");

        // The drawn pin with the most other pins within the menu's 20 px.
        await RightClickAsync(page, @"(() => {
            const map = overviewer.map, size = map.getSize(), points = [];
            for (const g of Object.values(overviewer.current_layer.minescape.tileSetConfig.marker_groups))
                if (map.hasLayer(g)) g.eachLayer(m => {
                    if (m.options.pin.zone) return;
                    const p = map.latLngToContainerPoint(m.getLatLng());
                    if (p.x > 40 && p.y > 40 && p.x < size.x - 300 && p.y < size.y - 40) points.push(p);
                });
            let best = null, bestCount = 0;
            for (const p of points) {
                const n = points.filter(q => q.distanceTo(p) <= 20).length;
                if (n > bestCount) { best = p; bestCount = n; }
            }
            return best;
        })()");

        await page.Locator(".ov-menu-item", new() { HasTextString = "Something wrong with a pin here?" }).ClickAsync();
        var options = page.Locator("dialog.ov-dialog .ov-pin");
        Assert.True(await options.CountAsync() >= 2, "expected several pins to choose from");
        foreach (var option in await options.AllAsync())
            await Expect(option.Locator("img")).ToHaveAttributeAsync("src", new System.Text.RegularExpressions.Regex(@"^icons/pins/[\w-]+\.svg\?v=[0-9A-F]{16}$"));

        var chosen = await options.Nth(1).EvaluateAsync<string>("o => o.querySelector('span').firstChild.textContent");
        await options.Nth(1).ClickAsync();
        await page.Locator("dialog.ov-dialog textarea[name=problem]").FillAsync("It is in the wrong place");
        await page.Locator("dialog.ov-dialog").GetByText("Send").ClickAsync();
        await Expect(page.Locator("dialog.ov-dialog")).ToHaveCountAsync(0);

        var note = Assert.Single(notes);
        Assert.Contains("Pin report", note);
        Assert.Contains("Pin: " + chosen + " (", note);
        Assert.Contains("Problem: It is in the wrong place", note);
    }

    [Fact]
    public async Task Map_ScreenToWorldConversion_InvertsWorldToScreen()
    {
        var (ctx, page) = await _fx.NewPageAsync();
        await using var _ = ctx;
        await OpenMapAsync(page, "/Map");

        var wrong = await page.EvaluateAsync<string[]>(@"() => {
            const t = overviewer.current_layer.minescape.tileSetConfig, wrong = [];
            for (let x = -3000; x <= 3000; x += 377)
                for (let z = -3000; z <= 3000; z += 413)
                    for (const y of [0, 64, 70, 200]) {
                        const ll = overviewer.util.fromWorldToLatLng(x, y, z, t);
                        const p = overviewer.util.fromLatLngToWorld(ll[0], ll[1], t, y);
                        if (p.x !== x || p.z !== z) wrong.push(`${x}/${y}/${z} -> ${p.x}/${p.z}`);
                    }
            return wrong;
        }");

        Assert.Empty(wrong);
    }
}
