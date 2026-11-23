using Trackora.Core.Activity;
using Trackora.Core.Models;
using Trackora.Core.Session;

namespace Trackora.Tests;

internal sealed class FakeClock : ITimeSource
{
    public DateTimeOffset UtcNow { get; set; } = new(2026, 11, 4, 9, 0, 0, TimeSpan.Zero);
    public void Advance(int seconds) => UtcNow = UtcNow.AddSeconds(seconds);
}
internal sealed class FakeForeground : IForegroundAppProvider
{
    public ForegroundApp? Current { get; set; }
    public ForegroundApp? GetForegroundApp() => Current;
}
internal sealed class FakeIdle : IIdleTimeProvider
{
    public TimeSpan Idle { get; set; }
    public TimeSpan GetIdleTime() => Idle;
}
internal sealed class FakeActivityApi : IActivityApi
{
    public Exception? Fail { get; set; }
    public TrackingStatusDto? Status { get; set; }
    public List<UploadRequestDto> Uploads { get; } = new();
    public int StatusCalls { get; private set; }
    public Task<PolicyInfo> GetPolicyAsync(CancellationToken ct = default) => throw new NotSupportedException();
    public Task<PolicyInfo> AcceptPolicyAsync(string version, CancellationToken ct = default) => throw new NotSupportedException();
    public Task<TrackingStatusDto> GetTrackingStatusAsync(CancellationToken ct = default)
    {
        StatusCalls++;
        if (Fail is not null) throw Fail;
        return Task.FromResult(Status!);
    }
    public Task<UploadResultDto> UploadAsync(UploadRequestDto request, CancellationToken ct = default)
    {
        if (Fail is not null) throw Fail;
        Uploads.Add(request);
        return Task.FromResult(new UploadResultDto(request.AppEvents.Count + request.StateEvents.Count, 0, 0, new()));
    }
}

public class TrackerTests
{
    private readonly FakeClock _clock = new();
    private readonly FakeForeground _fg = new();
    private readonly FakeIdle _idle = new();
    private readonly InMemoryActivityQueue _queue = new();
    private readonly Guid _emp = Guid.NewGuid(), _ws = Guid.NewGuid();

    private ActivityTracker Make(ActivityTrackerOptions? o = null) => new(_fg, _idle, _clock, _queue, o);
    private List<ActivityEvent> All() => _queue.Peek(_emp, 1000).ToList();
    private static ForegroundApp App(string n, long p) => new(p, n);

    [Fact]
    public void NothingIsRecordedBeforeStart()
    {
        var t = Make(); _fg.Current = App("code", 1);
        t.Tick(); _clock.Advance(30); t.Tick();
        Assert.Equal(0, _queue.Count);
    }

    [Fact]
    public void ForegroundChange_ClosesPreviousAppAndOpensNext()
    {
        var t = Make(); t.Start(_emp, _ws);
        _fg.Current = App("code", 10); t.Tick();
        _clock.Advance(40); _fg.Current = App("chrome", 20); t.Tick();
        Assert.Equal("chrome", t.CurrentApp);
        var apps = All().Where(e => e.Kind == ActivityKind.App).ToList();
        Assert.Single(apps);
        Assert.Equal("code", apps[0].AppName); Assert.Equal(10, apps[0].ProcessId); Assert.Equal(40, apps[0].DurationSeconds);
    }

    [Fact]
    public void UsageDuration_IsEndMinusStart_OnStop()
    {
        var t = Make(); t.Start(_emp, _ws); _fg.Current = App("excel", 5); t.Tick();
        _clock.Advance(90); t.Tick(); t.Stop();
        var e = All().Single(x => x.Kind == ActivityKind.App);
        Assert.Equal(90, e.DurationSeconds); Assert.Equal(e.StartedAt.AddSeconds(90), e.EndedAt);
    }

    [Fact]
    public void SameAppNewProcess_CountsAsChange()
    {
        var t = Make(); t.Start(_emp, _ws);
        _fg.Current = App("chrome", 1); t.Tick(); _clock.Advance(10);
        _fg.Current = App("chrome", 2); t.Tick();
        Assert.Single(All(), e => e.Kind == ActivityKind.App);
    }

