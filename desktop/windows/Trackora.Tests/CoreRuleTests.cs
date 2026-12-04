using Trackora.Core.Models;
using Trackora.Core.Rules;
using Trackora.Core.Session;
using Trackora.Infrastructure.Configuration;
using Trackora.Infrastructure.Logging;

namespace Trackora.Tests;

public class CoreRuleTests
{
    private static MyStatus Status(WorkState state, bool ci, bool co, bool bs, bool be, long work = 0, long brk = 0,
        long sessionWork = 0) =>
        new(state, DateTimeOffset.UnixEpoch, "UTC", null, null, null, null, work, brk,
            state is WorkState.Working or WorkState.OnBreak
                ? new ActiveSession(Guid.NewGuid(), DateTimeOffset.UnixEpoch, sessionWork, 0) : null,
            null, new AllowedActions(ci, co, bs, be));

    [Fact]
    public void ActionGuard_FollowsServerAllowedActions()
    {
        var s = Status(WorkState.Working, ci: false, co: true, bs: true, be: false);
        Assert.False(ActionGuard.CanExecute(s, AttendanceAction.ClockIn));
        Assert.True(ActionGuard.CanExecute(s, AttendanceAction.ClockOut));
        Assert.True(ActionGuard.CanExecute(s, AttendanceAction.BreakStart));
        Assert.False(ActionGuard.CanExecute(s, AttendanceAction.BreakEnd));
    }

    [Fact]
    public void ActionGuard_NoStatus_AllowsNothing()
    {
        foreach (var a in Enum.GetValues<AttendanceAction>()) Assert.False(ActionGuard.CanExecute(null, a));
    }

    [Theory]
    [InlineData(WorkState.Working, true)]
    [InlineData(WorkState.OnBreak, true)]
    [InlineData(WorkState.NotClockedIn, false)]
    [InlineData(WorkState.ClockedOut, false)]
    public void Tracking_IsActiveOnlyWithOpenSession(WorkState state, bool expected) =>
        Assert.Equal(expected, ActionGuard.IsTrackingActive(Status(state, true, false, false, false)));

    [Fact]
    public void Tracking_NullStatus_IsInactive() => Assert.False(ActionGuard.IsTrackingActive(null));

    [Theory]
    [InlineData(WorkState.NotClockedIn, false)]
    [InlineData(WorkState.Working, true)]
    [InlineData(WorkState.OnBreak, true)]
    [InlineData(WorkState.ClockedOut, true)]
    public void AttendanceEntry_UnlocksMinimizeAndCloseOnlyAfterClockIn(WorkState state, bool expected) =>
        Assert.Equal(expected, ActionGuard.HasEnteredAttendance(Status(state, true, false, false, false)));

    [Fact]
    public void AttendanceEntry_NullStatus_RemainsLocked() => Assert.False(ActionGuard.HasEnteredAttendance(null));

    [Fact]
    public void LiveDurations_Working_AddsElapsedToWorkAndSession()
    {
        var s = Status(WorkState.Working, false, true, true, false, work: 100, brk: 20, sessionWork: 60);
        var (work, brk, session) = LiveDurations.Compute(s, TimeSpan.FromSeconds(5.9));
        Assert.Equal(TimeSpan.FromSeconds(105), work);
        Assert.Equal(TimeSpan.FromSeconds(20), brk);
        Assert.Equal(TimeSpan.FromSeconds(65), session);
    }

    [Fact]
    public void LiveDurations_OnBreak_AddsElapsedToBreakOnly()
    {
        var s = Status(WorkState.OnBreak, false, false, false, true, work: 100, brk: 20, sessionWork: 60);
        var (work, brk, session) = LiveDurations.Compute(s, TimeSpan.FromSeconds(10));
        Assert.Equal(TimeSpan.FromSeconds(100), work);
        Assert.Equal(TimeSpan.FromSeconds(30), brk);
        Assert.Equal(TimeSpan.FromSeconds(60), session);
    }

    [Fact]
    public void LiveDurations_NotWorking_DoesNotTick()
    {
        var s = Status(WorkState.ClockedOut, true, false, false, false, work: 500, brk: 50);
        var (work, brk, _) = LiveDurations.Compute(s, TimeSpan.FromMinutes(5));
        Assert.Equal(TimeSpan.FromSeconds(500), work);
        Assert.Equal(TimeSpan.FromSeconds(50), brk);
    }

    [Fact]
    public void LiveDurations_NegativeElapsed_IsClamped()
    {
        var s = Status(WorkState.Working, false, true, true, false, work: 10);
        Assert.Equal(TimeSpan.FromSeconds(10), LiveDurations.Compute(s, TimeSpan.FromSeconds(-30)).Work);
    }

    [Theory]
    [InlineData(0, "00:00:00")]
    [InlineData(3661, "01:01:01")]
    [InlineData(90000, "25:00:00")]
    public void Format_UsesHoursMinutesSeconds(int seconds, string expected) =>
        Assert.Equal(expected, LiveDurations.Format(TimeSpan.FromSeconds(seconds)));

