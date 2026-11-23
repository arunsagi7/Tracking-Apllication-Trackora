using Trackora.Core.Activity;
using Trackora.Core.Models;
using Trackora.Core.Session;

namespace Trackora.Core.ScreenShare;

/// <summary>
/// The employee side of consent-based live screen sharing.
///
/// Guarantees (tested in ScreenShareTests):
/// * nothing is captured unless the employee approved this specific request (<see cref="ApproveAsync"/>);
/// * only an employee who is signed in and Working is ever asked;
/// * sharing stops at once on: employee stop, a server "stop" (admin stop, clock-out, break, logout, expiry),
///   sign-out or lost authorization, clock-out or break seen locally, the capture ending, or no confirmation
///   from the server for longer than <see cref="OfflineGrace"/>.
///
/// All calls are expected on one thread (the UI thread); continuations return to it.
/// </summary>
public sealed class ScreenShareCoordinator
{
    public static readonly TimeSpan PollEvery = TimeSpan.FromSeconds(2);
    public static readonly TimeSpan HeartbeatEvery = TimeSpan.FromSeconds(15);
    /// <summary>Shorter than the server's 60 s heartbeat timeout, so this app always stops first.</summary>
    public static readonly TimeSpan OfflineGrace = TimeSpan.FromSeconds(45);

    private readonly IScreenShareApi _api;
    private readonly IScreenPublisher _publisher;
    private readonly ISessionState _session;
    private readonly ITimeSource _time;
    private readonly SynchronizationContext? _context;
    private DateTimeOffset _lastConfirmed;
    private bool _polling;

    public ScreenShareCoordinator(IScreenShareApi api, IScreenPublisher publisher, ISessionState session, ITimeSource time)
    {
        _api = api; _publisher = publisher; _session = session; _time = time;
        _context = SynchronizationContext.Current; // the UI thread in the app; null in tests
        _session.Changed += (_, _) => OnOwnThread(OnSessionChangedAsync);
        _publisher.Ended += (_, reason) => OnOwnThread(() => OnPublisherEndedAsync(reason));
    }

    public ShareState State { get; private set; } = ShareState.Idle;
    public PendingRequestDto? Pending { get; private set; }
    public Guid? ActiveRequestId { get; private set; }
    public string? ViewerName { get; private set; }
    /// <summary>Last thing worth telling the employee (why sharing ended, an error ...).</summary>
    public string? Message { get; private set; }
    public bool Configured { get; private set; }

    public event EventHandler? Changed;

    private bool EligibleToBeAsked =>
        _session.IsAuthenticated && _session.User?.EmployeeId is not null && _session.Status?.State == WorkState.Working;

    /// <summary>Poll for a request (every <see cref="PollEvery"/>). Never starts anything by itself.</summary>
    public async Task PollAsync(CancellationToken ct = default)
    {
        if (_polling || !_session.IsAuthenticated || _session.User?.EmployeeId is null) return;
        if (State is ShareState.Starting or ShareState.Sharing) return;
        _polling = true;
        try
        {
            MyPendingDto pending;
            try { pending = await _api.GetPendingAsync(ct); }
            catch (ApiException) { return; } // offline or signed out: simply no request
            Configured = pending.Configured;
            var request = pending.Request;
            var valid = request is { Status: "PENDING" } && request.ExpiresAt > pending.ServerTime && EligibleToBeAsked;

            if (State == ShareState.AwaitingAnswer)
            {
                if (!valid || request!.Id != Pending!.Id)
                    Reset("The screen-sharing request was withdrawn or expired.");
                return;
            }
            if (valid)
            {
                Pending = request;
                ViewerName = request!.RequestedByName;
                Message = null;
                State = ShareState.AwaitingAnswer;
                Raise();
                _ = ApproveAsync();
            }
        }
        finally { _polling = false; }
    }

    /// <summary>Close the prompt locally when its time is up (called by the UI timer).</summary>
    public void ExpirePromptIfDue(DateTimeOffset serverNow)
    {
        if (State == ShareState.AwaitingAnswer && Pending is { } p && serverNow >= p.ExpiresAt)
            Reset("The screen-sharing request expired.");
    }

