using System.Net;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using SimuciokasUK.Helpers;
using Xunit;

namespace SimuciokasUK.Tests;

public sealed class TurnstileVerifierTests
{
    private static TurnstileVerifier Build(
        TurnstileOptions opts,
        Func<HttpRequestMessage, HttpResponseMessage> respond,
        out FakeHandler handler)
    {
        handler = new FakeHandler(respond);
        var http = new HttpClient(handler);
        var monitor = new StaticOptionsMonitor<TurnstileOptions>(opts);
        return new TurnstileVerifier(http, monitor, NullLogger<TurnstileVerifier>.Instance);
    }

    [Fact]
    public async Task ReturnsTrue_WhenDisabled_WithoutCallingTheBackend()
    {
        var verifier = Build(
            new TurnstileOptions { Enabled = false, SecretKey = "anything" },
            _ => throw new InvalidOperationException("should not be called"),
            out var handler);

        var ok = await verifier.VerifyAsync("token", "1.2.3.4");

        Assert.True(ok);
        Assert.Equal(0, handler.CallCount);
    }

    [Fact]
    public async Task ReturnsTrue_WhenSecretKeyMissing()
    {
        var verifier = Build(
            new TurnstileOptions { Enabled = true, SecretKey = "" },
            _ => throw new InvalidOperationException("should not be called"),
            out var handler);

        var ok = await verifier.VerifyAsync("token", "1.2.3.4");

        Assert.True(ok);
        Assert.Equal(0, handler.CallCount);
    }

    [Fact]
    public async Task ReturnsFalse_WhenTokenMissing()
    {
        var verifier = Build(
            new TurnstileOptions { Enabled = true, SecretKey = "secret" },
            _ => throw new InvalidOperationException("should not be called"),
            out var handler);

        Assert.False(await verifier.VerifyAsync(null, "1.2.3.4"));
        Assert.False(await verifier.VerifyAsync("   ", "1.2.3.4"));
        Assert.Equal(0, handler.CallCount);
    }

    [Fact]
    public async Task ReturnsTrue_WhenBackendSaysSuccess()
    {
        var verifier = Build(
            new TurnstileOptions { Enabled = true, SecretKey = "secret" },
            _ => new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"success\":true}", System.Text.Encoding.UTF8, "application/json"),
            },
            out var handler);

        Assert.True(await verifier.VerifyAsync("token", "1.2.3.4"));
        Assert.Equal(1, handler.CallCount);
    }

    [Fact]
    public async Task ReturnsFalse_WhenBackendSaysFailure()
    {
        var verifier = Build(
            new TurnstileOptions { Enabled = true, SecretKey = "secret" },
            _ => new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    "{\"success\":false,\"error-codes\":[\"invalid-input-response\"]}",
                    System.Text.Encoding.UTF8,
                    "application/json"),
            },
            out _);

        Assert.False(await verifier.VerifyAsync("bad-token", "1.2.3.4"));
    }

    [Fact]
    public async Task ReturnsFalse_WhenBackendNon2xx()
    {
        var verifier = Build(
            new TurnstileOptions { Enabled = true, SecretKey = "secret" },
            _ => new HttpResponseMessage(HttpStatusCode.InternalServerError),
            out _);

        Assert.False(await verifier.VerifyAsync("token", "1.2.3.4"));
    }

    [Fact]
    public async Task ReturnsFalse_WhenBackendThrows()
    {
        var verifier = Build(
            new TurnstileOptions { Enabled = true, SecretKey = "secret" },
            _ => throw new HttpRequestException("network gone"),
            out _);

        Assert.False(await verifier.VerifyAsync("token", "1.2.3.4"));
    }

    [Fact]
    public async Task SendsSecretAndTokenAndIpAsFormFields()
    {
        // Read the body inside the handler — the verifier wraps the content in
        // `using var`, so it's disposed by the time the test continues.
        string? capturedBody = null;
        var verifier = Build(
            new TurnstileOptions { Enabled = true, SecretKey = "super-secret" },
            req =>
            {
                capturedBody = req.Content?.ReadAsStringAsync().GetAwaiter().GetResult();
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("{\"success\":true}", System.Text.Encoding.UTF8, "application/json"),
                };
            },
            out _);

        await verifier.VerifyAsync("my-token", "9.9.9.9");

        Assert.NotNull(capturedBody);
        Assert.Contains("secret=super-secret", capturedBody);
        Assert.Contains("response=my-token", capturedBody);
        Assert.Contains("remoteip=9.9.9.9", capturedBody);
    }

    private sealed class FakeHandler : HttpMessageHandler
    {
        private readonly Func<HttpRequestMessage, HttpResponseMessage> _respond;
        public int CallCount { get; private set; }

        public FakeHandler(Func<HttpRequestMessage, HttpResponseMessage> respond)
        {
            _respond = respond;
        }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            CallCount++;
            return Task.FromResult(_respond(request));
        }
    }

    private sealed class StaticOptionsMonitor<T> : IOptionsMonitor<T>
    {
        public StaticOptionsMonitor(T value) { CurrentValue = value; }
        public T CurrentValue { get; }
        public T Get(string? name) => CurrentValue;
        public IDisposable? OnChange(Action<T, string?> listener) => null;
    }
}
