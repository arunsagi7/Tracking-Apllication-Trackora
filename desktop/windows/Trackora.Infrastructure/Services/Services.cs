using Microsoft.Extensions.Logging;
using Trackora.Core.Abstractions;
using Trackora.Core.Models;
using Trackora.Core.Rules;
using Trackora.Core.Session;
using Trackora.Infrastructure.Http;

namespace Trackora.Infrastructure.Services;

public sealed class SessionEvents : ISessionEvents
{
    public event EventHandler? SessionExpired;
    public void RaiseSessionExpired() => SessionExpired?.Invoke(this, EventArgs.Empty);
}

public sealed class AuthService : IAuthService
{
    private readonly IApiClient _api;
    private readonly TokenManager _tokens;
    private readonly ISecureTokenStore _store;
    private readonly ISessionState _session;
    private readonly ILogger<AuthService> _log;

    public AuthService(IApiClient api, TokenManager tokens, ISecureTokenStore store, ISessionState session,
        ILogger<AuthService> log)
    {
        _api = api; _tokens = tokens; _store = store; _session = session; _log = log;
    }

    public async Task<CurrentUser> LoginAsync(string organizationSlug, string email, string password,
        bool keepSignedIn, CancellationToken ct = default)
    {
        var slug = organizationSlug.Trim().ToLowerInvariant();
        var mail = email.Trim();
        var errors = LoginInputValidator.Validate(slug, mail, password);
        if (errors.Count > 0)
            throw new ApiException(ApiErrorKind.Validation, errors.Values.First(), details: errors.Values.ToList());

        try
        {
            var pair = await _api.SendAsync<TokenResponse>(HttpMethod.Post, "auth/login",
                new LoginRequest(mail, password, slug), authenticated: false, ct).ConfigureAwait(false);
            _tokens.Set(pair);
            var user = await _api.SendAsync<CurrentUser>(HttpMethod.Get, "auth/me", ct: ct).ConfigureAwait(false);

            var problem = LoginPolicy.Validate(user);
            if (problem is not null)
            {
                await BestEffortRevokeAsync().ConfigureAwait(false);
                _tokens.Clear();
                _log.LogWarning("Sign-in refused: account not usable in the desktop app");
                throw new ApiException(ApiErrorKind.Forbidden, problem, 403);
            }

            if (keepSignedIn) { _tokens.EnablePersistence(slug, mail); _store.Save(new StoredSession(slug, mail, pair.RefreshToken)); }
            else { _tokens.DisablePersistence(); _store.Clear(); }

            _session.SignedIn(user);
            _log.LogInformation("Signed in (role {Role})", user.Role);
            return user;
        }
        catch (ApiException ex)
        {
            if (ex.Kind != ApiErrorKind.Forbidden) _tokens.Clear();
            _log.LogWarning("Sign-in failed: {Kind}", ex.Kind);
            throw;
        }
    }

    public async Task<CurrentUser?> TryRestoreAsync(CancellationToken ct = default)
    {
        var stored = _store.Load();
        if (stored is null) return null;
        _tokens.SetRestoredRefreshToken(stored.RefreshToken, stored.OrganizationSlug, stored.Email);
        try
        {
            await _api.RefreshAsync(ct).ConfigureAwait(false);
            var user = await _api.SendAsync<CurrentUser>(HttpMethod.Get, "auth/me", ct: ct).ConfigureAwait(false);
            if (LoginPolicy.Validate(user) is not null) { Wipe(); return null; }
            _session.SignedIn(user);
            _log.LogInformation("Previous session restored");
            return user;
        }
        catch (ApiException ex) when (ex.Kind is ApiErrorKind.Network or ApiErrorKind.Unavailable or ApiErrorKind.Server)
        {
            _tokens.Clear(); // keep the protected token on disk for the next start
            _log.LogWarning("Could not restore session: server unreachable");
            return null;
        }
        catch (ApiException)
        {
            Wipe();
            return null;
        }
    }

