using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Trackora.Core.Abstractions;
using Trackora.Core.Models;

namespace Trackora.Infrastructure.Http;

public interface IApiClient
{
    Task<T> SendAsync<T>(HttpMethod method, string path, object? body = null, bool authenticated = true,
        CancellationToken ct = default);
    Task SendAsync(HttpMethod method, string path, object? body = null, bool authenticated = true,
        CancellationToken ct = default);
    /// <summary>Exchanges the stored refresh token for a new pair (POST /auth/refresh).</summary>
    Task RefreshAsync(CancellationToken ct = default);
}

/// <summary>
/// The single place that talks HTTP to the Trackora backend: bearer header, one automatic
/// refresh on 401, and translation of every failure into <see cref="ApiException"/>.
/// Request/response bodies are never logged.
/// </summary>
public sealed class ApiClient : IApiClient
{
    private readonly HttpClient _http;
    private readonly TokenManager _tokens;
    private readonly ISessionEvents _events;
    private readonly ILogger<ApiClient> _log;
    private readonly SemaphoreSlim _refreshGate = new(1, 1);

    public ApiClient(HttpClient http, TokenManager tokens, ISessionEvents events, ILogger<ApiClient> log)
    {
        _http = http; _tokens = tokens; _events = events; _log = log;
    }

    public async Task<T> SendAsync<T>(HttpMethod method, string path, object? body = null, bool authenticated = true,
        CancellationToken ct = default)
    {
        using var response = await SendCoreAsync(method, path, body, authenticated, ct).ConfigureAwait(false);
        try
        {
            var value = await response.Content.ReadFromJsonAsync<T>(JsonDefaults.Options, ct).ConfigureAwait(false);
            return value ?? throw new ApiException(ApiErrorKind.Unexpected, "The server returned an empty response.");
        }
        catch (JsonException ex)
        {
            _log.LogError(ex, "Unreadable response from {Path}", path);
            throw new ApiException(ApiErrorKind.Unexpected, "The server returned a response this app cannot read.",
                (int)response.StatusCode, inner: ex);
        }
    }

    public async Task SendAsync(HttpMethod method, string path, object? body = null, bool authenticated = true,
        CancellationToken ct = default)
    {
        using var response = await SendCoreAsync(method, path, body, authenticated, ct).ConfigureAwait(false);
    }

    private async Task<HttpResponseMessage> SendCoreAsync(HttpMethod method, string path, object? body,
        bool authenticated, CancellationToken ct)
    {
        if (authenticated)
        {
            if (!_tokens.HasSession) throw SessionExpired();
            if (_tokens.AccessExpiredOrNear && _tokens.RefreshToken is not null)
                await RefreshIfStaleAsync(_tokens.AccessToken, ct).ConfigureAwait(false);
        }

        var usedToken = _tokens.AccessToken;
        var response = await SendOnceAsync(method, path, body, authenticated, usedToken, ct).ConfigureAwait(false);

        if (response.StatusCode == HttpStatusCode.Unauthorized && authenticated)
        {
            response.Dispose();
            await RefreshIfStaleAsync(usedToken, ct).ConfigureAwait(false); // throws SessionExpired if it fails
            response = await SendOnceAsync(method, path, body, authenticated, _tokens.AccessToken, ct)
                .ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.Unauthorized)
            {
                response.Dispose();
                ExpireSession();
                throw SessionExpired();
            }
        }