    [Fact]
    public void StatusText_Labels()
    {
        Assert.Equal("Half day", StatusText.AttendanceLabel("HALF_DAY"));
        Assert.Equal("Not recorded yet", StatusText.AttendanceLabel(null));
        Assert.Equal("On break", StatusText.StateLabel(WorkState.OnBreak));
    }

    [Fact]
    public void LoginValidator_AcceptsValidInput() =>
        Assert.Empty(LoginInputValidator.Validate("my-company", "a@b.co", "secret"));

    [Theory]
    [InlineData("", "a@b.co", "x", "slug")]
    [InlineData("My Company", "a@b.co", "x", "slug")]
    [InlineData("acme", "", "x", "email")]
    [InlineData("acme", "not-an-email", "x", "email")]
    [InlineData("acme", "a@b.co", "", "password")]
    public void LoginValidator_RejectsBadInput(string slug, string email, string pw, string field) =>
        Assert.True(LoginInputValidator.Validate(slug, email, pw).ContainsKey(field));

    private static CurrentUser User(bool active, Guid? employee) =>
        new(Guid.NewGuid(), Guid.NewGuid(), "a@b.co", "EMPLOYEE", active,
            new OrganizationSummary(Guid.NewGuid(), "Acme", "acme"), employee, null);

    [Fact]
    public void LoginPolicy_RequiresActiveAccountWithEmployeeProfile()
    {
        Assert.Null(LoginPolicy.Validate(User(true, Guid.NewGuid())));
        Assert.NotNull(LoginPolicy.Validate(User(true, null)));
        Assert.NotNull(LoginPolicy.Validate(User(false, Guid.NewGuid())));
    }

    [Fact]
    public void SessionState_TracksStatusAndClears()
    {
        long now = 0;
        var state = new SessionState(() => now);
        Assert.False(state.IsAuthenticated);
        state.SignedIn(User(true, Guid.NewGuid()));
        state.SetStatus(Status(WorkState.Working, false, true, true, false));
        now = System.Diagnostics.Stopwatch.Frequency * 3;
        Assert.Equal(3, state.SinceStatus.TotalSeconds, 3);
        state.Clear();
        Assert.False(state.IsAuthenticated);
        Assert.Null(state.Status);
    }

    [Fact]
    public void ApiOptions_AppendsApiPrefixAndAllowsLocalhostHttp()
    {
        var o = ApiOptions.Create("http://localhost:8000");
        Assert.Equal("http://localhost:8000/api/v1/", o.BaseUri.ToString());
        Assert.Equal("https://api.acme.com/api/v1/", ApiOptions.Create("https://api.acme.com/").BaseUri.ToString());
        Assert.Equal("https://api.acme.com/api/v1/", ApiOptions.Create("https://api.acme.com/api/v1").BaseUri.ToString());
    }

    [Theory]
    [InlineData("http://api.acme.com")]
    [InlineData("ftp://api.acme.com")]
    [InlineData("not a url")]
    public void ApiOptions_RejectsInsecureOrInvalidUrls(string url) =>
        Assert.Throws<InvalidOperationException>(() => ApiOptions.Create(url));

    [Fact]
    public void ApiOptions_DefaultsToLocalDevelopmentBackend()
    {
        var o = ApiOptions.FromEnvironment(_ => null);
        Assert.Equal("http://localhost:8000/api/v1/", o.BaseUri.ToString());
        Assert.Null(o.MonitoringPolicyUri);
    }

    [Fact]
    public void ApiOptions_PolicyUrlMustBeHttps() =>
        Assert.Throws<InvalidOperationException>(() => ApiOptions.Create("https://a.com", "http://evil.example/policy"));

    [Fact]
    public void ApiOptions_WebApp_DefaultsToLocalDevServerWhenApiIsLocal()
    {
        var o = ApiOptions.FromEnvironment(_ => null);
        Assert.Equal("http://localhost:5173/", o.WebAppUri!.ToString());
    }

    [Fact]
    public void ApiOptions_WebApp_NotAssumedWhenApiIsRemote()
    {
        var o = ApiOptions.Create("https://api.acme.com");
        Assert.Null(o.WebAppUri);
    }

    [Fact]
    public void ApiOptions_WebApp_UsesExplicitUrl()
    {
        var o = ApiOptions.Create("https://api.acme.com", null, "https://app.acme.com");
        Assert.Equal("https://app.acme.com/", o.WebAppUri!.ToString());
    }

    [Fact]
    public void ApiOptions_WebApp_RejectsRemoteHttp() =>
        Assert.Throws<InvalidOperationException>(() => ApiOptions.Create("https://a.com", null, "http://app.example"));

    [Theory]
    [InlineData("Authorization: Bearer abc.def.ghi")]
    [InlineData("token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl here")]
    [InlineData("{\"password\":\"Hunter2!\"}")]
    [InlineData("refresh_token=SECRETVALUE123")]
    public void LogRedactor_MasksSecrets(string line)
    {
        var redacted = LogRedactor.Redact(line);
        Assert.DoesNotContain("abc.def.ghi", redacted);
        Assert.DoesNotContain("c2lnbmF0dXJl", redacted);
        Assert.DoesNotContain("Hunter2", redacted);
        Assert.DoesNotContain("SECRETVALUE123", redacted);
    }
}
