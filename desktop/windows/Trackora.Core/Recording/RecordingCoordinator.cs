using Trackora.Core.Activity;
using Trackora.Core.Models;
using Trackora.Core.Session;

namespace Trackora.Core.Recording;

/// <summary>
/// Records the work session in short segments and uploads them. Recording runs only while: signed in + clocked in and
/// not on a break + the server confirms it (organization switched on, policy accepted) + the badge is visible.
/// Sign-out, clock-out and a break stop the capture at once, before the server is asked.
/// Call <see cref="TickAsync"/> every couple of seconds from the UI thread.
/// </summary>
public sealed class RecordingCoordinator
{
    public static readonly TimeSpan CheckEvery = TimeSpan.FromSeconds(10);
    public static readonly TimeSpan OfflineGrace = TimeSpan.FromMinutes(10);
    public static readonly TimeSpan RestartDelay = TimeSpan.FromSeconds(15);
    public static readonly TimeSpan Shortest = TimeSpan.FromSeconds(3);
    private static readonly TimeSpan FirstRetry = TimeSpan.FromSeconds(30), LongestRetry = TimeSpan.FromMinutes(10);

    private sealed record Current(ISegmentRecording Recording, Guid EmployeeId, Guid WorkSessionId, DateTimeOffset StartedAt, TimeSpan Length);

    private readonly ISessionState _session;
    private readonly IRecordingApi _api;
    private readonly ISegmentRecorder _recorder;
    private readonly IRecordingIndicator _indicator;
    private readonly IRecordingQueue _queue;
    private readonly ITimeSource _time;
    private readonly Action<Action> _post;
    private readonly Action<DateTimeOffset>? _syncClock;
    private readonly Action<string>? _log;
    private volatile Current? _current;
    private RecordingStatusDto? _allowed;
    private DateTimeOffset? _lastConfirmed;
    private DateTimeOffset _nextCheck, _startAfter, _uploadAfter;
    private TimeSpan _retry = FirstRetry;
    private int _ticking, _uploading;
    private Task _storing = Task.CompletedTask;

    /// <param name="post">Runs an action on the UI thread.</param>
    public RecordingCoordinator(ISessionState session, IRecordingApi api, ISegmentRecorder recorder, IRecordingIndicator indicator,
        IRecordingQueue queue, ITimeSource time, Action<Action> post, Action<DateTimeOffset>? syncClock = null, Action<string>? log = null)
    {
        _session = session; _api = api; _recorder = recorder; _indicator = indicator; _queue = queue; _time = time;
        _post = post; _syncClock = syncClock; _log = log;
        _session.Changed += OnSessionChanged;
    }

    public bool IsRecording => _current is not null;

    private bool LocallyWorking => _session.IsAuthenticated && _session.Status?.State == WorkState.Working;

    private void OnSessionChanged(object? sender, EventArgs e)
    {
        if (LocallyWorking) { _nextCheck = default; return; }
        _current?.Recording.StopCapture();   // at once, on whatever thread this is
        _post(() => { if (!LocallyWorking) StopLocally(); });
    }

    private void StopLocally()
    {
        _allowed = null; _lastConfirmed = null;
        End(keep: true);
        _indicator.Close();
    }

    public async Task TickAsync(CancellationToken ct = default)
    {
        if (Interlocked.Exchange(ref _ticking, 1) == 1) return;
        try
        {
            if (!LocallyWorking) { StopLocally(); return; }
            if (_time.UtcNow >= _nextCheck) await RefreshAsync(ct);
            if (!LocallyWorking) { StopLocally(); return; }   // may have changed while the server answered

            if (_current is { Recording.EndedReason: { } reason })
            {
                _log?.Invoke($"Screen recording paused: {reason}");
                _startAfter = _time.UtcNow + RestartDelay;
                End(keep: true);
            }
            if (_allowed is not { } options) { _indicator.Close(); return; }
            if (_current is { } c && _time.UtcNow - c.StartedAt >= c.Length) End(keep: true);
            if (_current is null) Begin(options);
        }
        finally { Interlocked.Exchange(ref _ticking, 0); }
    }

