using Trackora.Core.Models;
using Trackora.Core.Session;

namespace Trackora.Core.Activity;

/// <summary>
/// Connects sign-in state, the server's tracking decision, the tracker and the uploader.
/// Recording is allowed only while: signed in + server confirms a work session + policy accepted + not on break.
/// Any doubt (sign-out, expiry, clock-out, break, lost authorization, no confirmation for too long) stops it.
/// </summary>
public sealed class TrackingCoordinator
{
    /// <summary>How long a past server confirmation is trusted while the server cannot be reached.</summary>
    public static readonly TimeSpan OfflineGrace = TimeSpan.FromMinutes(10);

    private readonly ISessionState _session;
    private readonly IActivityApi _api;
    private readonly ActivityTracker _tracker;
    private readonly ActivityUploader _uploader;
    private readonly ITimeSource _time;
    private readonly Action<DateTimeOffset>? _syncClock;
    private readonly AppIconSync? _icons;
    private DateTimeOffset? _lastConfirmed;
    private Guid _workSession;
    private int _refreshing;

    public TrackingCoordinator(ISessionState session, IActivityApi api, ActivityTracker tracker,
        ActivityUploader uploader, ITimeSource time, Action<DateTimeOffset>? syncClock = null, AppIconSync? icons = null)
    {
        _session = session; _api = api; _tracker = tracker; _uploader = uploader; _time = time; _syncClock = syncClock;
        _icons = icons;
        if (icons is not null) _tracker.AppOpened += icons.Notice;   // applications seen while recording only
        _session.Changed += OnSessionChanged;
    }

    public TrackingDecision Decision { get; private set; } = new(TrackingMode.Stopped, "You are signed out.");
    public TrackingStatusDto? LastServerStatus { get; private set; }
    public event EventHandler? Changed;

    /// <summary>Sign-in state changed locally (sign-out, clock-out, break): act at once, before asking the server.</summary>
    private void OnSessionChanged(object? sender, EventArgs e)
    {
        if (!_session.IsAuthenticated) { LastServerStatus = null; _lastConfirmed = null; _icons?.Reset(); Apply(TrackingMode.Stopped, "You are signed out."); return; }
        if (_session.Status is { } status && TrackingDecision.LocalOverride(status) is { } mode)
        {
            _lastConfirmed = null;
            Apply(mode, mode == TrackingMode.Paused ? "You are on a break. Nothing is recorded." : "Clock in to start a work session.");
        }
    }

    /// <summary>Asks the server whether recording is allowed and applies the answer.</summary>
    public async Task RefreshAsync(CancellationToken ct = default)
    {
        if (!_session.IsAuthenticated) { Apply(TrackingMode.Stopped, "You are signed out."); return; }
        if (Interlocked.Exchange(ref _refreshing, 1) == 1) return;
        try
        {
            TrackingStatusDto status;
            try { status = await _api.GetTrackingStatusAsync(ct).ConfigureAwait(false); }
            catch (ApiException ex) when (ex.Kind is ApiErrorKind.Network or ApiErrorKind.Unavailable or ApiErrorKind.Server or ApiErrorKind.RateLimited)
            {
                // Cannot reach the server: keep recording only for a short grace period after the last confirmation.
                if (_tracker.Mode == TrackingMode.Active && _lastConfirmed is { } at && _time.UtcNow - at <= OfflineGrace) return;
                Apply(TrackingMode.Stopped, "Cannot reach the server to confirm your work session.");
                return;
            }
            catch (ApiException ex)
            {
                // 401 / 403 / anything else: authorization is gone or in doubt.
                _lastConfirmed = null;
                Apply(TrackingMode.Stopped, ex.Kind is ApiErrorKind.SessionExpired or ApiErrorKind.Unauthorized
                    ? "Your sign-in expired." : "You are not authorized to be tracked.");
                return;
            }

            LastServerStatus = status;
            _syncClock?.Invoke(status.ServerTime);
            var decision = TrackingDecision.Decide(_session.IsAuthenticated, status);
            _lastConfirmed = decision.Mode == TrackingMode.Active ? _time.UtcNow : null;
            if (decision.Mode == TrackingMode.Active && _session.User?.EmployeeId is { } employee && status.WorkSessionId is { } ws)
            {
                if (_workSession != ws && _tracker.Mode == TrackingMode.Active) _tracker.Stop(); // new session: start clean
                _workSession = ws;
                _tracker.Start(employee, ws); // no-op when already running this session
                // Websites only when the policy the employee accepted discloses it (the server decides).
                _tracker.WebsiteTracking = status.WebsiteTracking;
                Decision = decision;
                Changed?.Invoke(this, EventArgs.Empty);
            }
            else Apply(decision.Mode, decision.Reason);
        }
        finally { Interlocked.Exchange(ref _refreshing, 0); }
    }

    /// <summary>Call every couple of seconds from a timer.</summary>
    public void Tick()
    {
        // Safety net: never record without a signed-in user, even if an event was missed.
        if (_tracker.Mode == TrackingMode.Active && !_session.IsAuthenticated) { Apply(TrackingMode.Stopped, "You are signed out."); return; }
        _tracker.Tick();
    }

    /// <summary>Uploads whatever is queued for the signed-in employee. Safe to call often.</summary>
    public async Task<FlushOutcome?> FlushAsync(bool force = false, CancellationToken ct = default)
    {
        if (!_session.IsAuthenticated || _session.User?.EmployeeId is not { } employee) return null;
        var outcome = await _uploader.FlushAsync(employee, force, ct).ConfigureAwait(false);
        if (_icons is not null && _session.IsAuthenticated) await _icons.FlushAsync(ct).ConfigureAwait(false);
        return outcome;
    }

    private void Apply(TrackingMode mode, string reason)
    {
        _tracker.WebsiteTracking = false;
        switch (mode)
        {
            case TrackingMode.Stopped: _tracker.Stop(); break;
            case TrackingMode.Paused: _tracker.Pause(); break;
        }
        Decision = new TrackingDecision(mode, reason);
        Changed?.Invoke(this, EventArgs.Empty);
    }
}
