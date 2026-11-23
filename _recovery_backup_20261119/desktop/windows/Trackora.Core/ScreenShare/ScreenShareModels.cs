using Trackora.Core.Models;

namespace Trackora.Core.ScreenShare;

/// <summary>GET /screen-share/my/pending: also tells the server this app is online.</summary>
public sealed record MyPendingDto(bool Configured, DateTimeOffset ServerTime, PendingRequestDto? Request);

public sealed record PendingRequestDto(
    Guid Id, string Status, string RequestedByName, string RequestedByRole, DateTimeOffset RequestedAt, DateTimeOffset ExpiresAt);

public sealed record ShareRequestDto(
    Guid Id, Guid EmployeeId, string Status, DateTimeOffset RequestedAt, DateTimeOffset ExpiresAt,
    DateTimeOffset? RespondedAt, DateTimeOffset? StartedAt, DateTimeOffset? EndedAt, string? EndReason);

/// <summary>Returned only after the employee approved. Lets this app publish ONE screen track to ONE room, briefly.</summary>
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
        _ => "Screen sharing has ended.",
    };

    public static bool IsAuthLoss(ApiException ex) =>
        ex.Kind is ApiErrorKind.SessionExpired or ApiErrorKind.Unauthorized or ApiErrorKind.Forbidden or ApiErrorKind.NotFound;
}
