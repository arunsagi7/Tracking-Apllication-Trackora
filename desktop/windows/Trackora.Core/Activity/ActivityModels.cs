using Trackora.Core.Models;

namespace Trackora.Core.Activity;

public enum TrackingMode { Stopped, Paused, Active }
public enum ActivityKind { App, State }

/// <summary>The application in the foreground. Only the process name and number: never a window title.</summary>
public sealed record ForegroundApp(long ProcessId, string Name);

/// <summary>One recorded segment, queued locally until it is uploaded. Ids make uploads idempotent.</summary>
public sealed record ActivityEvent(
    Guid EventId, Guid EmployeeId, Guid WorkSessionId, ActivityKind Kind, string? AppName, long? ProcessId,
    string? State, DateTimeOffset StartedAt, DateTimeOffset EndedAt)
{
    public long DurationSeconds => (long)Math.Floor((EndedAt - StartedAt).TotalSeconds);
}

public sealed record PolicyInfo(
    string Version, string Title, string Summary, IReadOnlyList<string> Collected,
    IReadOnlyList<string> NotCollected, IReadOnlyList<string> Purposes, bool Accepted, DateTimeOffset? AcceptedAt,
    IReadOnlyList<string>? ScreenSharing = null,
    // Policy v4 (organization authorized admin-direct live monitoring); empty / false for v3.
    IReadOnlyList<string>? AuditAndRetention = null, IReadOnlyList<string>? EmployeeRights = null,
    IReadOnlyList<string>? SensitiveInformation = null, bool DirectMonitoring = false,
    DateTimeOffset? DirectMonitoringEffectiveAt = null);

public sealed record AcceptPolicyRequest(string Version);

/// <summary>GET /activity/tracking-status: the server decides whether recording is allowed right now.</summary>
public sealed record TrackingStatusDto(
    bool Allowed, string Reason, string PolicyVersion, bool PolicyAccepted, Guid? WorkSessionId,
    DateTimeOffset ServerTime);

public sealed record AppEventDto(Guid ClientEventId, string AppName, long ProcessId, DateTimeOffset StartedAt, DateTimeOffset EndedAt);
public sealed record StateEventDto(Guid ClientEventId, string State, DateTimeOffset StartedAt, DateTimeOffset EndedAt);

/// <summary>Only the work session id is sent. The server takes employee and organization from the token.</summary>
public sealed record UploadRequestDto(Guid WorkSessionId, List<AppEventDto> AppEvents, List<StateEventDto> StateEvents);

public sealed record RejectedEventDto(Guid ClientEventId, string Reason);
public sealed record UploadResultDto(int Accepted, int Duplicates, int Rejected, List<RejectedEventDto> RejectedEvents);

public sealed class ActivityTrackerOptions
{
    public static readonly TimeSpan MinIdleThreshold = TimeSpan.FromSeconds(30);
    public static readonly TimeSpan MaxIdleThreshold = TimeSpan.FromHours(2);
    public static readonly TimeSpan DefaultIdleThreshold = TimeSpan.FromMinutes(5);

    private TimeSpan _idle = DefaultIdleThreshold;

    /// <summary>No keyboard or mouse use for this long means "idle". Default 5 minutes, clamped to 30 s - 2 h.</summary>
    public TimeSpan IdleThreshold
    {
        get => _idle;
        init => _idle = value < MinIdleThreshold ? MinIdleThreshold : value > MaxIdleThreshold ? MaxIdleThreshold : value;
    }

    /// <summary>Long stretches are saved in pieces so little is lost if the PC loses power.</summary>
    public TimeSpan MaxSegment { get; init; } = TimeSpan.FromMinutes(5);

    public const string IdleVariable = "TRACKORA_IDLE_THRESHOLD_SECONDS";

    public static ActivityTrackerOptions FromEnvironment(Func<string, string?>? get = null)
    {
        get ??= Environment.GetEnvironmentVariable;
        return int.TryParse(get(IdleVariable), out var seconds) && seconds > 0
            ? new ActivityTrackerOptions { IdleThreshold = TimeSpan.FromSeconds(seconds) }
            : new ActivityTrackerOptions();
    }
}
