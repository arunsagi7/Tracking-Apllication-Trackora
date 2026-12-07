using Trackora.Core.Models;

namespace Trackora.Core.Activity;

public sealed record FlushOutcome(int Sent, int Dropped, bool Failed, bool Skipped);

/// <summary>
/// Sends queued events in batches. Nothing is removed from the queue until the server confirmed the batch,
/// so a network failure or crash loses nothing; the server ignores re-sent ids, so retries are safe.
/// </summary>
public sealed class ActivityUploader
{
    public const int BatchSize = 200;
    private readonly IActivityQueue _queue;
    private readonly IActivityApi _api;
    private readonly ITimeSource _time;
    private readonly SemaphoreSlim _one = new(1, 1);
    private DateTimeOffset _nextAttempt = DateTimeOffset.MinValue;

    public ActivityUploader(IActivityQueue queue, IActivityApi api, ITimeSource time)
    {
        _queue = queue; _api = api; _time = time;
    }

    public int ConsecutiveFailures { get; private set; }
    public long UploadedTotal { get; private set; }
    public long DroppedTotal { get; private set; }
    public DateTimeOffset? LastSuccess { get; private set; }
    public string? LastError { get; private set; }
    public DateTimeOffset NextAttempt => _nextAttempt;

    public async Task<FlushOutcome> FlushAsync(Guid employeeId, bool force = false, CancellationToken ct = default)
    {
        if (!await _one.WaitAsync(0, ct).ConfigureAwait(false)) return new(0, 0, false, true);
        try
        {
            if (!force && _time.UtcNow < _nextAttempt) return new(0, 0, false, true);
            int sent = 0, dropped = 0;
            while (true)
            {
                var pending = _queue.Peek(employeeId, BatchSize);
                if (pending.Count == 0) break;
                var session = pending[0].WorkSessionId;
                var batch = pending.Where(e => e.WorkSessionId == session).ToList();   // one session per request
                var request = new UploadRequestDto(session,
                    batch.Where(e => e.Kind == ActivityKind.App)
                         .Select(e => new AppEventDto(e.EventId, e.AppName!, e.ProcessId ?? 0, e.StartedAt, e.EndedAt, e.Domain)).ToList(),
                    batch.Where(e => e.Kind == ActivityKind.State)
                         .Select(e => new StateEventDto(e.EventId, e.State!, e.StartedAt, e.EndedAt)).ToList());
                try
                {
                    var result = await _api.UploadAsync(request, ct).ConfigureAwait(false);
                    _queue.Remove(batch.Select(e => e.EventId));   // accepted, duplicate or permanently rejected
                    sent += result.Accepted;
                    UploadedTotal += result.Accepted;
                    DroppedTotal += result.Rejected;
                    dropped += result.Rejected;
                    ConsecutiveFailures = 0; LastError = null; LastSuccess = _time.UtcNow;
                }
                catch (ApiException ex) when (IsTemporary(ex.Kind))
                {
                    ConsecutiveFailures++;
                    LastError = ex.Message;
                    var delay = TimeSpan.FromSeconds(Math.Min(300, 5 * Math.Pow(2, Math.Min(ConsecutiveFailures, 6))));
                    _nextAttempt = _time.UtcNow + delay;
                    return new(sent, dropped, true, false);        // events stay queued
                }
                catch (ApiException ex)
                {
                    // The server will never accept this batch (session gone, not allowed): drop it, keep going.
                    _queue.Remove(batch.Select(e => e.EventId));
                    DroppedTotal += batch.Count; dropped += batch.Count;
                    LastError = ex.Message;
                }
            }
            return new(sent, dropped, false, false);
        }
        finally { _one.Release(); }
    }

    private static bool IsTemporary(ApiErrorKind k) => k is ApiErrorKind.Network or ApiErrorKind.Unavailable
        or ApiErrorKind.Server or ApiErrorKind.RateLimited or ApiErrorKind.Unauthorized or ApiErrorKind.SessionExpired;
}
