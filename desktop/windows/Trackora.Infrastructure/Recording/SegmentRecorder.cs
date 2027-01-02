using Microsoft.Extensions.Logging;
using Trackora.Core.Recording;
using Trackora.Infrastructure.ScreenShare;

namespace Trackora.Infrastructure.Recording;

/// <summary>Turns screen frames into one video file in memory.</summary>
public interface IVideoSink : IDisposable
{
    /// <summary>Top-down BGRA pixels.</summary>
    void Write(IntPtr frame, TimeSpan at);
    byte[] Finish();
}

/// <summary>
/// Records the screen in segments with the same capture loop as the live view: a frame is captured only while the badge
/// is visible. The video stays in memory until it is encrypted; no readable file is ever written.
/// </summary>
public sealed class SegmentRecorder : ISegmentRecorder
{
    /// <summary>A longer pause between two frames means the computer slept: the segment ends at the last frame before it.</summary>
    public static readonly TimeSpan LongestGap = TimeSpan.FromSeconds(10);

    private readonly Func<int, IScreenFrameSource> _source;
    private readonly Func<int, int, RecordingStatusDto, IVideoSink> _sink;
    private readonly ILogger? _log;

    public SegmentRecorder(Func<int, IScreenFrameSource> source, Func<int, int, RecordingStatusDto, IVideoSink> sink, ILogger? log = null)
    {
        _source = source; _sink = sink; _log = log;
    }

    public ISegmentRecording? Start(RecordingStatusDto options, Func<bool> indicatorVisible)
    {
        try { return new Segment(_source(options.MaxWidth), options, _sink, indicatorVisible, _log); }
        catch (Exception ex)
        {
            _log?.LogWarning("The screen cannot be recorded: {Reason}", ex.Message);
            return null;
        }
    }

    private sealed class Segment : ISegmentRecording
    {
        private readonly IScreenFrameSource _source;
        private readonly CaptureLoop _loop;
        private readonly Func<int, int, RecordingStatusDto, IVideoSink> _createSink;
        private readonly RecordingStatusDto _options;
        private readonly ILogger? _log;
        private IVideoSink? _sink;
        private long _first = -1, _capturedTicks;
        private volatile bool _stopped;
        private volatile string? _ended;

        public Segment(IScreenFrameSource source, RecordingStatusDto options, Func<int, int, RecordingStatusDto, IVideoSink> sink,
            Func<bool> visible, ILogger? log)
        {
            _source = source; _options = options; _createSink = sink; _log = log;
            _loop = new CaptureLoop(source, () => !_stopped && visible(), Push, options.Fps);
            _loop.Ended += reason => _ended ??= reason;
            _loop.Start();
        }

        public TimeSpan Captured => TimeSpan.FromTicks(Interlocked.Read(ref _capturedTicks));
        public string? EndedReason => _ended;
        public void StopCapture() => _stopped = true;

        private void Push(IntPtr frame, int width, int height, long microseconds)
        {
            if (_stopped || _ended is not null) return;
            try
            {
                if (_first < 0) _first = microseconds;
                var at = TimeSpan.FromMicroseconds(microseconds - _first);
                var elapsed = TimeSpan.FromMicroseconds(microseconds);   // from the start of the segment, like StartedAt
                if (_sink is not null && elapsed - Captured > LongestGap) { _ended = "gap"; return; }
                _sink ??= _createSink(width, height, _options);
                _sink.Write(frame, at);
                Interlocked.Exchange(ref _capturedTicks, elapsed.Ticks);
            }
            catch (Exception ex)
            {
                _log?.LogWarning("The screen video could not be encoded: {Reason}", ex.Message);
                _ended = "encoder_failed: " + ex.Message;
            }
        }

        public Task<byte[]?> FinishAsync() => Task.Run(() =>
        {
            _stopped = true;
            _loop.Stop();   // when this returns, no further frame is captured
            try { return _ended?.StartsWith("encoder_failed", StringComparison.Ordinal) == true ? null : _sink?.Finish(); }
            finally { _sink?.Dispose(); _source.Dispose(); }
        });
    }
}
