namespace Trackora.Core.Activity;

public interface IForegroundAppProvider { ForegroundApp? GetForegroundApp(); }

/// <summary>How long since the last keyboard or mouse input. Timing only: never what was typed or clicked.</summary>
public interface IIdleTimeProvider { TimeSpan GetIdleTime(); }

public interface ITimeSource { DateTimeOffset UtcNow { get; } }

public interface IActivityQueue
{
    int Count { get; }
    long Dropped { get; }
    void Enqueue(ActivityEvent item);
    /// <summary>Oldest events of one employee first.</summary>
    IReadOnlyList<ActivityEvent> Peek(Guid employeeId, int max);
    void Remove(IEnumerable<Guid> eventIds);
}

public interface IActivityApi
{
    Task<PolicyInfo> GetPolicyAsync(CancellationToken ct = default);
    Task<PolicyInfo> AcceptPolicyAsync(string version, CancellationToken ct = default);
    Task<TrackingStatusDto> GetTrackingStatusAsync(CancellationToken ct = default);
    Task<UploadResultDto> UploadAsync(UploadRequestDto request, CancellationToken ct = default);
    Task<ReclassifyResultDto> ReclassifyIdleAsync(Guid clientEventId, string? reason, CancellationToken ct = default);
    /// <summary>Ask for an idle segment to count as work, with a reason. An admin approves or rejects it.</summary>
    Task<IdleRequestResultDto> RequestIdleAsWorkAsync(Guid clientEventId, string reason, CancellationToken ct = default);
    /// <summary>My own active/idle totals and app usage (with websites) for today, in the organization's time zone.</summary>
    Task<MyActivitySummaryDto> GetMyTodaySummaryAsync(CancellationToken ct = default);
    /// <summary>My latest unread in-app notifications (the same ones as the web dashboard's bell).</summary>
    Task<IReadOnlyList<NotificationDto>> GetMyUnreadNotificationsAsync(CancellationToken ct = default);
    /// <summary>My latest notifications, read and unread (the desktop Notifications panel).</summary>
    Task<IReadOnlyList<NotificationDto>> GetMyNotificationsAsync(CancellationToken ct = default);
    /// <summary>The real number of unread notifications (not limited to the latest page).</summary>
    Task<int> GetUnreadNotificationCountAsync(CancellationToken ct = default);
    /// <summary>Marks all my notifications read (clears the count on the taskbar icon and the web bell).</summary>
    Task MarkAllNotificationsReadAsync(CancellationToken ct = default);
    Task MarkNotificationReadAsync(Guid id, CancellationToken ct = default);
}
