namespace Trackora.Core.Activity;

/// <summary>
/// Works out how long it has been since the employee's last MEANINGFUL input, where a bare mouse move does
/// NOT count as activity but a mouse click, a scroll, or any key press does.
///
/// It is fed the times of mouse moves and mouse clicks/scrolls by the platform's mouse hook, and is polled
/// with the system's "time of the last input of any kind" (from GetLastInputInfo on Windows). A key press is
/// inferred as "an input that is newer than every mouse event we were told about" — so keyboard activity
/// still counts as active WITHOUT the app ever hooking the keyboard or reading a keystroke. All times are
/// millisecond tick counts; comparisons handle the ~49-day wraparound.
/// </summary>
public sealed class MeaningfulInputClock
{
    private const int ToleranceMs = 100;   // a move vs. GetLastInputInfo can differ by a few ms; ignore that gap
    private readonly object _gate = new();
    private uint _lastMove, _lastClick, _keyboard;
    private bool _seeded;

    /// <summary>The pointer moved. Recorded, but it is NOT treated as meaningful activity on its own.</summary>
    public void OnMouseMove(uint tick)
    {
        lock (_gate)
            if (IsAfter(tick, _lastMove)) _lastMove = tick;
    }

    /// <summary>A mouse button or the wheel was used. This IS meaningful activity.</summary>
    public void OnMeaningfulMouse(uint tick)
    {
        lock (_gate)
            if (IsAfter(tick, _lastClick)) _lastClick = tick;
    }

    /// <summary>
    /// Time since the last meaningful input, given the system's last-any-input time and the current tick.
    /// A mouse move alone does not reset it; a click, scroll or key press does.
    /// </summary>
    public TimeSpan IdleSince(uint lastAnyInput, uint now)
    {
        lock (_gate)
        {
            // Seed everything on the first sample so idle starts from "now", regardless of system uptime.
            if (!_seeded)
            {
                _lastMove = _lastClick = _keyboard = lastAnyInput;
                _seeded = true;
            }

            // An input clearly newer than every mouse event we saw must have been a key press (we hook only
            // the mouse). The small tolerance absorbs the lag between a move and GetLastInputInfo so a bare
            // move is never mistaken for a keystroke.
            var lastMouse = IsAfter(_lastClick, _lastMove) ? _lastClick : _lastMove;
            if (unchecked((int)(lastAnyInput - lastMouse)) > ToleranceMs && IsAfter(lastAnyInput, _keyboard))
                _keyboard = lastAnyInput;

            var meaningful = IsAfter(_lastClick, _keyboard) ? _lastClick : _keyboard;
            var elapsedMs = unchecked(now - meaningful);   // uint subtraction wraps correctly at ~49 days
            return TimeSpan.FromMilliseconds(elapsedMs);
        }
    }

    /// <summary>True when tick <paramref name="a"/> is later than tick <paramref name="b"/>, wraparound-safe.</summary>
    private static bool IsAfter(uint a, uint b) => unchecked((int)(a - b)) > 0;
}