        if (!response.IsSuccessStatusCode)
        {
            var error = await ToExceptionAsync(response, authenticated, ct).ConfigureAwait(false);
            response.Dispose();
            _log.LogWarning("API {Method} {Path} failed: {Kind} ({Status})", method, path, error.Kind, error.StatusCode);
            throw error;
        }
        return response;
    }

    private async Task<HttpResponseMessage> SendOnceAsync(HttpMethod method, string path, object? body,
        bool authenticated, string? accessToken, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(method, path);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        if (authenticated && accessToken is not null)
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        if (body is not null)
            request.Content = JsonContent.Create(body, body.GetType(), options: JsonDefaults.Options);
        try
        {
            return await _http.SendAsync(request, ct).ConfigureAwait(false);
        }
        catch (HttpRequestException ex)
        {
            _log.LogWarning("Network error calling {Path}: {Reason}", path, ex.GetType().Name);
            throw new ApiException(ApiErrorKind.Network,
                "Cannot reach the Trackora server. Check your internet connection and try again.", inner: ex);
        }
        catch (TaskCanceledException ex) when (!ct.IsCancellationRequested)
        {
            throw new ApiException(ApiErrorKind.Unavailable,
                "The Trackora server did not respond in time. Please try again.", inner: ex);
        }
    }

    public async Task RefreshAsync(CancellationToken ct = default) =>
        await RefreshIfStaleAsync(null, ct, force: true).ConfigureAwait(false);

    /// <summary>Single-flight refresh. If another caller already rotated the token, nothing is sent.</summary>
    private async Task RefreshIfStaleAsync(string? tokenThatFailed, CancellationToken ct, bool force = false)
    {
        await _refreshGate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (!force && _tokens.AccessToken is not null && _tokens.AccessToken != tokenThatFailed &&
                !_tokens.AccessExpiredOrNear)
                return; // someone else refreshed while we waited

            var refresh = _tokens.RefreshToken;
            if (refresh is null) { ExpireSession(); throw SessionExpired(); }

            try
            {
                var pair = await SendAnonymousAsync<TokenResponse>("auth/refresh", new RefreshRequest(refresh), ct)
                    .ConfigureAwait(false);
                _tokens.Set(pair);
                _log.LogInformation("Session refreshed");
            }
            catch (ApiException ex) when (ex.Kind is ApiErrorKind.Network or ApiErrorKind.Unavailable
                                              or ApiErrorKind.Server)
            {
                throw; // server unreachable: keep the session, let the caller retry later
            }
            catch (ApiException)
            {
                ExpireSession();
                throw SessionExpired();
            }
        }
        finally { _refreshGate.Release(); }
    }

    private async Task<T> SendAnonymousAsync<T>(string path, object body, CancellationToken ct)
    {
        using var response = await SendOnceAsync(HttpMethod.Post, path, body, false, null, ct).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode) throw await ToExceptionAsync(response, false, ct).ConfigureAwait(false);
        var value = await response.Content.ReadFromJsonAsync<T>(JsonDefaults.Options, ct).ConfigureAwait(false);
        return value ?? throw new ApiException(ApiErrorKind.Unexpected, "The server returned an empty response.");
    }

    private void ExpireSession()
    {
        _tokens.Clear();
        _log.LogWarning("Session expired; sign-in required");
        _events.RaiseSessionExpired();
    }

    private static ApiException SessionExpired() =>
        new(ApiErrorKind.SessionExpired, "Your session has expired. Please sign in again.", 401);

    internal static async Task<ApiException> ToExceptionAsync(HttpResponseMessage r, bool authenticated,
        CancellationToken ct)
    {
        string? serverMessage = null;
        var details = new List<string>();
        try
        {
            var text = await r.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            if (!string.IsNullOrWhiteSpace(text))
            {
                using var doc = JsonDocument.Parse(text);
                if (doc.RootElement.ValueKind == JsonValueKind.Object &&
                    doc.RootElement.TryGetProperty("error", out var err) && err.ValueKind == JsonValueKind.Object)
                {
                    if (err.TryGetProperty("message", out var m) && m.ValueKind == JsonValueKind.String)
                        serverMessage = m.GetString();
                    if (err.TryGetProperty("details", out var d) && d.ValueKind == JsonValueKind.Array)
                        foreach (var item in d.EnumerateArray())
                        {
                            if (item.ValueKind != JsonValueKind.Object) continue;
                            var field = item.TryGetProperty("field", out var f) ? f.GetString() : null;
                            var msg = item.TryGetProperty("message", out var mm) ? mm.GetString() : null;
                            if (msg is not null) details.Add(field is null ? msg : $"{field}: {msg}");
                        }
                }
            }
        }
        catch (JsonException) { /* non-JSON body: fall back to the generic message */ }

        var status = (int)r.StatusCode;
        TimeSpan? retry = r.Headers.RetryAfter?.Delta;

        return r.StatusCode switch
        {
            HttpStatusCode.Unauthorized when !authenticated =>
                new(ApiErrorKind.InvalidCredentials, "Invalid email, password or organization.", status),
            HttpStatusCode.Unauthorized =>
                new(ApiErrorKind.Unauthorized, "You are not authorized. Please sign in again.", status),
            HttpStatusCode.Forbidden =>
                new(ApiErrorKind.Forbidden, serverMessage ?? "You do not have permission to do this.", status),
            HttpStatusCode.NotFound =>
                new(ApiErrorKind.NotFound, serverMessage ?? "The requested item was not found.", status),
            HttpStatusCode.Conflict =>
                new(ApiErrorKind.Conflict, serverMessage ?? "That action is not possible right now.", status),
            HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity =>
                new(ApiErrorKind.Validation, serverMessage ?? "The request was not accepted.", status, details),
            HttpStatusCode.TooManyRequests =>
                new(ApiErrorKind.RateLimited, RateLimitMessage(retry), status, retryAfter: retry),
            HttpStatusCode.BadGateway or HttpStatusCode.ServiceUnavailable or HttpStatusCode.GatewayTimeout =>
                new(ApiErrorKind.Unavailable, "The Trackora server is temporarily unavailable. Please try again shortly.", status),
            _ when status >= 500 =>
                new(ApiErrorKind.Server, "The Trackora server had a problem. Please try again.", status),
            _ => new(ApiErrorKind.Unexpected, serverMessage ?? $"Unexpected response ({status}).", status),
        };
    }

    private static string RateLimitMessage(TimeSpan? retry) =>
        retry is { } t && t > TimeSpan.Zero
            ? $"Too many attempts. Try again in {Math.Max(1, (int)Math.Ceiling(t.TotalMinutes))} minute(s)."
            : "Too many attempts. Please wait a few minutes and try again.";
}
