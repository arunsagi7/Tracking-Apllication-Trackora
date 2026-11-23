using Trackora.Core.Models;

namespace Trackora.Core.Activity;

public sealed class SystemTimeSource : ITimeSource
{
    public DateTimeOffset UtcNow => DateTimeOffset.UtcNow;
}

/// <summary>The PC clock corrected by the difference to the last server time, so event times line up with
/// the server's work session even if this PC's clock is a few minutes off.</summary>
public sealed class ServerAlignedTime : ITimeSource
{
    private readonly Func<DateTimeOffset> _local;
    private TimeSpan _offset;
    private bool _synced;

    public ServerAlignedTime() : this(() => DateTimeOffset.UtcNow) { }
    public ServerAlignedTime(Func<DateTimeOffset> local) => _local = local;

    public DateTimeOffset UtcNow => _local() + _offset;
    public TimeSpan Offset => _offset;

    public void Sync(DateTimeOffset serverTime)
    {
        var offset = serverTime - _local();
        if (offset.Duration() >= TimeSpan.FromHours(12)) return;                        // ignore absurd values
        if (_synced && (offset - _offset).Duration() < TimeSpan.FromSeconds(2)) return; // ignore network-latency jitter
        _offset = offset; _synced = true;
    }
}

/// <summary>Thread-safe in-memory queue (also the base of the file-backed queue).</summary>
public class InMemoryActivityQueue : IActivityQueue
{
    private readonly object _gate = new();
    private readonly List<ActivityEvent> _items = new();
    private readonly int _max;

    public InMemoryActivityQueue(int maxItems = 20_000) => _max = maxItems;

    public int Count { get { lock (_gate) return _items.Count; } }
    public long Dropped { get; private set; }

    public virtual void Enqueue(ActivityEvent item)
    {
        lock (_gate)
        {
            _items.Add(item);
            while (_items.Count > _max) { _items.RemoveAt(0); Dropped++; } // bounded: drop the oldest
            OnChanged();
        }
    }

    public IReadOnlyList<ActivityEvent> Peek(Guid employeeId, int max)
    {
        lock (_gate)
            return _items.Where(i => i.EmployeeId == employeeId).OrderBy(i => i.StartedAt).Take(max).ToList();
    }

    public void Remove(IEnumerable<Guid> eventIds)
    {
        var ids = eventIds.ToHashSet();
        lock (_gate) { _items.RemoveAll(i => ids.Contains(i.EventId)); OnChanged(); }
    }

    protected IReadOnlyList<ActivityEvent> Snapshot() { lock (_gate) return _items.ToList(); }
    protected void Load(IEnumerable<ActivityEvent> items) { lock (_gate) { _items.Clear(); _items.AddRange(items); } }
    protected virtual void OnChanged() { }
}

public sealed record TrackingDecision(TrackingMode Mode, string Reason)
{
    /// <summary>
    /// The only place that turns "who is signed in" and "what the server says" into a tracking mode.
    /// Recording needs: signed in AND the server confirms a valid work session, an accepted policy, no break.
    /// </summary>
    public static TrackingDecision Decide(bool authenticated, TrackingStatusDto? server)
    {
        if (!authenticated) return new(TrackingMode.Stopped, "You are signed out.");
        if (server is null) return new(TrackingMode.Stopped, "Waiting for the server to confirm your work session.");
        if (!server.PolicyAccepted || server.Reason == "POLICY_NOT_ACCEPTED")
            return new(TrackingMode.Stopped, "Accept the monitoring policy to allow tracking.");
        if (server.Allowed && server.WorkSessionId is not null) return new(TrackingMode.Active, "Work session active.");
        return server.Reason switch
        {
            "ON_BREAK" => new(TrackingMode.Paused, "You are on a break. Nothing is recorded."),
            "NOT_CLOCKED_IN" => new(TrackingMode.Stopped, "Clock in to start a work session."),
            "NO_EMPLOYEE_PROFILE" => new(TrackingMode.Stopped, "This account has no employee profile."),
            "EMPLOYEE_INACTIVE" => new(TrackingMode.Stopped, "Your employee record is inactive."),
            _ => new(TrackingMode.Stopped, "Tracking is not allowed right now."),
        };
    }

    /// <summary>An immediate local stop: the app's own clock-out or break response always wins.</summary>
    public static TrackingMode? LocalOverride(MyStatus status) => status.State switch
    {
        WorkState.Working => null,
        WorkState.OnBreak => TrackingMode.Paused,
        _ => TrackingMode.Stopped,
    };
}
