using Trackora.Core.Models;

namespace Trackora.Core.ScreenShare;

/// <summary>GET /screen-share/my/pending: also tells the server this app is online.</summary>
public sealed record MyPendingDto(bool Configured, DateTimeOffset ServerTime, PendingRequestDto? Request, DirectViewDto? Direct = null);

public sealed record PendingRequestDto(
    Guid Id, string Status, string RequestedByName, string RequestedByRole, DateTimeOffset RequestedAt, DateTimeOffset ExpiresAt);

/// <summary>
/// A direct live view an authorized administrator started (policy v4, organization authorization in force; all checked
/// by the server). The app must show who is viewing and why BEFORE capturing, and the employee can stop at any time.
/// </summary>
public sealed record DirectViewDto(
    Guid Id, string RequestedByName, string RequestedByRole, string Reason, DateTimeOffset RequestedAt, DateTimeOffset ExpiresAt);

public sealed record ShareRequestDto(
    Guid Id, Guid EmployeeId, string Status, DateTimeOffset RequestedAt, DateTimeOffset ExpiresAt,
    DateTimeOffset? RespondedAt, DateTimeOffset? StartedAt, DateTimeOffset? EndedAt, string? EndReason,
    string? Mode = null, string? Reason = null);

/// <summary>Returned after the employee approved (consent) or for a direct view in force. Lets this app publish ONE screen track to ONE room, briefly.</summary>
public sealed record PublisherTokenDto(string Url, string Token, string Room, int ExpiresIn, ShareRequestDto Request);

public sealed record HeartbeatDto(string Status, bool KeepSharing, string? EndReason);

public interface IScreenShareApi
{
    Task<MyPendingDto> GetPendingAsync(CancellationToken ct = default);
    Task<PublisherTokenDto> ApproveAsync(Guid requestId, CancellationToken ct = default);
    Task<ShareRequestDto> RejectAsync(Guid requestId, CancellationToken ct = default);
    Task<ShareRequestDto> StartedAsync(Guid requestId, CancellationToken ct = default);
    Task<HeartbeatDto> HeartbeatAsync(Guid requestId, CancellationToken ct = default);
    Task<ShareRequestDto> StopAsync(Guid requestId, CancellationToken ct = default);
    /// <summary>Publish token for a direct view. The server refuses it unless the view is still allowed right now.</summary>
    Task<PublisherTokenDto> DirectTokenAsync(Guid requestId, CancellationToken ct = default);
}

/// <summary>Captures and publishes the screen. Implemented with WebView2 + the LiveKit JS client in the desktop app.</summary>
public interface IScreenPublisher
{
    /// <summary>Shows the Windows/Chromium screen picker and publishes. False when the employee cancelled the picker.</summary>
    Task<bool> StartAsync(PublisherTokenDto token, string viewerName, CancellationToken ct = default);

    /// <summary>Stops capturing and leaves the room. Safe to call at any time.</summary>
    Task StopAsync();

    /// <summary>Raised when sharing ended without <see cref="StopAsync"/> (capture stopped, disconnected, error).</summary>
    event EventHandler<string>? Ended;
}

/// <summary>
/// Publishes the screen for a direct view with the native Windows capture API and LiveKit's native client.
/// No screen picker, and no Chromium auto-select: the employee is told by <see cref="IDirectViewIndicator"/> instead.
/// </summary>
public interface IDirectScreenPublisher
{
    /// <summary>
    /// Connects with the server-issued token and publishes the primary screen. A frame is only captured while
    /// <paramref name="indicatorVisible"/> returns true; if it stays false the publisher ends with "indicator_hidden".
    /// </summary>
    Task<bool> StartAsync(PublisherTokenDto token, Func<bool> indicatorVisible, CancellationToken ct = default);

    /// <summary>Stops capturing and leaves the room. When it returns no further frame is captured. Safe to call at any time.</summary>
    Task StopAsync();

    /// <summary>Raised when publishing ended without <see cref="StopAsync"/> (disconnected, indicator hidden, error).</summary>
    event EventHandler<string>? Ended;

    /// <summary>Why the last start failed, in words for the employee (null when it did not fail).</summary>
    string? LastError { get; }
}

/// <summary>
/// The red always-on-top notice shown for the whole of a direct view: who is viewing, the reason, and Stop Sharing.
/// </summary>
public interface IDirectViewIndicator
{
    /// <summary>Shows the notice for <paramref name="view"/>. True only when it is really on screen for the employee.</summary>
    bool ShowFor(DirectViewDto view);

    /// <summary>Changes the notice from "starting" to "your screen is being viewed".</summary>
    void SetLive();

    /// <summary>Thread-safe: may be read by the capture thread.</summary>
    bool IsVisibleToEmployee { get; }

    void Close();
}

public enum ShareState { Idle, AwaitingAnswer, Starting, Sharing }

internal static class EndReasons
{
    public static string Explain(string? reason) => reason switch
    {
        "EMPLOYEE_STOPPED" => "You stopped sharing your screen.",
        "ADMIN_STOPPED" => "The viewer stopped viewing your screen.",
        "ADMIN_CANCELLED" => "The request was withdrawn.",
        "CLOCK_OUT" => "Screen sharing stopped because you clocked out.",
        "BREAK_STARTED" => "Screen sharing stopped because you started a break.",
        "LOGOUT" => "Screen sharing stopped because you signed out.",
        "HEARTBEAT_LOST" => "Screen sharing stopped because the connection to the Trackora server was lost.",
        "MAX_DURATION" => "Screen sharing stopped after the maximum allowed time.",
        "NO_RESPONSE" => "The screen-sharing request expired.",
        "NOT_STARTED" => "Screen sharing did not start in time.",
        "ACCOUNT_DISABLED" => "Screen sharing stopped because your account was disabled.",
        "AUTHORIZATION_REVOKED" => "The live view stopped because live monitoring was switched off for your organization.",
        "POLICY_NOT_ACCEPTED" => "The live view stopped because the current monitoring policy has not been accepted.",
        "VIEWER_ACCESS_REVOKED" => "The live view stopped because the viewer no longer has access.",
        _ => "Screen sharing has ended.",
    };

    public static bool IsAuthLoss(ApiException ex) =>
        ex.Kind is ApiErrorKind.SessionExpired or ApiErrorKind.Unauthorized or ApiErrorKind.Forbidden or ApiErrorKind.NotFound;
}
