using Trackora.Core.Models;

namespace Trackora.Core.Activity;

public enum TrackingMode { Stopped, Paused, Active }
public enum ActivityKind { App, State }

/// <summary>The application in the foreground. Only the process name and number: never a window title.
/// For a browser, the tracker may add the active tab's DOMAIN (see <see cref="IBrowserDomainProvider"/>).</summary>
public sealed record ForegroundApp(long ProcessId, string Name);

/// <summary>One recorded segment, queued locally until it is uploaded. Ids make uploads idempotent.</summary>
public sealed record ActivityEvent(
    Guid EventId, Guid EmployeeId, Guid WorkSessionId, ActivityKind Kind, string? AppName, long? ProcessId,
    string? State, DateTimeOffset StartedAt, DateTimeOffset EndedAt, string? Domain = null)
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
    DateTimeOffset ServerTime, bool WebsiteTracking = false);

public sealed record AppEventDto(Guid ClientEventId, string AppName, long ProcessId, DateTimeOffset StartedAt, DateTimeOffset EndedAt,
    string? Domain = null);
public sealed record StateEventDto(Guid ClientEventId, string State, DateTimeOffset StartedAt, DateTimeOffset EndedAt);

/// <summary>Only the work session id is sent. The server takes employee and organization from the token.</summary>
public sealed record UploadRequestDto(Guid WorkSessionId, List<AppEventDto> AppEvents, List<StateEventDto> StateEvents);

public sealed record RejectedEventDto(Guid ClientEventId, string Reason);
public sealed record UploadResultDto(int Accepted, int Duplicates, int Rejected, List<RejectedEventDto> RejectedEvents);

/// <summary>POST /activity/idle/reclassify: the employee marks one of their own idle segments as work.</summary>
public sealed record ReclassifyIdleRequestDto(Guid ClientEventId, string? Reason);
public sealed record ReclassifyResultDto(bool Reclassified, Guid ClientEventId, string State, int Seconds);

/// <summary>POST /activity/idle/requests: the employee says an idle segment was work and gives a reason.
/// The time stays idle until an admin or manager approves it (then it counts as work) or rejects it.</summary>
public sealed record IdleRequestCreateDto(Guid ClientEventId, string Reason);
public sealed record IdleRequestResultDto(Guid Id, Guid ClientEventId, string Status, int IdleSeconds, string Reason);

/// <summary>GET /activity/my-summary: the employee's own totals for a day range (used by the desktop Home/Activity tabs).</summary>
public sealed record MyWebsiteUsageDto(string Domain, int TotalSeconds);
public sealed record MyAppUsageDto(string AppName, int TotalSeconds, List<MyWebsiteUsageDto>? Websites);
public sealed record MyActivitySummaryDto(int TotalActiveSeconds, int TotalIdleSeconds, List<MyAppUsageDto> Apps);

/// <summary>GET /notifications/: one in-app notification for me (task assigned, idle time approved, rework, comment …).</summary>
public sealed record NotificationDto(
    Guid Id, string SenderName, string Title, string Message, string EventType, string ActionUrl, bool IsRead,
    DateTimeOffset CreatedAt);

public sealed record UnreadCountDto(int UnreadCount);

/// <summary>Ready-made reasons offered when the employee says they were working while idle.</summary>
public static class IdleReasons
{
    public static readonly IReadOnlyList<string> Presets = new[]
    {
        "Meeting", "Phone call", "Discussion with a colleague", "Reading or reviewing documents", "Training", "Other",
    };

    public const int MinLength = 3;
    public const int MaxLength = 500;

    /// <summary>The reason sent to the server: the preset plus any details, trimmed and capped. Null if too short.</summary>
    public static string? Compose(string? preset, string? details)
    {
        var p = (preset ?? "").Trim();
        var d = (details ?? "").Trim();
        var text = p.Length == 0 || p == "Other" ? d : d.Length == 0 ? p : $"{p}: {d}";
        if (text.Length < MinLength) return null;
        return text.Length > MaxLength ? text[..MaxLength] : text;
    }
}

/// <summary>Raised when the employee returns after an idle period, so the app can offer to reclassify it.</summary>
public sealed record IdleReturn(Guid IdleEventId, TimeSpan IdleDuration, DateTimeOffset IdleStart, DateTimeOffset IdleEnd);

public sealed class ActivityTrackerOptions
{
    public static readonly TimeSpan MinIdleWarning = TimeSpan.FromSeconds(30);
    public static readonly TimeSpan MaxIdleWarning = TimeSpan.FromHours(2);
    public static readonly TimeSpan DefaultIdleWarning = TimeSpan.FromMinutes(3);
    public static readonly TimeSpan MinCountdown = TimeSpan.FromSeconds(5);
    public static readonly TimeSpan MaxCountdown = TimeSpan.FromMinutes(2);
    public static readonly TimeSpan DefaultCountdown = TimeSpan.FromSeconds(30);

    private TimeSpan _warning = DefaultIdleWarning;
    private TimeSpan _countdown = DefaultCountdown;

    /// <summary>No keyboard or mouse use for this long triggers the on-screen countdown. Default 3 minutes,
    /// clamped to 30 s - 2 h.</summary>
    public TimeSpan IdleWarningThreshold
    {
        get => _warning;
        init => _warning = value < MinIdleWarning ? MinIdleWarning : value > MaxIdleWarning ? MaxIdleWarning : value;
    }

    /// <summary>The visible countdown shown before idle actually begins. Default 30 s, clamped to 5 s - 2 min.</summary>
    public TimeSpan IdleCountdown
    {
        get => _countdown;
        init => _countdown = value < MinCountdown ? MinCountdown : value > MaxCountdown ? MaxCountdown : value;
    }

    /// <summary>Time from the last input until the employee is counted idle: warning threshold + countdown.
    /// Grace model: everything before this point is still ACTIVE.</summary>
    public TimeSpan IdleThreshold => IdleWarningThreshold + IdleCountdown;

    /// <summary>Long ACTIVE stretches are saved in pieces so little is lost if the PC loses power. Idle is
    /// never split: one idle segment per away period.</summary>
    public TimeSpan MaxSegment { get; init; } = TimeSpan.FromMinutes(5);

    public const string WarningVariable = "TRACKORA_IDLE_WARNING_SECONDS";
    public const string CountdownVariable = "TRACKORA_IDLE_COUNTDOWN_SECONDS";
    // Backward compatibility: the old single idle-threshold variable now sets the warning threshold.
    public const string LegacyIdleVariable = "TRACKORA_IDLE_THRESHOLD_SECONDS";

    public static ActivityTrackerOptions FromEnvironment(Func<string, string?>? get = null)
    {
        get ??= Environment.GetEnvironmentVariable;
        var defaults = new ActivityTrackerOptions();
        var warning = ParseSeconds(get(WarningVariable)) ?? ParseSeconds(get(LegacyIdleVariable)) ?? defaults.IdleWarningThreshold;
        var countdown = ParseSeconds(get(CountdownVariable)) ?? defaults.IdleCountdown;
        return new ActivityTrackerOptions { IdleWarningThreshold = warning, IdleCountdown = countdown };
    }

    private static TimeSpan? ParseSeconds(string? value) =>
        int.TryParse(value, out var seconds) && seconds > 0 ? TimeSpan.FromSeconds(seconds) : null;
}
