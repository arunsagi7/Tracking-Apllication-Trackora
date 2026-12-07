namespace Trackora.Core.Activity;

/// <summary>
/// Records which application is in the foreground and whether the employee is active or idle, but ONLY
/// while <see cref="Mode"/> is Active (an authorized, confirmed work session). Call <see cref="Tick"/>
/// every couple of seconds. It never reads window titles, keystrokes, clipboard or screen contents. For a web
/// browser it records the active tab's DOMAIN only, and only while <see cref="WebsiteTracking"/> is true (the server
/// sets it when the employee accepted a policy that discloses website recording).
///
/// Idle uses a grace model: after <see cref="ActivityTrackerOptions.IdleWarningThreshold"/> of no input a
/// countdown warning is raised; if input resumes it is canceled; only once the countdown has also elapsed
/// (warning + countdown) is the employee counted as IDLE, from that point on. Exactly one idle segment is
/// recorded per away period, and the employee can later mark it as work (see the reclassify endpoint).
/// </summary>
public sealed class ActivityTracker
{
    private readonly IForegroundAppProvider _foreground;
    private readonly IIdleTimeProvider _idle;
    private readonly ITimeSource _time;
    private readonly IActivityQueue _queue;
    private readonly ActivityTrackerOptions _options;
    private readonly IBrowserDomainProvider? _domains;
    private readonly object _gate = new();
    private bool _websiteTracking;

    /// <summary>A browser segment that opened before its domain was read may take the domain within this window
    /// instead of being split into a tiny "unknown site" piece.</summary>
    internal static readonly TimeSpan DomainSettle = TimeSpan.FromSeconds(5);

    private Guid _employee, _session;
    private DateTimeOffset _trackingStart;
    private (long Pid, string Name, string? Domain, DateTimeOffset Start)? _app;
    private (bool Idle, DateTimeOffset Start)? _state;
    private bool _warning;   // the countdown warning is currently showing (inactivity past the warning threshold)
    private TimeSpan? _lastSpan;          // diagnostics
    private DateTimeOffset? _lastInputAt; // diagnostics

    public ActivityTracker(IForegroundAppProvider foreground, IIdleTimeProvider idle, ITimeSource time,
        IActivityQueue queue, ActivityTrackerOptions? options = null, IBrowserDomainProvider? domains = null)
    {
        _foreground = foreground; _idle = idle; _time = time; _queue = queue;
        _options = options ?? new ActivityTrackerOptions();
        _domains = domains;
    }

    /// <summary>Record the website domain of browsers. Off by default; turning it off closes the current
    /// browser segment so no later time is attributed to a website.</summary>
    public bool WebsiteTracking
    {
        get { lock (_gate) return _websiteTracking; }
        set
        {
            lock (_gate)
            {
                if (_websiteTracking == value) return;
                _websiteTracking = value;
                if (!value && _app?.Domain is not null && Mode == TrackingMode.Active) CloseApp(_time.UtcNow);
            }
        }
    }

    public string? CurrentDomain { get { lock (_gate) return _app?.Domain; } }

    public TrackingMode Mode { get; private set; } = TrackingMode.Stopped;
    public string? CurrentApp { get { lock (_gate) return _app?.Name; } }
    public bool IsIdle { get { lock (_gate) return _state?.Idle ?? false; } }
    public bool IsWarning { get { lock (_gate) return _warning; } }
    /// <summary>Diagnostics only: inactivity measured at the last Tick while Active (null before the first one).</summary>
    public TimeSpan? LastIdleSpan { get { lock (_gate) return _lastSpan; } }
    /// <summary>Diagnostics only: when the last meaningful keyboard/mouse input happened, as of the last Tick.</summary>
    public DateTimeOffset? LastInputAt { get { lock (_gate) return _lastInputAt; } }
    public TimeSpan IdleThreshold => _options.IdleThreshold;
    public TimeSpan IdleWarningThreshold => _options.IdleWarningThreshold;
    public TimeSpan IdleCountdown => _options.IdleCountdown;
    public int EventsRecorded { get; private set; }
    public event EventHandler? Changed;
    /// <summary>An application segment opened (only while recording). Handlers must be quick.</summary>
    public event Action<ForegroundApp>? AppOpened;