    [Fact]
    public void NoForegroundWindow_RecordsNoUsage()
    {
        var t = Make(); t.Start(_emp, _ws);
        _fg.Current = null; t.Tick(); _clock.Advance(60); t.Tick(); t.Stop();
        Assert.DoesNotContain(All(), e => e.Kind == ActivityKind.App);
        Assert.Null(t.CurrentApp);
    }

    [Fact]
    public void LongUsage_IsSavedInFiveMinutePieces()
    {
        var t = Make(); t.Start(_emp, _ws); _fg.Current = App("code", 1);
        for (var i = 0; i < 13; i++) { t.Tick(); _clock.Advance(60); }
        t.Tick();
        var apps = All().Where(e => e.Kind == ActivityKind.App).ToList();
        Assert.Equal(2, apps.Count);
        Assert.All(apps, a => Assert.Equal(300, a.DurationSeconds));
    }

    [Fact]
    public void Idle_StartsAtLastInput_NotAtDetection()
    {
        var t = Make(new ActivityTrackerOptions { IdleThreshold = TimeSpan.FromMinutes(5) });
        t.Start(_emp, _ws); _fg.Current = App("code", 1);
        var start = _clock.UtcNow;
        t.Tick();                                              // t+0   active, input just happened
        _clock.Advance(100); _idle.Idle = TimeSpan.Zero; t.Tick();  // t+100 user still typing
        _clock.Advance(100); _idle.Idle = TimeSpan.FromSeconds(100); t.Tick(); // t+200 quiet for 100 s
        Assert.False(t.IsIdle);                                // below the 5-minute threshold
        _clock.Advance(250); _idle.Idle = TimeSpan.FromSeconds(350); t.Tick(); // t+450 quiet for 350 s
        Assert.True(t.IsIdle);
        var active = All().Single(e => e.State == "ACTIVE");
        Assert.Equal("ACTIVE", active.State);
        Assert.Equal(start, active.StartedAt);
        Assert.Equal(start.AddSeconds(100), active.EndedAt);   // idle began at the last input, t+100
        var app = All().Single(e => e.Kind == ActivityKind.App);
        Assert.Equal(active.EndedAt, app.EndedAt);             // app use ends where idle begins
    }

    [Fact]
    public void IdleThreshold_DefaultsToFiveMinutes_AndIsConfigurable()
    {
        Assert.Equal(TimeSpan.FromMinutes(5), new ActivityTrackerOptions().IdleThreshold);
        Assert.Equal(TimeSpan.FromMinutes(2), new ActivityTrackerOptions { IdleThreshold = TimeSpan.FromMinutes(2) }.IdleThreshold);
        Assert.Equal(ActivityTrackerOptions.MinIdleThreshold, new ActivityTrackerOptions { IdleThreshold = TimeSpan.FromSeconds(1) }.IdleThreshold);
        Assert.Equal(ActivityTrackerOptions.MaxIdleThreshold, new ActivityTrackerOptions { IdleThreshold = TimeSpan.FromDays(3) }.IdleThreshold);
        Assert.Equal(TimeSpan.FromSeconds(90), ActivityTrackerOptions.FromEnvironment(k => "90").IdleThreshold);
        Assert.Equal(TimeSpan.FromMinutes(5), ActivityTrackerOptions.FromEnvironment(k => "abc").IdleThreshold);
        Assert.Equal(TimeSpan.FromMinutes(5), ActivityTrackerOptions.FromEnvironment(k => null).IdleThreshold);
    }

    [Fact]
    public void ActiveRecovery_ClosesIdleAndOpensApp()
    {
        var t = Make(new ActivityTrackerOptions { IdleThreshold = TimeSpan.FromSeconds(60) });
        t.Start(_emp, _ws); _fg.Current = App("code", 1); t.Tick();
        _clock.Advance(120); _idle.Idle = TimeSpan.FromSeconds(120); t.Tick();           // idle, backdated to start
        Assert.True(t.IsIdle); Assert.Null(t.CurrentApp);
        _clock.Advance(100); _idle.Idle = TimeSpan.FromSeconds(1); t.Tick();               // user is back
        Assert.False(t.IsIdle); Assert.Equal("code", t.CurrentApp);
        var idle = All().Single(e => e.State == "IDLE");
        Assert.True(idle.DurationSeconds >= 99);
    }

