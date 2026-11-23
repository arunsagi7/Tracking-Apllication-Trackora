using System.Diagnostics;

namespace Trackora.Infrastructure.ScreenShare;

/// <summary>A source of screen frames: top-down 32-bit BGRA pixels, stride = Width * 4.</summary>
public interface IScreenFrameSource : IDisposable
{
    int Width { get; }
    int Height { get; }

    /// <summary>Captures one frame. The pointer stays valid until the next call or Dispose; IntPtr.Zero on failure.</summary>
    IntPtr CaptureFrame();
}

/// <summary>
/// Captures and hands over frames at a fixed rate on its own thread. The rule that matters: a frame is captured
/// ONLY while <c>indicatorVisible()</c> is true. If the notice stays invisible longer than <see cref="HiddenGrace"/>
/// the loop stops and reports "indicator_hidden" (the share then ends).
/// </summary>
public sealed class CaptureLoop
{
    public static readonly TimeSpan HiddenGrace = TimeSpan.FromSeconds(2);

    private readonly IScreenFrameSource _source;
    private readonly Func<bool> _indicatorVisible;
    private readonly Action<IntPtr, int, int, long> _push;
    private readonly TimeSpan _interval;
    private readonly Thread _thread;
    private volatile bool _stop;
    private int _ended;

    public CaptureLoop(IScreenFrameSource source, Func<bool> indicatorVisible, Action<IntPtr, int, int, long> push, double fps)
    {
        _source = source; _indicatorVisible = indicatorVisible; _push = push;
        _interval = TimeSpan.FromSeconds(1 / Math.Clamp(fps, 1, 30));
        _thread = new Thread(Run) { IsBackground = true, Name = "Trackora screen capture" };
    }

    /// <summary>Raised once from the capture thread when the loop ends by itself ("indicator_hidden" or "capture_failed").</summary>
    public event Action<string>? Ended;

    public int FramesPushed { get; private set; }

    public void Start() => _thread.Start();

    /// <summary>Stops the loop and waits for it: when this returns no further frame is captured or pushed.</summary>
    public void Stop()
    {
        _stop = true;
        if (Thread.CurrentThread != _thread && _thread.IsAlive) _thread.Join(TimeSpan.FromSeconds(5));
    }

    private void Run()
    {
        var clock = Stopwatch.StartNew();
        TimeSpan? hiddenSince = null;
        var failures = 0;
        while (!_stop)
        {
            var started = clock.Elapsed;
            if (!_indicatorVisible())
            {
                hiddenSince ??= started;
                if (started - hiddenSince.Value > HiddenGrace) { End("indicator_hidden"); return; }
            }
            else
            {
                hiddenSince = null;
                var frame = _source.CaptureFrame();
                if (frame == IntPtr.Zero)
                {
                    if (++failures >= 25) { End("capture_failed"); return; }
                }
                else
                {
                    failures = 0;
                    // Checked again after capturing: a stop that arrived meanwhile wins, and nothing is pushed.
                    if (_stop || !_indicatorVisible()) continue;
                    _push(frame, _source.Width, _source.Height, (long)clock.Elapsed.TotalMicroseconds);
                    FramesPushed++;
                }
            }
            var wait = _interval - (clock.Elapsed - started);
            if (wait > TimeSpan.Zero) Thread.Sleep(wait);
        }
    }

    private void End(string reason)
    {
        _stop = true;
        if (Interlocked.Exchange(ref _ended, 1) == 0) Ended?.Invoke(reason);
    }
}