    /// <summary>The employee clicked Allow. Only now is a publish token requested and the picker shown.</summary>
    public async Task<bool> ApproveAsync(CancellationToken ct = default)
    {
        if (State != ShareState.AwaitingAnswer || Pending is not { } request) return false;
        if (!EligibleToBeAsked) { Reset("Screen sharing is only possible while you are working."); return false; }
        State = ShareState.Starting;
        Raise();

        PublisherTokenDto token;
        try { token = await _api.ApproveAsync(request.Id, ct); }
        catch (ApiException ex) { Reset(ex.Message); return false; }

        bool started;
        try { started = await _publisher.StartAsync(token, request.RequestedByName, ct); }
        catch (Exception) { started = false; }
        if (!started || State != ShareState.Starting)
        {
            await _publisher.StopAsync();
            await TellServerStoppedAsync(request.Id);
            if (State == ShareState.Starting) Reset("Screen sharing was not started.");
            return false;
        }

        try { await _api.StartedAsync(request.Id, ct); }
        catch (ApiException ex)
        {
            await _publisher.StopAsync();
            Reset(EndReasons.IsAuthLoss(ex) ? "Screen sharing stopped: your sign-in is no longer valid." : ex.Message);
            return false;
        }
        ActiveRequestId = request.Id;
        Pending = null;
        _lastConfirmed = _time.UtcNow;
        State = ShareState.Sharing;
        Raise();
        return true;
    }

    public async Task RejectAsync(CancellationToken ct = default)
    {
        if (State != ShareState.AwaitingAnswer || Pending is not { } request) return;
        Reset("You declined the screen-sharing request.");
        try { await _api.RejectAsync(request.Id, ct); } catch (ApiException) { /* it expires on the server anyway */ }
    }

    /// <summary>Every <see cref="HeartbeatEvery"/> while sharing: the server can end the share at any time.</summary>
    public async Task HeartbeatAsync(CancellationToken ct = default)
    {
        if (State != ShareState.Sharing || ActiveRequestId is not { } id) return;
        if (!EligibleToBeAsked) { await EndAsync("Screen sharing stopped because you are no longer working.", tellServer: _session.IsAuthenticated); return; }
        try
        {
            var hb = await _api.HeartbeatAsync(id, ct);
            _lastConfirmed = _time.UtcNow;
            if (!hb.KeepSharing) await EndAsync(EndReasons.Explain(hb.EndReason), tellServer: false);
        }
        catch (ApiException ex) when (EndReasons.IsAuthLoss(ex))
        {
            await EndAsync("Screen sharing stopped: your sign-in is no longer valid.", tellServer: false);
        }
        catch (ApiException)
        {
            if (_time.UtcNow - _lastConfirmed > OfflineGrace)
                await EndAsync("Screen sharing stopped because the Trackora server could not be reached.", tellServer: true);
        }
    }

    /// <summary>The employee clicked Stop Sharing (or signs out / exits).</summary>
    public Task StopAsync(string message = "You stopped sharing your screen.") =>
        State switch
        {
            ShareState.Sharing or ShareState.Starting => EndAsync(message, tellServer: true),
            ShareState.AwaitingAnswer => RejectAsync(),
            _ => Task.CompletedTask,
        };

    private async Task OnSessionChangedAsync()
    {
        if (State == ShareState.Idle) return;
        if (EligibleToBeAsked) return;
        var why = !_session.IsAuthenticated ? "Screen sharing stopped because you signed out."
            : _session.Status?.State == WorkState.OnBreak ? "Screen sharing stopped because you started a break."
            : "Screen sharing stopped because your work session ended.";
        if (State == ShareState.AwaitingAnswer) { Reset(why); return; }
        await EndAsync(why, tellServer: _session.IsAuthenticated);
    }

    private async Task OnPublisherEndedAsync(string reason)
    {
        if (State is not (ShareState.Sharing or ShareState.Starting)) return;
        await EndAsync(reason == "capture_ended" ? "Screen sharing stopped." : "Screen sharing was disconnected.", tellServer: true);
    }

    private async Task EndAsync(string message, bool tellServer)
    {
        var id = ActiveRequestId ?? Pending?.Id;
        Reset(message); // state first: nothing can restart while the calls below run
        await _publisher.StopAsync();
        if (tellServer && id is { } requestId) await TellServerStoppedAsync(requestId);
    }

    private async Task TellServerStoppedAsync(Guid id)
    {
        try { await _api.StopAsync(id); } catch (ApiException) { /* the server ends it anyway (heartbeat timeout) */ }
    }

    private void Reset(string? message)
    {
        State = ShareState.Idle;
        Pending = null;
        ActiveRequestId = null;
        Message = message;
        Raise();
    }

    private void Raise() => Changed?.Invoke(this, EventArgs.Empty);

    /// <summary>Session events can arrive on any thread; the publisher must be driven from the UI thread.</summary>
    private void OnOwnThread(Func<Task> action)
    {
        if (_context is null || SynchronizationContext.Current == _context) _ = action();
        else _context.Post(_ => _ = action(), null);
    }
}
