using Trackora.Core.Abstractions;
using Trackora.Core.Models;

namespace Trackora.Infrastructure.Http;

/// <summary>Keeps the current tokens in memory only. The refresh token may additionally be stored
/// DPAPI-protected when the employee chose "keep me signed in".</summary>
public sealed class TokenManager
{
    private readonly ISecureTokenStore _store;
    private readonly Func<DateTimeOffset> _now;
    private readonly object _lock = new();
    private (string Slug, string Email)? _persistFor;

    public TokenManager(ISecureTokenStore store, Func<DateTimeOffset>? now = null)
    {
        _store = store;
        _now = now ?? (() => DateTimeOffset.UtcNow);
    }

    public string? AccessToken { get; private set; }
    public string? RefreshToken { get; private set; }
    public DateTimeOffset AccessExpiresAt { get; private set; }
    public bool HasSession => AccessToken is not null || RefreshToken is not null;

    /// <summary>Access token missing or within 30 seconds of expiry (local clock; only used to refresh early).</summary>
    public bool AccessExpiredOrNear => AccessToken is null || _now() >= AccessExpiresAt - TimeSpan.FromSeconds(30);

    public void EnablePersistence(string slug, string email) { lock (_lock) _persistFor = (slug, email); }
    public void DisablePersistence() { lock (_lock) _persistFor = null; }

    public void Set(TokenResponse tokens)
    {
        lock (_lock)
        {
            AccessToken = tokens.AccessToken;
            RefreshToken = tokens.RefreshToken;
            AccessExpiresAt = _now().AddSeconds(tokens.ExpiresIn);
            // Refresh tokens rotate (each works once), so the stored copy must follow every rotation.
            if (_persistFor is { } p) _store.Save(new StoredSession(p.Slug, p.Email, tokens.RefreshToken));
        }
    }

    public void SetRestoredRefreshToken(string refreshToken, string slug, string email)
    {
        lock (_lock)
        {
            AccessToken = null;
            RefreshToken = refreshToken;
            _persistFor = (slug, email);
        }
    }

    public void Clear()
    {
        lock (_lock)
        {
            AccessToken = null;
            RefreshToken = null;
            AccessExpiresAt = default;
            _persistFor = null;
        }
    }
}