    public async Task<CurrentUser> GetCurrentUserAsync(CancellationToken ct = default)
    {
        var user = await _api.SendAsync<CurrentUser>(HttpMethod.Get, "auth/me", ct: ct).ConfigureAwait(false);
        _session.SignedIn(user);
        return user;
    }

    public async Task LogoutAsync(CancellationToken ct = default)
    {
        await BestEffortRevokeAsync(ct).ConfigureAwait(false);
        Wipe();
        _log.LogInformation("Signed out");
    }

    public async Task<string?> GetDashboardSsoCodeAsync(CancellationToken ct = default)
    {
        try
        {
            var res = await _api.SendAsync<SsoHandoffResponse>(HttpMethod.Post, "auth/sso-handoff", ct: ct)
                .ConfigureAwait(false);
            return string.IsNullOrWhiteSpace(res.Code) ? null : res.Code;
        }
        catch (ApiException ex)
        {
            _log.LogWarning("Could not mint dashboard SSO code: {Kind}", ex.Kind);
            return null;
        }
    }

    private async Task BestEffortRevokeAsync(CancellationToken ct = default)
    {
        if (_tokens.AccessToken is null) return;
        try
        {
            await _api.SendAsync(HttpMethod.Post, "auth/logout", new LogoutRequest(_tokens.RefreshToken), ct: ct)
                .ConfigureAwait(false);
        }
        catch (ApiException ex) { _log.LogWarning("Server-side logout not confirmed: {Kind}", ex.Kind); }
    }

    private void Wipe()
    {
        _tokens.Clear();
        _store.Clear();
        _session.Clear();
    }
}

public sealed class EmployeeProfileService : IEmployeeProfileService
{
    private readonly IApiClient _api;
    private readonly ISessionState _session;
    public EmployeeProfileService(IApiClient api, ISessionState session) { _api = api; _session = session; }

    public async Task<EmployeeProfile> GetMyProfileAsync(CancellationToken ct = default)
    {
        var profile = await _api.SendAsync<EmployeeProfile>(HttpMethod.Get, "employees/me", ct: ct).ConfigureAwait(false);
        _session.SetProfile(profile);
        return profile;
    }
}

public sealed class SessionStatusService : ISessionStatusService
{
    private readonly IApiClient _api;
    private readonly ISessionState _session;
    public SessionStatusService(IApiClient api, ISessionState session) { _api = api; _session = session; }

    public async Task<MyStatus> GetMyStatusAsync(CancellationToken ct = default)
    {
        var status = await _api.SendAsync<MyStatus>(HttpMethod.Get, "attendance/my-status", ct: ct).ConfigureAwait(false);
        _session.SetStatus(status);
        return status;
    }

    public async Task<MyStatus> HeartbeatAsync(CancellationToken ct = default)
    {
        var status = await _api.SendAsync<MyStatus>(HttpMethod.Post, "attendance/heartbeat", ct: ct).ConfigureAwait(false);
        _session.SetStatus(status);
        return status;
    }
}

public sealed class AttendanceService : IAttendanceService
{
    private readonly IApiClient _api;
    private readonly ISessionState _session;
    private readonly ILogger<AttendanceService> _log;

    public AttendanceService(IApiClient api, ISessionState session, ILogger<AttendanceService> log)
    {
        _api = api; _session = session; _log = log;
    }

    public static string PathFor(AttendanceAction action) => action switch
    {
        AttendanceAction.ClockIn => "attendance/clock-in",
        AttendanceAction.ClockOut => "attendance/clock-out",
        AttendanceAction.BreakStart => "attendance/break-start",
        AttendanceAction.BreakEnd => "attendance/break-end",
        _ => throw new ArgumentOutOfRangeException(nameof(action)),
    };

    /// <summary>The request carries no employee id and no time: the server decides both.</summary>
    public async Task<MyStatus> ExecuteAsync(AttendanceAction action, CancellationToken ct = default)
    {
        var status = await _api.SendAsync<MyStatus>(HttpMethod.Post, PathFor(action), ct: ct).ConfigureAwait(false);
        _session.SetStatus(status);
        _log.LogInformation("Attendance action {Action} -> {State}", action, status.State);
        return status;
    }
}