    [Fact]
    public void NoAppUsageIsRecordedWhileIdle()
    {
        var t = Make(new ActivityTrackerOptions { IdleThreshold = TimeSpan.FromSeconds(60) });
        t.Start(_emp, _ws); _fg.Current = App("code", 1); t.Tick();
        _clock.Advance(100); _idle.Idle = TimeSpan.FromSeconds(100); t.Tick();
        _fg.Current = App("chrome", 2); _clock.Advance(60); _idle.Idle = TimeSpan.FromSeconds(160); t.Tick(); t.Stop();
        Assert.DoesNotContain(All(), e => e.AppName == "chrome");
    }

    [Fact]
    public void Stop_FlushesOpenSegments_ThenRecordsNothing()
    {
        var t = Make(); t.Start(_emp, _ws); _fg.Current = App("code", 1); t.Tick();
        _clock.Advance(30); t.Stop();
        var n = _queue.Count; Assert.True(n >= 2);                                          // app + active state
        _clock.Advance(500); t.Tick();
        Assert.Equal(n, _queue.Count); Assert.Equal(TrackingMode.Stopped, t.Mode);
    }

    [Fact]
    public void Pause_StopsRecording()
    {
        var t = Make(); t.Start(_emp, _ws); _fg.Current = App("code", 1); t.Tick(); _clock.Advance(20); t.Pause();
        var n = _queue.Count; _clock.Advance(100); t.Tick();
        Assert.Equal(TrackingMode.Paused, t.Mode); Assert.Equal(n, _queue.Count);
    }

    [Fact]
    public void SubSecondSlivers_AreDropped()
    {
        var t = Make(); t.Start(_emp, _ws); _fg.Current = App("a", 1); t.Tick(); t.Stop();
        Assert.Equal(0, _queue.Count);
    }

