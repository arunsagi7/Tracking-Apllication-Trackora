namespace Trackora.Core.Activity;

/// <summary>
/// Records which application is in the foreground and whether the employee is active or idle, but ONLY
/// while <see cref="Mode"/> is Active (an authorized, confirmed work session). Call <see cref="Tick"/>
/// every couple of seconds. It never reads window titles, keystrokes, clipboard or screen contents.
/// </summary>
public sealed class ActivityTracker
{
    private readonly IForegroundAppProvider _foreground;
    private readonly IIdleTimeProvider _idle;
    private readonly ITimeSource _time;
    private readonly IActivityQueue _queue;
    private readonly ActivityTrackerOptions _options;
    private readonly object _gate = new();

    private Guid _employee, _session;
    private DateTimeOffset _trackingStart;
    private (long Pid, string Name, DateTimeOffset Start)? _app;
    private (bool Idle, DateTimeOffset Start)? _state;

    public ActivityTracker(IForegroundAppProvider foreground, IIdleTimeProvider idle, ITimeSource time,
        IActivityQueue queue, ActivityTrackerOptions? options = null)
    {
        _foreground = foreground; _idle = idle; _time = time; _queue = queue;
        _options = options ?? new ActivityTrackerOptions();
    }

    public TrackingMode Mode { get; private set; } = TrackingMode.Stopped;
    public string? CurrentApp { get { lock (_gate) return _app?.Name; } }
    public bool IsIdle { get { lock (_gate) return _state?.Idle ?? false; } }
    public TimeSpan IdleThreshold => _options.IdleThreshold;
    public int EventsRecorded { get; private set; }
    public event EventHandler? Changed;
    /// <summary>An application segment opened (only while recording). Handlers must be quick.</summary>
    public event Action<ForegroundApp>? AppOpened;

    public void Start(Guid employeeId, Guid workSessionId)
    {
        lock (_gate)
        {
            if (Mode == TrackingMode.Active && _employee == employeeId && _session == workSessionId) return;
            if (Mode == TrackingMode.Active) CloseAll(_time.UtcNow);
            _employee = employeeId; _session = workSessionId;
            _trackingStart = _time.UtcNow;
            _app = null; _state = null;
            Mode = TrackingMode.Active;
        }
        Changed?.Invoke(this, EventArgs.Empty);
    }

    public void Pause() => Leave(TrackingMode.Paused);
    public void Stop() => Leave(TrackingMode.Stopped);

    private void Leave(TrackingMode target)
    {
        lock (_gate)
        {
            if (Mode == target) return;
            if (Mode == TrackingMode.Active) CloseAll(_time.UtcNow);
            Mode = target;
        }
        Changed?.Invoke(this, EventArgs.Empty);
    }

    public void Tick()
    {
        bool changed;
        lock (_gate)
        {
            if (Mode != TrackingMode.Active) return;
            var before = (_app?.Name, _state?.Idle);
            var now = _time.UtcNow;
            var span = _idle.GetIdleTime();
            if (span < TimeSpan.Zero) span = TimeSpan.Zero;
            var isIdle = span >= _options.IdleThreshold;
            var lastInput = now - span;        // moment of the last keyboard/mouse input
            var resumedAt = (DateTimeOffset?)null;

            if (_state is null)
            {
                _state = isIdle ? (true, Max(lastInput, _trackingStart)) : (false, now);
            }
            else if (!_state.Value.Idle && isIdle)
            {
                var idleStart = Clamp(lastInput, _state.Value.Start, now);
                EmitState(false, _state.Value.Start, idleStart);
                CloseApp(idleStart);                    // idle time is not application use
                _state = (true, idleStart);
            }
            else if (_state.Value.Idle && !isIdle)
            {
                var activeStart = Clamp(lastInput, _state.Value.Start, now);
                EmitState(true, _state.Value.Start, activeStart);
                _state = (false, activeStart);
                resumedAt = activeStart;
            }

            if (now - _state.Value.Start >= _options.MaxSegment)
            {
                EmitState(_state.Value.Idle, _state.Value.Start, now);
                _state = (_state.Value.Idle, now);
            }

            if (!_state.Value.Idle) UpdateApp(now, resumedAt ?? now);
            changed = before != (_app?.Name, _state?.Idle);
        }
        if (changed) Changed?.Invoke(this, EventArgs.Empty);
    }

    private void UpdateApp(DateTimeOffset now, DateTimeOffset openAt)
    {
        var fg = _foreground.GetForegroundApp();
        if (fg is null || string.IsNullOrWhiteSpace(fg.Name)) { CloseApp(now); return; }
        if (_app is null) { _app = (fg.ProcessId, fg.Name, openAt); AppOpened?.Invoke(fg); return; }
        if (_app.Value.Pid != fg.ProcessId || _app.Value.Name != fg.Name)
        {
            CloseApp(now);                              // foreground changed
            _app = (fg.ProcessId, fg.Name, now);
            AppOpened?.Invoke(fg);
        }
        else if (now - _app.Value.Start >= _options.MaxSegment)
        {
            CloseApp(now);                              // same app, saved in pieces
            _app = (fg.ProcessId, fg.Name, now);
        }
    }

    private void CloseAll(DateTimeOffset at)
    {
        if (_state is { } s) EmitState(s.Idle, s.Start, at);
        _state = null;
        CloseApp(at);
    }

    private void CloseApp(DateTimeOffset at)
    {
        if (_app is { } a)
            Emit(new ActivityEvent(Guid.NewGuid(), _employee, _session, ActivityKind.App, a.Name, a.Pid, null, a.Start, at));
        _app = null;
    }

    private void EmitState(bool idle, DateTimeOffset start, DateTimeOffset end) =>
        Emit(new ActivityEvent(Guid.NewGuid(), _employee, _session, ActivityKind.State, null, null,
            idle ? "IDLE" : "ACTIVE", start, end));

    private void Emit(ActivityEvent e)
    {
        if (e.DurationSeconds < 1) return;              // drop slivers shorter than one second
        _queue.Enqueue(e);
        EventsRecorded++;
    }

    private static DateTimeOffset Max(DateTimeOffset a, DateTimeOffset b) => a > b ? a : b;
    private static DateTimeOffset Clamp(DateTimeOffset v, DateTimeOffset lo, DateTimeOffset hi) => v < lo ? lo : v > hi ? hi : v;
}