    /// <summary>Inactivity reached the warning threshold: show the countdown. Arg = time left until idle.</summary>
    public event Action<TimeSpan>? IdleWarningStarted;
    /// <summary>Keyboard or mouse input resumed during the countdown: cancel it, stay active.</summary>
    public event EventHandler? IdleWarningCanceled;
    /// <summary>The countdown expired with no input: the employee is now counted idle.</summary>
    public event EventHandler? IdleConfirmed;
    /// <summary>Input resumed after an idle period: the app can offer to reclassify that idle time as work.</summary>
    public event Action<IdleReturn>? ReturnedFromIdle;

    public void Start(Guid employeeId, Guid workSessionId)
    {
        lock (_gate)
        {
            if (Mode == TrackingMode.Active && _employee == employeeId && _session == workSessionId) return;
            if (Mode == TrackingMode.Active) CloseAll(_time.UtcNow);
            _employee = employeeId; _session = workSessionId;
            _trackingStart = _time.UtcNow;
            _app = null; _state = null; _warning = false;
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
        TimeSpan? warnUntilIdle = null;   // -> IdleWarningStarted
        bool warnCanceled = false;        // -> IdleWarningCanceled
        bool idleConfirmed = false;       // -> IdleConfirmed
        IdleReturn? returned = null;      // -> ReturnedFromIdle
        lock (_gate)
        {
            if (Mode != TrackingMode.Active) return;
            var before = (_app?.Name, _app?.Domain, _state?.Idle);
            var now = _time.UtcNow;
            var span = _idle.GetIdleTime();
            if (span < TimeSpan.Zero) span = TimeSpan.Zero;
            var warnAt = _options.IdleWarningThreshold;
            var idleAt = _options.IdleThreshold;           // warnAt + countdown
            var lastInput = now - span;                    // moment of the last keyboard/mouse input
            _lastSpan = span; _lastInputAt = lastInput;
            var resumedAt = (DateTimeOffset?)null;

            if (_state is null)
            {
                if (span >= idleAt)
                {
                    _state = (true, Clamp(lastInput + idleAt, _trackingStart, now));
                }
                else
                {
                    _state = (false, now);
                    if (span >= warnAt) { _warning = true; warnUntilIdle = Max0(idleAt - span); }
                }
            }
            else if (!_state.Value.Idle)
            {
                if (span >= idleAt)
                {
                    // Grace expired: close the active segment at the idle-start point, open ONE idle segment.
                    var idleStart = Clamp(lastInput + idleAt, _state.Value.Start, now);
                    EmitState(false, _state.Value.Start, idleStart);
                    CloseApp(idleStart);                   // idle time is not application use
                    _state = (true, idleStart);
                    if (_warning) { _warning = false; idleConfirmed = true; }
                }
                else if (span >= warnAt)
                {
                    if (!_warning) { _warning = true; warnUntilIdle = Max0(idleAt - span); }
                }
                else
                {
                    if (_warning) { _warning = false; warnCanceled = true; }
                }
            }
            else // currently idle
            {
                if (span < warnAt)
                {
                    // The employee returned. Close the single idle segment at the moment of their input.
                    var idleStart = _state.Value.Start;
                    var activeStart = Clamp(lastInput, idleStart, now);
                    var idleId = EmitState(true, idleStart, activeStart);   // one idle segment per away period
                    _state = (false, activeStart);
                    resumedAt = activeStart;
                    if (idleId is { } id)
                        returned = new IdleReturn(id, activeStart - idleStart, idleStart, activeStart);
                }
                // else: still idle. Idle is never split on MaxSegment.
            }

            // Split only ACTIVE on MaxSegment (idle stays one contiguous segment).
            if (!_state.Value.Idle && now - _state.Value.Start >= _options.MaxSegment)
            {
                EmitState(false, _state.Value.Start, now);
                _state = (false, now);
            }

            if (!_state.Value.Idle) UpdateApp(now, resumedAt ?? now);
            changed = before != (_app?.Name, _app?.Domain, _state?.Idle);
        }
        if (warnUntilIdle is { } u) IdleWarningStarted?.Invoke(u);
        if (warnCanceled) IdleWarningCanceled?.Invoke(this, EventArgs.Empty);
        if (idleConfirmed) IdleConfirmed?.Invoke(this, EventArgs.Empty);
        if (returned is { } r) ReturnedFromIdle?.Invoke(r);
        if (changed) Changed?.Invoke(this, EventArgs.Empty);
    }

    private void UpdateApp(DateTimeOffset now, DateTimeOffset openAt)
    {
        var fg = _foreground.GetForegroundApp();
        if (fg is null || string.IsNullOrWhiteSpace(fg.Name)) { CloseApp(now); return; }
        var domain = ReadDomain(fg);
        if (_app is null) { _app = (fg.ProcessId, fg.Name, domain, openAt); AppOpened?.Invoke(fg); return; }
        var a = _app.Value;
        if (a.Pid != fg.ProcessId || a.Name != fg.Name)
        {
            CloseApp(now);                              // foreground changed
            _app = (fg.ProcessId, fg.Name, domain, now);
            AppOpened?.Invoke(fg);
        }
        else if (a.Domain is null && domain is not null && now - a.Start <= DomainSettle)
        {
            _app = (a.Pid, a.Name, domain, a.Start);    // the domain arrived just after the browser came forward
        }
        else if (!string.Equals(a.Domain, domain, StringComparison.Ordinal))
        {
            CloseApp(now);                              // same browser, another website (or none)
            _app = (fg.ProcessId, fg.Name, domain, now);
        }
        else if (now - a.Start >= _options.MaxSegment)
        {
            CloseApp(now);                              // same app, saved in pieces
            _app = (fg.ProcessId, fg.Name, domain, now);
        }
    }

    private string? ReadDomain(ForegroundApp fg)
    {
        if (!_websiteTracking || _domains is null || !BrowserApps.IsBrowser(fg.Name)) return null;
        try { return WebDomain.Normalize(_domains.GetDomain(fg)); }   // normalized again: never more than a host
        catch (Exception) { return null; }                              // a reader problem never stops tracking
    }

    private void CloseAll(DateTimeOffset at)
    {
        if (_state is { } s) EmitState(s.Idle, s.Start, at);
        _state = null;
        _warning = false;
        CloseApp(at);
    }

    private void CloseApp(DateTimeOffset at)
    {
        if (_app is { } a)
            Emit(new ActivityEvent(Guid.NewGuid(), _employee, _session, ActivityKind.App, a.Name, a.Pid, null, a.Start, at,
                a.Domain));
        _app = null;
    }

    /// <summary>Emits a state segment and returns its event id, or null if it was too short to record.</summary>
    private Guid? EmitState(bool idle, DateTimeOffset start, DateTimeOffset end)
    {
        var id = Guid.NewGuid();
        var recorded = Emit(new ActivityEvent(id, _employee, _session, ActivityKind.State, null, null,
            idle ? "IDLE" : "ACTIVE", start, end));
        return recorded ? id : (Guid?)null;
    }

    private bool Emit(ActivityEvent e)
    {
        if (e.DurationSeconds < 1) return false;        // drop slivers shorter than one second
        _queue.Enqueue(e);
        EventsRecorded++;
        return true;
    }

    private static TimeSpan Max0(TimeSpan v) => v < TimeSpan.Zero ? TimeSpan.Zero : v;
    private static DateTimeOffset Clamp(DateTimeOffset v, DateTimeOffset lo, DateTimeOffset hi) => v < lo ? lo : v > hi ? hi : v;
}