    [Fact]
    public void EventsCarryEmployeeAndSession_NotOrganization()
    {
        var t = Make(); t.Start(_emp, _ws); _fg.Current = App("a", 1); t.Tick(); _clock.Advance(5); t.Stop();
        Assert.All(All(), e => { Assert.Equal(_emp, e.EmployeeId); Assert.Equal(_ws, e.WorkSessionId); });
        Assert.DoesNotContain(typeof(ActivityEvent).GetProperties(), p => p.Name.Contains("Organization", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void NoContentFieldsExist()
    {
        var names = string.Join(",", typeof(ActivityEvent).GetProperties().Select(p => p.Name)) + "," +
                    string.Join(",", typeof(ForegroundApp).GetProperties().Select(p => p.Name));
        foreach (var banned in new[] { "Title", "Url", "Text", "Key", "Clipboard", "Screenshot", "Content" })
            Assert.DoesNotContain(banned, names, StringComparison.OrdinalIgnoreCase);
    }
}

public class CoordinatorTests
{
    private readonly FakeClock _clock = new();
    private readonly FakeForeground _fg = new() { Current = new ForegroundApp(1, "code") };
    private readonly FakeIdle _idle = new();
    private readonly InMemoryActivityQueue _queue = new();
    private readonly FakeActivityApi _api = new();
    private readonly SessionState _session = new();
    private readonly Guid _emp = Guid.NewGuid(), _ws = Guid.NewGuid();
    private readonly ActivityTracker _tracker;
    private readonly ActivityUploader _uploader;
    private readonly TrackingCoordinator _co;

    public CoordinatorTests()
    {
        _tracker = new ActivityTracker(_fg, _idle, _clock, _queue);
        _uploader = new ActivityUploader(_queue, _api, _clock);
        _co = new TrackingCoordinator(_session, _api, _tracker, _uploader, _clock);
        _api.Status = Ok();
    }

    private TrackingStatusDto Ok() => new(true, "OK", "v1", true, _ws, _clock.UtcNow);
    private TrackingStatusDto Not(string reason, bool accepted = true) => new(false, reason, "v1", accepted, null, _clock.UtcNow);
    private CurrentUser User() => new(Guid.NewGuid(), Guid.NewGuid(), "a@b.c", "EMPLOYEE", true,
        new OrganizationSummary(Guid.NewGuid(), "Org", "org"), _emp, null);
    private static MyStatus Status(WorkState s) => new(s, DateTimeOffset.UnixEpoch, "UTC", null, null, null, null, 0, 0, null, null,
        new AllowedActions(false, false, false, false));

    [Fact]
    public async Task SignedOut_NeverTracks()
    {
        await _co.RefreshAsync();
        Assert.Equal(TrackingMode.Stopped, _tracker.Mode);
        Assert.Equal(0, _api.StatusCalls);
    }

    [Fact]
    public async Task SignedInWithConfirmedSession_Tracks()
    {
        _session.SignedIn(User()); await _co.RefreshAsync();
        Assert.Equal(TrackingMode.Active, _tracker.Mode);
    }

    [Theory]
    [InlineData("POLICY_NOT_ACCEPTED", false)]
    [InlineData("NOT_CLOCKED_IN", true)]
    [InlineData("EMPLOYEE_INACTIVE", false)]
    [InlineData("NO_EMPLOYEE_PROFILE", false)]
    public async Task ServerRefusal_KeepsTrackingOff(string reason, bool accepted)
    {
        _api.Status = Not(reason, accepted); _session.SignedIn(User()); await _co.RefreshAsync();
        Assert.Equal(TrackingMode.Stopped, _tracker.Mode);
    }

    [Fact]
    public async Task PolicyNotAccepted_NeverTracks_EvenIfServerSaysAllowed()
    {
        _api.Status = new(true, "OK", "v1", false, _ws, _clock.UtcNow);
        _session.SignedIn(User()); await _co.RefreshAsync();
        Assert.Equal(TrackingMode.Stopped, _tracker.Mode);
    }

    [Fact]
    public async Task ServerSaysOnBreak_Pauses()
    {
        _api.Status = Not("ON_BREAK"); _session.SignedIn(User()); await _co.RefreshAsync();
        Assert.Equal(TrackingMode.Paused, _tracker.Mode);
    }

    [Fact]
    public async Task ClockOut_StopsTrackingImmediately_WithoutWaitingForServer()
    {
        _session.SignedIn(User()); await _co.RefreshAsync(); _fg.Current = new(1, "code"); _tracker.Tick();
        _clock.Advance(30);
        _session.SetStatus(Status(WorkState.ClockedOut));
        Assert.Equal(TrackingMode.Stopped, _tracker.Mode);
        Assert.True(_queue.Count > 0);                       // open segments were saved
    }

    [Fact]
    public async Task BreakStart_PausesImmediately()
    {
        _session.SignedIn(User()); await _co.RefreshAsync();
        _session.SetStatus(Status(WorkState.OnBreak));
        Assert.Equal(TrackingMode.Paused, _tracker.Mode);
    }

    [Fact]
    public async Task SignOut_StopsTracking()
    {
        _session.SignedIn(User()); await _co.RefreshAsync(); _session.Clear();
        Assert.Equal(TrackingMode.Stopped, _tracker.Mode);
    }

    [Theory]
    [InlineData(ApiErrorKind.SessionExpired)]
    [InlineData(ApiErrorKind.Unauthorized)]
    [InlineData(ApiErrorKind.Forbidden)]
    [InlineData(ApiErrorKind.NotFound)]
    public async Task AuthExpiryOrLostAuthorization_StopsTracking(ApiErrorKind kind)
    {
        _session.SignedIn(User()); await _co.RefreshAsync(); Assert.Equal(TrackingMode.Active, _tracker.Mode);
        _api.Fail = new ApiException(kind, "x");
        await _co.RefreshAsync();
        Assert.Equal(TrackingMode.Stopped, _tracker.Mode);
    }

    [Fact]
    public async Task ServerUnreachable_ContinuesOnlyWithinGrace()
    {
        _session.SignedIn(User()); await _co.RefreshAsync();
        _api.Fail = new ApiException(ApiErrorKind.Network, "offline");
        _clock.Advance(300); await _co.RefreshAsync();
        Assert.Equal(TrackingMode.Active, _tracker.Mode);
        _clock.Advance(400); await _co.RefreshAsync();           // > 10 minutes since confirmation
        Assert.Equal(TrackingMode.Stopped, _tracker.Mode);
    }

    [Fact]
    public async Task ServerUnreachable_AtStartup_DoesNotTrack()
    {
        _api.Fail = new ApiException(ApiErrorKind.Network, "offline");
        _session.SignedIn(User()); await _co.RefreshAsync();
        Assert.Equal(TrackingMode.Stopped, _tracker.Mode);
    }

    [Fact]
    public async Task Tick_WithoutUser_RefusesToRecord()
    {
        _session.SignedIn(User()); await _co.RefreshAsync();
        _session.Clear(); _co.Tick();
        Assert.Equal(TrackingMode.Stopped, _tracker.Mode);
    }

    [Fact]
    public async Task NewWorkSession_StartsCleanWithNewSessionId()
    {
        _session.SignedIn(User()); await _co.RefreshAsync(); _fg.Current = new(1, "code"); _tracker.Tick(); _clock.Advance(20);
        var ws2 = Guid.NewGuid(); _api.Status = new(true, "OK", "v1", true, ws2, _clock.UtcNow);
        await _co.RefreshAsync(); _tracker.Tick(); _clock.Advance(20); _tracker.Stop();
        var sessions = _queue.Peek(_emp, 100).Select(e => e.WorkSessionId).Distinct().ToList();
        Assert.Contains(_ws, sessions); Assert.Contains(ws2, sessions);
    }
}

public class UploaderTests
{
    private readonly FakeClock _clock = new();
    private readonly InMemoryActivityQueue _queue = new();
    private readonly FakeActivityApi _api = new();
    private readonly ActivityUploader _up;
    private readonly Guid _emp = Guid.NewGuid(), _ws = Guid.NewGuid();

    public UploaderTests() => _up = new ActivityUploader(_queue, _api, _clock);

    private void Add(int n, Guid? emp = null, Guid? ws = null)
    {
        for (var i = 0; i < n; i++)
            _queue.Enqueue(new ActivityEvent(Guid.NewGuid(), emp ?? _emp, ws ?? _ws, i % 2 == 0 ? ActivityKind.App : ActivityKind.State,
                i % 2 == 0 ? "code" : null, i % 2 == 0 ? 1 : null, i % 2 == 0 ? null : "ACTIVE",
                _clock.UtcNow.AddSeconds(i * 10), _clock.UtcNow.AddSeconds(i * 10 + 5)));
    }

    [Fact]
    public async Task Events_AreSentInBatches()
    {
        Add(450);
        var r = await _up.FlushAsync(_emp);
        Assert.False(r.Failed); Assert.Equal(450, r.Sent);
        Assert.Equal(3, _api.Uploads.Count);
        Assert.All(_api.Uploads, u => Assert.True(u.AppEvents.Count + u.StateEvents.Count <= ActivityUploader.BatchSize));
        Assert.Equal(0, _queue.Count);
    }

    [Fact]
    public async Task NetworkOutage_KeepsEveryEvent_AndRetriesLater()
    {
        Add(10); _api.Fail = new ApiException(ApiErrorKind.Network, "offline");
        var r = await _up.FlushAsync(_emp);
        Assert.True(r.Failed); Assert.Equal(10, _queue.Count);
        _api.Fail = null;
        var skipped = await _up.FlushAsync(_emp);            // backoff not over yet
        Assert.True(skipped.Skipped); Assert.Equal(10, _queue.Count);
        _clock.Advance(600);
        var ok = await _up.FlushAsync(_emp);
        Assert.Equal(10, ok.Sent); Assert.Equal(0, _queue.Count);
    }

    [Fact]
    public async Task ForceFlush_IgnoresBackoff()
    {
        Add(2); _api.Fail = new ApiException(ApiErrorKind.Unavailable, "x"); await _up.FlushAsync(_emp);
        _api.Fail = null;
        var r = await _up.FlushAsync(_emp, force: true);
        Assert.Equal(2, r.Sent);
    }

    [Fact]
    public async Task ExpiredLogin_KeepsEventsForNextSignIn()
    {
        Add(3); _api.Fail = new ApiException(ApiErrorKind.SessionExpired, "x");
        await _up.FlushAsync(_emp);
        Assert.Equal(3, _queue.Count);
    }

    [Fact]
    public async Task PermanentRejection_DropsBatch_SoQueueDoesNotJam()
    {
        Add(3); _api.Fail = new ApiException(ApiErrorKind.NotFound, "session gone");
        var r = await _up.FlushAsync(_emp);
        Assert.False(r.Failed); Assert.Equal(0, _queue.Count); Assert.Equal(3, r.Dropped);
    }

    [Fact]
    public async Task OnlyTheSignedInEmployeesEventsAreSent()
    {
        var other = Guid.NewGuid(); Add(2); Add(3, other);
        await _up.FlushAsync(_emp);
        Assert.Equal(2, _api.Uploads.Sum(u => u.AppEvents.Count + u.StateEvents.Count));
        Assert.Equal(3, _queue.Count);                       // another employee's events stay untouched
    }

    [Fact]
    public async Task OneRequest_NeverMixesWorkSessions()
    {
        Add(2); Add(2, ws: Guid.NewGuid());
        await _up.FlushAsync(_emp);
        Assert.Equal(2, _api.Uploads.Count);
        Assert.All(_api.Uploads, u => Assert.Equal(2, u.AppEvents.Count + u.StateEvents.Count));
    }

    [Fact]
    public async Task Upload_HasNoEmployeeOrOrganizationField()
    {
        var names = typeof(UploadRequestDto).GetProperties().Concat(typeof(AppEventDto).GetProperties())
            .Concat(typeof(StateEventDto).GetProperties()).Select(p => p.Name).ToList();
        Assert.DoesNotContain(names, n => n.Contains("Employee") || n.Contains("Organization"));
        await Task.CompletedTask;
    }

    [Fact]
    public async Task ClientEventIds_AreStable_SoRetriesAreIdempotent()
    {
        Add(2); _api.Fail = new ApiException(ApiErrorKind.Network, "x");
        var before = _queue.Peek(_emp, 10).Select(e => e.EventId).ToList();
        await _up.FlushAsync(_emp);
        Assert.True(before.SequenceEqual(_queue.Peek(_emp, 10).Select(e => e.EventId)));
    }

    [Fact]
    public void Queue_IsBounded_DroppingOldest()
    {
        var q = new InMemoryActivityQueue(5);
        for (var i = 0; i < 8; i++)
            q.Enqueue(new ActivityEvent(Guid.NewGuid(), _emp, _ws, ActivityKind.State, null, null, "ACTIVE", _clock.UtcNow.AddSeconds(i), _clock.UtcNow.AddSeconds(i + 2)));
        Assert.Equal(5, q.Count); Assert.Equal(3, q.Dropped);
    }

    [Fact]
    public void ServerAlignedTime_CorrectsPcClockError()
    {
        var local = new DateTimeOffset(2026, 11, 4, 9, 0, 0, TimeSpan.Zero);
        var t = new ServerAlignedTime(() => local);
        t.Sync(local.AddMinutes(7));
        Assert.Equal(local.AddMinutes(7), t.UtcNow);
        t.Sync(local.AddDays(5));                              // absurd value ignored
        Assert.Equal(local.AddMinutes(7), t.UtcNow);
        t.Sync(local.AddMinutes(7).AddMilliseconds(400));      // latency jitter ignored
        Assert.Equal(local.AddMinutes(7), t.UtcNow);
        t.Sync(local.AddMinutes(9));                           // a real change is applied
        Assert.Equal(local.AddMinutes(9), t.UtcNow);
    }
}
