namespace Trackora.Core.Display;

/// <summary>
/// The "Break end in" clock. The employee picks how long the break will be (15 min, 30 min or 1 hour); the app
/// counts down from that and, once the planned time has passed, counts up as "Break over by". It never ends the
/// break by itself: only the employee does (Finish / the centre button).
/// </summary>
public static class BreakCountdown
{
    public static readonly int[] PlanMinutes = { 15, 30, 60 };
    public const int DefaultPlanMinutes = 30;

    public static int Normalize(int minutes) => PlanMinutes.Contains(minutes) ? minutes : DefaultPlanMinutes;

    /// <summary>(heading, time on the clock, true once the planned break time has passed).</summary>
    public static (string Heading, TimeSpan Clock, bool Overdue) Compute(int planMinutes, TimeSpan currentBreak)
    {
        if (currentBreak < TimeSpan.Zero) currentBreak = TimeSpan.Zero;
        var left = TimeSpan.FromMinutes(Normalize(planMinutes)) - currentBreak;
        return left >= TimeSpan.Zero
            ? ("Break end in", left, false)
            : ("Break over by", left.Negate(), true);
    }
}
