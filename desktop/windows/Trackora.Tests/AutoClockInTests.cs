using System;
using System.Text.Json;
using Trackora.Core.Models;
using Trackora.Core.Rules;
using Trackora.Infrastructure.Http;

namespace Trackora.Tests;

/// <summary>
/// Organization-wide automatic clock-in, desktop side. The eligibility decision lives in the pure
/// <see cref="AutoClockInPolicy"/> (no UI), so every rule the feature promises is asserted here. The
/// view-model only wires this predicate to the attendance call, an in-flight guard and a
/// confirm-before-announce step; those orchestration details are exercised by the Windows run.
/// </summary>
public sealed class AutoClockInTests
{
    private static MyStatus Status(WorkState state, bool auto, bool clockInAllowed = true,
                                   bool autoClockedOut = false) =>
        new(state, DateTimeOffset.UnixEpoch, "Asia/Kolkata", null, null, null, null, 0, 0, null, null,
            new AllowedActions(ClockIn: clockInAllowed, ClockOut: false, BreakStart: false, BreakEnd: false),
            AutoClockIn: auto, AutoClockedOut: autoClockedOut);

    // ---- the eligible case ----------------------------------------------------------------

    [Fact]
    public void Eligible_employee_auto_clocks_in()
    {
        var status = Status(WorkState.NotClockedIn, auto: true);
        Assert.True(AutoClockInPolicy.ShouldAutoClockIn(status, authenticated: true, policyAccepted: true));
    }

    // ---- states that must NEVER trigger ---------------------------------------------------

    [Theory]
    [InlineData(WorkState.Working)]
    [InlineData(WorkState.OnBreak)]
    [InlineData(WorkState.ClockedOut)]
    public void Working_onbreak_clockedout_never_trigger(WorkState state)
    {
        // Note: the server leaves allowed_actions.clock_in == true after a clock-out, so ClockedOut is the
        // important case - only the state gate stops a re-clock-in.
        var status = Status(state, auto: true, clockInAllowed: true);
        Assert.False(AutoClockInPolicy.ShouldAutoClockIn(status, authenticated: true, policyAccepted: true));
    }

    [Fact]
    public void Manual_clock_out_stays_in_effect_same_day()
    {
        // After a manual clock-out the server reports CLOCKED_OUT (not NOT_CLOCKED_IN). Reopening the app
        // or restoring the session re-reads this server state, so auto clock-in stays suppressed - there is
        // no local flag to bypass by restarting.
        var afterClockOut = Status(WorkState.ClockedOut, auto: true, clockInAllowed: true);
        Assert.False(AutoClockInPolicy.ShouldAutoClockIn(afterClockOut, authenticated: true, policyAccepted: true));
    }

    // ---- resume after an offline auto clock-out (same day) --------------------------------

    [Fact]
    public void Offline_auto_clock_out_resumes_same_day()
    {
        // The machine went offline, the server auto-closed the session (AutoClockedOut == true), and now the
        // machine is back: the desktop clocks in again, resuming the day and excluding the offline gap.
        var resumed = Status(WorkState.ClockedOut, auto: true, clockInAllowed: true, autoClockedOut: true);
        Assert.True(AutoClockInPolicy.ShouldAutoClockIn(resumed, authenticated: true, policyAccepted: true));
    }

    [Fact]
    public void Resume_needs_the_offline_flag_not_just_clocked_out()
    {
        // ClockedOut alone (a manual clock-out) must NOT resume; only an offline auto clock-out does.
        var manual = Status(WorkState.ClockedOut, auto: true, clockInAllowed: true, autoClockedOut: false);
        Assert.False(AutoClockInPolicy.ShouldAutoClockIn(manual, authenticated: true, policyAccepted: true));
    }

    [Fact]
    public void Offline_resume_still_requires_org_setting()
    {
        // Even with the offline flag, the org must still have automatic mode on.
        var resumed = Status(WorkState.ClockedOut, auto: false, clockInAllowed: true, autoClockedOut: true);
        Assert.False(AutoClockInPolicy.ShouldAutoClockIn(resumed, authenticated: true, policyAccepted: true));
    }

    [Fact]
    public void Fresh_day_is_eligible_again()
    {
        // The next organization day the server reports NOT_CLOCKED_IN again, so the employee is eligible.
        var nextDay = Status(WorkState.NotClockedIn, auto: true);
        Assert.True(AutoClockInPolicy.ShouldAutoClockIn(nextDay, authenticated: true, policyAccepted: true));
    }

    // ---- every other precondition ---------------------------------------------------------

    [Fact]
    public void Org_setting_off_never_triggers()
    {
        var status = Status(WorkState.NotClockedIn, auto: false);
        Assert.False(AutoClockInPolicy.ShouldAutoClockIn(status, authenticated: true, policyAccepted: true));
    }

    [Fact]
    public void Unauthenticated_never_triggers()
    {
        var status = Status(WorkState.NotClockedIn, auto: true);
        Assert.False(AutoClockInPolicy.ShouldAutoClockIn(status, authenticated: false, policyAccepted: true));
    }

    [Fact]
    public void Policy_not_accepted_never_triggers()
    {
        var status = Status(WorkState.NotClockedIn, auto: true);
        Assert.False(AutoClockInPolicy.ShouldAutoClockIn(status, authenticated: true, policyAccepted: false));
    }

    [Fact]
    public void Server_disallowing_clock_in_never_triggers()
    {
        var status = Status(WorkState.NotClockedIn, auto: true, clockInAllowed: false);
        Assert.False(AutoClockInPolicy.ShouldAutoClockIn(status, authenticated: true, policyAccepted: true));
    }

    [Fact]
    public void Null_status_never_triggers()
    {
        Assert.False(AutoClockInPolicy.ShouldAutoClockIn(null, authenticated: true, policyAccepted: true));
    }

    // ---- JSON contract with the backend ---------------------------------------------------

    [Fact]
    public void AutoClockIn_maps_from_snake_case_auto_clock_in()
    {
        var status = JsonSerializer.Deserialize<MyStatus>(TestKit.StatusJson(auto: true), JsonDefaults.Options)!;
        Assert.True(status.AutoClockIn);
    }

    [Fact]
    public void AutoClockIn_defaults_false_when_the_field_is_absent()
    {
        // Back-compat: an older server that does not send the field must not accidentally enable auto clock-in.
        // Derive a payload with no auto_clock_in field by stripping it from the standard status JSON.
        var legacy = TestKit.StatusJson().Replace("\"auto_clock_in\":false,", "");
        Assert.DoesNotContain("auto_clock_in", legacy);
        var status = JsonSerializer.Deserialize<MyStatus>(legacy, JsonDefaults.Options)!;
        Assert.False(status.AutoClockIn);
    }
}
