using Trackora.Core.Models;

namespace Trackora.Core.Rules;

/// <summary>Decides what the UI may offer. The server's <c>allowed_actions</c> is the only authority.</summary>
public static class ActionGuard
{
    public static bool CanExecute(MyStatus? status, AttendanceAction action) => status is not null && action switch
    {
        AttendanceAction.ClockIn => status.AllowedActions.ClockIn,
        AttendanceAction.ClockOut => status.AllowedActions.ClockOut,
        AttendanceAction.BreakStart => status.AllowedActions.BreakStart,
        AttendanceAction.BreakEnd => status.AllowedActions.BreakEnd,
        _ => false,
    };

    /// <summary>Tracking is "active" only while the server reports an open work session.</summary>
    public static bool IsTrackingActive(MyStatus? status) =>
        status is { State: WorkState.Working or WorkState.OnBreak };

    /// <summary>
    /// Window minimize/close is enabled once the employee has entered attendance for today
    /// (clocked in, on break, or completed a session today).
    /// </summary>
    public static bool HasEnteredAttendance(MyStatus? status) =>
        status is { State: WorkState.Working or WorkState.OnBreak or WorkState.ClockedOut }
        || status?.FirstClockIn is not null;
}

/// <summary>
/// Organization-wide automatic clock-in eligibility. A pure decision so it can be tested without any UI.
/// Every condition must hold, and all state is the SERVER's (never a local guess):
///  * the server reports <c>AutoClockIn</c> (the org enabled it),
///  * there is a valid authenticated session,
///  * the monitoring policy is server-confirmed accepted,
///  * the server state is either <see cref="WorkState.NotClockedIn"/> (not yet clocked in today) OR
///    <see cref="WorkState.ClockedOut"/> together with <c>AutoClockedOut</c> — the previous session was
///    closed by the server because this machine went offline, so clocking in again resumes the day and
///    excludes the offline gap. A MANUAL clock-out yields ClockedOut with AutoClockedOut == false, which
///    keeps the employee clocked out for the rest of the organization's day across restarts and restores,
///    and
///  * the server still allows a clock-in.
/// </summary>
public static class AutoClockInPolicy
{
    public static bool ShouldAutoClockIn(MyStatus? status, bool authenticated, bool policyAccepted) =>
        status is not null
        && status.AutoClockIn
        && authenticated
        && policyAccepted
        && (status.State == WorkState.NotClockedIn
            || (status.State == WorkState.ClockedOut && status.AutoClockedOut))
        && status.AllowedActions.ClockIn;
}

public static class LoginPolicy
{
    public const string NoEmployeeProfileMessage =
        "This account has no employee profile, so it cannot use the desktop app. Ask your administrator to create one.";

    /// <summary>The desktop app is for employees: the account must be active and linked to an employee.</summary>
    public static string? Validate(CurrentUser user)
    {
        if (!user.IsActive) return "This account is disabled.";
        if (user.EmployeeId is null) return NoEmployeeProfileMessage;
        return null;
    }
}

public static class LoginInputValidator
{
    public static IReadOnlyDictionary<string, string> Validate(string? slug, string? email, string? password)
    {
        var errors = new Dictionary<string, string>();
        if (string.IsNullOrWhiteSpace(slug)) errors["slug"] = "Organization slug is required.";
        else if (!System.Text.RegularExpressions.Regex.IsMatch(slug.Trim(), "^[a-z0-9]+(?:-[a-z0-9]+)*$"))
            errors["slug"] = "Use lowercase letters, numbers and hyphens (for example my-company).";

        if (string.IsNullOrWhiteSpace(email)) errors["email"] = "Email is required.";
        else if (!System.Text.RegularExpressions.Regex.IsMatch(email.Trim(), @"^[^@\s]+@[^@\s]+\.[^@\s]+$"))
            errors["email"] = "Enter a valid email address.";

        if (string.IsNullOrEmpty(password)) errors["password"] = "Password is required.";
        else if (password.Length > 128) errors["password"] = "Password is too long.";
        return errors;
    }
}

/// <summary>
/// Display-only ticking between server refreshes. The numbers always restart from the server's
/// values on every refresh; the local clock is never used as official attendance time.
/// </summary>
public static class LiveDurations
{
    public static (TimeSpan Work, TimeSpan Break, TimeSpan Session) Compute(MyStatus? s, TimeSpan sinceStatus)
    {
        if (s is null) return (TimeSpan.Zero, TimeSpan.Zero, TimeSpan.Zero);
        if (sinceStatus < TimeSpan.Zero) sinceStatus = TimeSpan.Zero;
        long work = s.TodayWorkSeconds, brk = s.TodayBreakSeconds, session = s.ActiveSession?.WorkSeconds ?? 0;
        double extra = sinceStatus.TotalSeconds;
        if (s.State == WorkState.Working) { work += (long)extra; session += (long)extra; }
        else if (s.State == WorkState.OnBreak) { brk += (long)extra; }
        return (TimeSpan.FromSeconds(work), TimeSpan.FromSeconds(brk), TimeSpan.FromSeconds(session));
    }

    public static string Format(TimeSpan t)
    {
        if (t < TimeSpan.Zero) t = TimeSpan.Zero;
        return $"{(int)t.TotalHours:00}:{t.Minutes:00}:{t.Seconds:00}";
    }
}

public static class StatusText
{
    public static string StateLabel(WorkState s) => s switch
    {
        WorkState.NotClockedIn => "Not clocked in",
        WorkState.Working => "Working",
        WorkState.OnBreak => "On break",
        WorkState.ClockedOut => "Clocked out",
        _ => "Unknown",
    };

    /// <summary>Backend values like HALF_DAY become "Half day".</summary>
    public static string AttendanceLabel(string? status)
    {
        if (string.IsNullOrWhiteSpace(status)) return "Not recorded yet";
        var text = status.Replace('_', ' ').ToLowerInvariant();
        return char.ToUpperInvariant(text[0]) + text[1..];
    }
}
