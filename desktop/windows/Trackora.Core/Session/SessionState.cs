using Trackora.Core.Models;

namespace Trackora.Core.Session;

public interface ISessionState
{
    bool IsAuthenticated { get; }
    CurrentUser? User { get; }
    EmployeeProfile? Profile { get; }
    MyStatus? Status { get; }
    /// <summary>Local monotonic time elapsed since <see cref="Status"/> was received (display only).</summary>
    TimeSpan SinceStatus { get; }
    event EventHandler? Changed;
    void SignedIn(CurrentUser user);
    void SetProfile(EmployeeProfile profile);
    void SetStatus(MyStatus status);
    void Clear();
}

/// <summary>Holds the signed-in user, profile and the latest server-reported status.</summary>
public sealed class SessionState : ISessionState
{
    private readonly Func<long> _ticks;
    private long _statusAt;

    public SessionState() : this(() => System.Diagnostics.Stopwatch.GetTimestamp()) { }
    public SessionState(Func<long> ticks) => _ticks = ticks;

    public bool IsAuthenticated => User is not null;
    public CurrentUser? User { get; private set; }
    public EmployeeProfile? Profile { get; private set; }
    public MyStatus? Status { get; private set; }

    public TimeSpan SinceStatus =>
        Status is null ? TimeSpan.Zero : TimeSpan.FromSeconds((_ticks() - _statusAt) / (double)System.Diagnostics.Stopwatch.Frequency);

    public event EventHandler? Changed;

    public void SignedIn(CurrentUser user) { User = user; Changed?.Invoke(this, EventArgs.Empty); }
    public void SetProfile(EmployeeProfile profile) { Profile = profile; Changed?.Invoke(this, EventArgs.Empty); }

    public void SetStatus(MyStatus status)
    {
        Status = status;
        _statusAt = _ticks();
        Changed?.Invoke(this, EventArgs.Empty);
    }

    public void Clear()
    {
        User = null; Profile = null; Status = null;
        Changed?.Invoke(this, EventArgs.Empty);
    }
}