    private async Task RefreshAsync(CancellationToken ct)
    {
        _nextCheck = _time.UtcNow + CheckEvery;
        RecordingStatusDto status;
        try { status = await _api.GetStatusAsync(ct); }
        catch (ApiException ex) when (ex.Kind is ApiErrorKind.Network or ApiErrorKind.Unavailable or ApiErrorKind.Server or ApiErrorKind.RateLimited)
        {
            // Cannot reach the server: go on only for a short time after the last confirmation.
            if (_lastConfirmed is { } at && _time.UtcNow - at <= OfflineGrace) return;
            _allowed = null;
            End(keep: true);
            return;
        }
        catch (ApiException) { _allowed = null; End(keep: false); return; }

        _syncClock?.Invoke(status.ServerTime);
        if (status.Allowed && status.WorkSessionId is { } ws)
        {
            if (_current is { } c && c.WorkSessionId != ws) End(keep: true);
            _allowed = status;
            _lastConfirmed = _time.UtcNow;
            return;
        }
        // The server knows more than this app (a break or clock-out from the web, a new policy): the running segment may
        // contain time that must not be recorded, so it is thrown away.
        if (_current is not null) _log?.Invoke($"Screen recording stopped by the server: {status.Reason}");
        _allowed = null; _lastConfirmed = null;
        End(keep: false);
    }

    private void Begin(RecordingStatusDto options)
    {
        if (_time.UtcNow < _startAfter || _session.User?.EmployeeId is not { } employee || options.WorkSessionId is not { } ws) return;
        if (!_indicator.IsVisibleToEmployee && !_indicator.Show()) { _startAfter = _time.UtcNow + RestartDelay; return; }
        var startedAt = _time.UtcNow;
        var recording = _recorder.Start(options, () => _indicator.IsVisibleToEmployee);
        if (recording is null)
        {
            _log?.Invoke("Screen recording could not start");
            _startAfter = startedAt + RestartDelay;
            _indicator.Close();
            return;
        }
        _current = new Current(recording, employee, ws, startedAt, TimeSpan.FromSeconds(options.SegmentSeconds));
        if (!LocallyWorking) recording.StopCapture();   // a stop that arrived meanwhile wins
    }

    private void End(bool keep)
    {
        if (_current is not { } c) return;
        _current = null;
        c.Recording.StopCapture();
        _storing = StoreAsync(_storing, c, keep);
    }

    private async Task StoreAsync(Task previous, Current c, bool keep)
    {
        try { await previous.ConfigureAwait(false); } catch (Exception) { /* already logged */ }
        try
        {
            var video = await c.Recording.FinishAsync().ConfigureAwait(false);
            if (!keep || video is null || c.Recording.Captured < Shortest) return;
            _queue.Add(new RecordedSegment(Guid.NewGuid(), c.EmployeeId, c.WorkSessionId, c.StartedAt,
                c.StartedAt + c.Recording.Captured, video));
        }
        catch (Exception ex) { _log?.Invoke($"A recorded segment could not be saved: {ex.GetType().Name}"); }
    }

    /// <summary>Uploads what is waiting, oldest first. Safe to call often.</summary>
    public async Task UploadAsync(CancellationToken ct = default)
    {
        if (_time.UtcNow < _uploadAfter || Interlocked.Exchange(ref _uploading, 1) == 1) return;
        try
        {
            while (_session.User?.EmployeeId is { } employee && _queue.Peek(employee) is { } segment)
            {
                await UploadOneAsync(segment, ct).ConfigureAwait(false);
                _queue.Remove(segment.ClientId);
                _retry = FirstRetry;
            }
        }
        catch (ApiException ex)
        {
            _log?.Invoke($"Recording upload will be tried again: {ex.Kind}");
            _uploadAfter = _time.UtcNow + _retry;
            _retry = _retry * 2 < LongestRetry ? _retry * 2 : LongestRetry;
        }
        finally { Interlocked.Exchange(ref _uploading, 0); }
    }

    private async Task UploadOneAsync(RecordedSegment s, CancellationToken ct)
    {
        RecordingTicketDto ticket;
        try
        {
            ticket = await _api.CreateTicketAsync(new RecordingTicketRequestDto(s.ClientId, s.WorkSessionId, s.StartedAt, s.EndedAt,
                s.Video.Length + RecordingCrypto.Overhead), ct).ConfigureAwait(false);
        }
        catch (ApiException ex) when (ex.Kind is ApiErrorKind.Validation or ApiErrorKind.Forbidden or ApiErrorKind.NotFound or ApiErrorKind.Conflict)
        {
            _log?.Invoke($"The server refused a recorded segment; it is deleted: {ex.Message}");
            return;
        }
        if (ticket.AlreadyUploaded) return;
        await _api.UploadAsync(ticket, RecordingCrypto.Seal(s.Video, ticket.KeyBase64, ticket.ObjectKey), ct).ConfigureAwait(false);
        await _api.CompleteAsync(ticket.Id, ct).ConfigureAwait(false);
    }

    /// <summary>Exit: stops recording and waits until the last segment is saved on this computer.</summary>
    public Task StopAsync()
    {
        _session.Changed -= OnSessionChanged;
        StopLocally();
        return _storing;
    }
}
