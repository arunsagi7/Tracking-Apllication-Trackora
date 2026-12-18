using Trackora.Core.Models;

namespace Trackora.Core.Abstractions;

/// <summary>What is persisted between runs. Never contains a password or an access token.</summary>
public sealed record StoredSession(string OrganizationSlug, string Email, string RefreshToken);

public interface ISecureTokenStore
{
    void Save(StoredSession session);
    StoredSession? Load();
    void Clear();
}

public interface IAuthService
{
    /// <summary>Signs in against the backend. Throws <see cref="ApiException"/> on failure.</summary>
    Task<CurrentUser> LoginAsync(string organizationSlug, string email, string password, bool keepSignedIn,
        CancellationToken ct = default);

    /// <summary>Tries to resume a previous session from the protected refresh token. Null when none/invalid.</summary>
    Task<CurrentUser?> TryRestoreAsync(CancellationToken ct = default);

    Task<CurrentUser> GetCurrentUserAsync(CancellationToken ct = default);

    /// <summary>Revokes the session on the server (best effort) and wipes local credentials.</summary>
    Task LogoutAsync(CancellationToken ct = default);

    /// <summary>Mints a one-time code to open the web dashboard already signed in (SSO handoff).
    /// Returns null if the server cannot be reached or declines.</summary>
    Task<string?> GetDashboardSsoCodeAsync(CancellationToken ct = default);
}

public interface IEmployeeProfileService
{
    Task<EmployeeProfile> GetMyProfileAsync(CancellationToken ct = default);
}

public interface ISessionStatusService
{
    Task<MyStatus> GetMyStatusAsync(CancellationToken ct = default);

    /// <summary>The desktop "still on" ping sent regularly while clocked in. The server uses it to decide
    /// whether this machine is still online; if the pings stop for longer than the server's grace period,
    /// the open session is auto clocked-out as of the last ping, so time is not counted while the laptop
    /// is off. Returns the refreshed status (same shape as my-status).</summary>
    Task<MyStatus> HeartbeatAsync(CancellationToken ct = default);
}

public interface IAttendanceService
{
    Task<MyStatus> ExecuteAsync(AttendanceAction action, CancellationToken ct = default);
}

public interface IStartupRegistration
{
    bool IsEnabled { get; }
    void SetEnabled(bool enabled);
}

/// <summary>Raised when the API client cannot keep the session alive (expired and refresh failed).</summary>
public interface ISessionEvents
{
    event EventHandler? SessionExpired;
    void RaiseSessionExpired();
}
