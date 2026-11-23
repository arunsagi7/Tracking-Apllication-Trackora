using System.Net;
using Trackora.Core.Activity;
using Trackora.Core.Models;
using Trackora.Core.ScreenShare;
using Trackora.Core.Session;
using Trackora.Infrastructure.ScreenShare;

namespace Trackora.Tests;

/// <summary>
/// Direct live views (policy v4): the red notice with the viewer and reason comes first, capture only while it is
/// visible, and every stop path ends the view, exactly like a consent share.
/// </summary>
public sealed class DirectViewTests
{
    private static readonly Guid ViewId = Guid.Parse("55555555-5555-5555-5555-555555555555");
    private const string Reason = "Checking the stuck deployment the employee reported";

    private sealed class Clock : ITimeSource { public DateTimeOffset UtcNow { get; set; } = new(2026, 11, 23, 9, 0, 0, TimeSpan.Zero); }

    /// <summary>One ordered log shared by every fake, so tests can check what happened before what.</summary>
    private sealed class Log : List<string> { }

    private sealed class FakeApi : IScreenShareApi
    {
        private readonly Log _log;
        public FakeApi(Log log) => _log = log;
        public DirectViewDto? Direct { get; set; }
        public PendingRequestDto? Pending { get; set; }
        public DateTimeOffset ServerTime { get; set; } = new(2026, 11, 23, 9, 0, 0, TimeSpan.Zero);
        public Exception? TokenError, StartedError, HeartbeatError;
        public HeartbeatDto Beat { get; set; } = new("ACTIVE", true, null);
        public Func<Task>? DuringToken;

        private static ShareRequestDto Req(string status) =>
            new(ViewId, Guid.NewGuid(), status, DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, null, null, null, null, "DIRECT", Reason);

        public Task<MyPendingDto> GetPendingAsync(CancellationToken ct = default) { _log.Add("api:pending"); return Task.FromResult(new MyPendingDto(true, ServerTime, Pending, Direct)); }
        public Task<PublisherTokenDto> ApproveAsync(Guid id, CancellationToken ct = default) { _log.Add("api:approve"); return Task.FromResult(new PublisherTokenDto("wss://x", "consent", "r", 300, Req("APPROVED"))); }
        public Task<ShareRequestDto> RejectAsync(Guid id, CancellationToken ct = default) { _log.Add("api:reject"); return Task.FromResult(Req("REJECTED")); }
        public async Task<PublisherTokenDto> DirectTokenAsync(Guid id, CancellationToken ct = default)
        {
            _log.Add("api:direct-token");
            if (DuringToken is not null) await DuringToken();
            if (TokenError is not null) throw TokenError;
            return new PublisherTokenDto("wss://p.livekit.cloud", "direct-publish-token", "ss-room", 300, Req("APPROVED"));
        }
        public Task<ShareRequestDto> StartedAsync(Guid id, CancellationToken ct = default)
        {
            _log.Add("api:started");
            if (StartedError is not null) throw StartedError;
            return Task.FromResult(Req("ACTIVE"));
        }
        public Task<HeartbeatDto> HeartbeatAsync(Guid id, CancellationToken ct = default)
        {
            _log.Add("api:heartbeat");
            if (HeartbeatError is not null) throw HeartbeatError;
            return Task.FromResult(Beat);
        }
        public Task<ShareRequestDto> StopAsync(Guid id, CancellationToken ct = default) { _log.Add("api:stop"); return Task.FromResult(Req("ENDED")); }
    }

    private sealed class FakeConsentPublisher : IScreenPublisher
    {
        public int Starts;
        public event EventHandler<string>? Ended { add { } remove { } }
        public Task<bool> StartAsync(PublisherTokenDto token, string viewerName, CancellationToken ct = default) { Starts++; return Task.FromResult(true); }
        public Task StopAsync() => Task.CompletedTask;
    }

    private sealed class FakeDirectPublisher : IDirectScreenPublisher
    {
        private readonly Log _log;
        public FakeDirectPublisher(Log log) => _log = log;
        public bool StartResult = true;
        public bool Capturing;
        public string? Token;
        public Func<bool>? Visible;
        public string? LastError { get; set; }
        public event EventHandler<string>? Ended;
        public Task<bool> StartAsync(PublisherTokenDto token, Func<bool> indicatorVisible, CancellationToken ct = default)
        {
            _log.Add("publisher:start");
            Token = token.Token; Visible = indicatorVisible; Capturing = StartResult;
            if (!StartResult) LastError = "Could not connect to the live-view server.";
            return Task.FromResult(StartResult);
        }
        public Task StopAsync() { if (Capturing) _log.Add("publisher:stop"); Capturing = false; return Task.CompletedTask; }
        public void EndByItself(string reason) { Capturing = false; Ended?.Invoke(this, reason); }
    }

    private sealed class FakeIndicator : IDirectViewIndicator
    {
        private readonly Log _log;
        public FakeIndicator(Log log) => _log = log;
        public bool CanShow = true;
        public bool Shown, Live;
        public DirectViewDto? View;
        public bool IsVisibleToEmployee => Shown && CanShow;
        public bool ShowFor(DirectViewDto view) { _log.Add("indicator:show"); View = view; Shown = true; return CanShow; }
        public void SetLive() { _log.Add("indicator:live"); Live = true; }
        public void Close() { if (Shown) _log.Add("indicator:close"); Shown = false; Live = false; }
    }

    private sealed class Rig
    {
        public Log Log { get; } = new();
        public Clock Clock { get; } = new();
        public FakeApi Api { get; }
        public FakeConsentPublisher Consent { get; } = new();
        public FakeDirectPublisher Publisher { get; }
        public FakeIndicator Indicator { get; }
        public SessionState Session { get; } = new();
        public ScreenShareCoordinator Share { get; }

        public Rig(string state = "WORKING", bool directSupport = true)
        {
            Api = new FakeApi(Log); Publisher = new FakeDirectPublisher(Log); Indicator = new FakeIndicator(Log);
            Share = directSupport
                ? new ScreenShareCoordinator(Api, Consent, Session, Clock, Publisher, Indicator)
                : new ScreenShareCoordinator(Api, Consent, Session, Clock);
            Session.SignedIn(new CurrentUser(Guid.NewGuid(), Guid.NewGuid(), "emp@acme.com", "EMPLOYEE", true,
                new OrganizationSummary(Guid.NewGuid(), "Acme", "acme"), Guid.NewGuid(), null));
            SetState(state);
        }

        public void SetState(string state)
        {
            var ws = state switch { "WORKING" => WorkState.Working, "ON_BREAK" => WorkState.OnBreak, "CLOCKED_OUT" => WorkState.ClockedOut, _ => WorkState.NotClockedIn };
            Session.SetStatus(new MyStatus(ws, DateTimeOffset.UtcNow, "UTC", null, null, null, null, 0, 0, null, null,
                new AllowedActions(false, ws == WorkState.Working, ws == WorkState.Working, ws == WorkState.OnBreak)));
        }

        public void Direct(int secondsLeft = 120, Guid? id = null, string reason = Reason) =>
            Api.Direct = new DirectViewDto(id ?? ViewId, "Priya Admin", "ADMIN", reason, Api.ServerTime, Api.ServerTime.AddSeconds(secondsLeft));

        public async Task LiveAsync()
        {
            Direct();
            await Share.PollAsync();
            Assert.Equal(ShareState.Sharing, Share.State);
            Log.Clear();
        }
    }

    // ---- starting ---------------------------------------------------------------------------------------------

    [Fact]
    public async Task The_notice_is_shown_before_any_token_or_capture_then_the_view_goes_live()
    {
        var rig = new Rig();
        rig.Direct();
        await rig.Share.PollAsync();

        Assert.Equal(new[] { "api:pending", "indicator:show", "api:direct-token", "publisher:start", "api:started", "indicator:live" }, rig.Log);
        Assert.Equal(ShareState.Sharing, rig.Share.State);
        Assert.Equal("Priya Admin", rig.Indicator.View!.RequestedByName);
        Assert.Equal(Reason, rig.Indicator.View.Reason);
        Assert.Equal("direct-publish-token", rig.Publisher.Token);
        Assert.Equal("Priya Admin", rig.Share.ViewerName);
        Assert.Equal(ViewId, rig.Share.ActiveRequestId);
        Assert.Equal(0, rig.Consent.Starts); // the consent (WebView) publisher is never used for a direct view
    }

    [Fact]
    public async Task The_publisher_is_only_allowed_to_capture_while_the_notice_is_visible()
    {
        var rig = new Rig();
        await rig.LiveAsync();
        Assert.True(rig.Publisher.Visible!());
        rig.Indicator.CanShow = false;
        Assert.False(rig.Publisher.Visible!());
    }

    [Fact]
    public async Task A_notice_that_cannot_be_shown_means_no_token_no_capture_and_the_server_is_told()
    {
        var rig = new Rig();
        rig.Indicator.CanShow = false;
        rig.Direct();
        await rig.Share.PollAsync();
        Assert.Equal(new[] { "api:pending", "indicator:show", "indicator:close", "api:stop" }, rig.Log);
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.False(rig.Publisher.Capturing);
    }

    [Theory]
    [InlineData("ON_BREAK")]
    [InlineData("CLOCKED_OUT")]
    [InlineData("NOT_CLOCKED_IN")]
    public async Task Not_working_means_nothing_starts(string state)
    {
        var rig = new Rig(state);
        rig.Direct();
        await rig.Share.PollAsync();
        Assert.Equal(new[] { "api:pending" }, rig.Log);
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    [Fact]
    public async Task An_expired_view_or_one_without_a_reason_is_ignored()
    {
        var rig = new Rig();
        rig.Direct(secondsLeft: 0);
        await rig.Share.PollAsync();
        rig.Direct(reason: "  ");
        await rig.Share.PollAsync();
        Assert.Equal(new[] { "api:pending", "api:pending" }, rig.Log);
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    [Fact]
    public async Task An_app_without_the_direct_components_ignores_direct_views()
    {
        var rig = new Rig(directSupport: false);
        rig.Direct();
        await rig.Share.PollAsync();
        Assert.Equal(new[] { "api:pending" }, rig.Log);
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    [Fact]
    public async Task A_refused_token_closes_the_notice_and_captures_nothing()
    {
        var rig = new Rig();
        rig.Api.TokenError = new ApiException(ApiErrorKind.Validation, "Direct monitoring is not in force for your organization", 422);
        rig.Direct();
        await rig.Share.PollAsync();
        Assert.Equal(new[] { "api:pending", "indicator:show", "api:direct-token", "indicator:close", "api:stop" }, rig.Log);
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.Equal("Direct monitoring is not in force for your organization", rig.Share.Message);
    }

    [Fact]
    public async Task A_publisher_that_cannot_connect_ends_the_view_and_explains_why()
    {
        var rig = new Rig();
        rig.Publisher.StartResult = false;
        rig.Direct();
        await rig.Share.PollAsync();
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.Equal("Could not connect to the live-view server.", rig.Share.LastStartError);
        Assert.Contains("api:stop", rig.Log);
        Assert.DoesNotContain("api:started", rig.Log);
        Assert.False(rig.Indicator.Shown);
    }

    [Fact]
    public async Task Stop_pressed_while_the_token_is_requested_means_nothing_is_published()
    {
        var rig = new Rig();
        rig.Api.DuringToken = () => rig.Share.StopAsync();
        rig.Direct();
        await rig.Share.PollAsync();
        Assert.DoesNotContain("publisher:start", rig.Log);
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.Contains("api:stop", rig.Log);
    }

    [Fact]
    public async Task The_same_view_is_never_restarted_after_it_ended()
    {
        var rig = new Rig();
        await rig.LiveAsync();
        await rig.Share.StopAsync();
        rig.Log.Clear();
        await rig.Share.PollAsync(); // the server still lists it for a moment
        Assert.Equal(new[] { "api:pending" }, rig.Log);
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    // ---- stopping ---------------------------------------------------------------------------------------------

    [Fact]
    public async Task Stop_Sharing_stops_capture_before_the_notice_closes_and_tells_the_server()
    {
        var rig = new Rig();
        await rig.LiveAsync();
        await rig.Share.StopAsync();
        Assert.Equal(new[] { "publisher:stop", "indicator:close", "api:stop" }, rig.Log);
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.Null(rig.Share.Direct);
    }

    [Theory]
    [InlineData("ADMIN_STOPPED")]
    [InlineData("AUTHORIZATION_REVOKED")]
    [InlineData("POLICY_NOT_ACCEPTED")]
    [InlineData("VIEWER_ACCESS_REVOKED")]
    [InlineData("MAX_DURATION")]
    [InlineData("BREAK_STARTED")]
    public async Task The_server_can_end_the_view_on_any_heartbeat(string reason)
    {
        var rig = new Rig();
        await rig.LiveAsync();
        rig.Api.Beat = new HeartbeatDto("ENDED", false, reason);
        await rig.Share.HeartbeatAsync();
        Assert.Equal(new[] { "api:heartbeat", "publisher:stop", "indicator:close" }, rig.Log);
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.False(string.IsNullOrEmpty(rig.Share.Message));
        Assert.False(rig.Share.Message == "Screen sharing has ended." && reason is "AUTHORIZATION_REVOKED" or "POLICY_NOT_ACCEPTED" or "VIEWER_ACCESS_REVOKED");
    }

    [Theory]
    [InlineData("ON_BREAK")]
    [InlineData("CLOCKED_OUT")]
    public async Task A_break_or_clock_out_seen_locally_ends_the_view_at_once(string state)
    {
        var rig = new Rig();
        await rig.LiveAsync();
        rig.SetState(state);
        await Task.Yield();
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.Equal(new[] { "publisher:stop", "indicator:close", "api:stop" }, rig.Log);
    }

    [Fact]
    public async Task Sign_out_ends_the_view_at_once()
    {
        var rig = new Rig();
        await rig.LiveAsync();
        rig.Session.Clear();
        await Task.Yield();
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.False(rig.Publisher.Capturing);
        Assert.False(rig.Indicator.Shown);
    }

    [Fact]
    public async Task A_hidden_notice_reported_by_the_publisher_ends_the_view()
    {
        var rig = new Rig();
        await rig.LiveAsync();
        rig.Publisher.EndByItself("indicator_hidden");
        await Task.Yield();
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.Equal("The live view stopped because its notice was not visible on your screen.", rig.Share.Message);
        Assert.Contains("api:stop", rig.Log);
    }

    [Fact]
    public async Task Server_unreachable_for_too_long_ends_the_view()
    {
        var rig = new Rig();
        await rig.LiveAsync();
        rig.Api.HeartbeatError = new ApiException(ApiErrorKind.Network, "offline");
        rig.Clock.UtcNow += ScreenShareCoordinator.OfflineGrace + TimeSpan.FromSeconds(1);
        await rig.Share.HeartbeatAsync();
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.False(rig.Publisher.Capturing);
    }

    [Fact]
    public async Task Consent_requests_still_need_Allow_when_no_direct_view_is_open()
    {
        var rig = new Rig();
        rig.Api.Pending = new PendingRequestDto(Guid.NewGuid(), "PENDING", "admin@acme.com", "ADMIN", rig.Api.ServerTime, rig.Api.ServerTime.AddSeconds(120));
        await rig.Share.PollAsync();
        Assert.Equal(ShareState.AwaitingAnswer, rig.Share.State);
        Assert.DoesNotContain("api:direct-token", rig.Log);
        Assert.DoesNotContain("indicator:show", rig.Log);
    }

    // ---- infrastructure ---------------------------------------------------------------------------------------

    private sealed class CountingSource : IScreenFrameSource
    {
        private readonly IntPtr _buffer = System.Runtime.InteropServices.Marshal.AllocHGlobal(16 * 16 * 4);
        public int Captures;
        public int Width => 16;
        public int Height => 16;
        public IntPtr CaptureFrame() { Interlocked.Increment(ref Captures); return _buffer; }
        public void Dispose() { }
    }

    [Fact]
    public async Task The_capture_loop_never_captures_while_the_notice_is_hidden_and_ends_after_the_grace()
    {
        var source = new CountingSource();
        var visible = false;
        var pushed = 0;
        string? ended = null;
        var loop = new CaptureLoop(source, () => visible, (_, _, _, _) => Interlocked.Increment(ref pushed), 20);
        loop.Ended += r => ended = r;
        loop.Start();
        await Task.Delay(CaptureLoop.HiddenGrace + TimeSpan.FromMilliseconds(700));
        Assert.Equal(0, source.Captures);
        Assert.Equal(0, pushed);
        Assert.Equal("indicator_hidden", ended);
    }

    [Fact]
    public async Task The_capture_loop_pushes_frames_while_visible_and_nothing_after_stop()
    {
        var source = new CountingSource();
        var pushed = 0;
        var loop = new CaptureLoop(source, () => true, (_, w, h, _) => { Assert.Equal(16, w); Interlocked.Increment(ref pushed); }, 20);
        loop.Start();
        await Task.Delay(400);
        loop.Stop();
        var afterStop = pushed;
        Assert.True(afterStop > 0, "no frame was pushed");
        await Task.Delay(300);
        Assert.Equal(afterStop, pushed);
    }

    [Theory]
    [InlineData("wss://trackora.livekit.cloud", true)]
    [InlineData("ws://localhost:7880", true)]
    [InlineData("ws://127.0.0.1:7880", true)]
    [InlineData("ws://livekit.example.com", false)]
    [InlineData("https://trackora.livekit.cloud", false)]
    [InlineData("wss://user:pw@trackora.livekit.cloud", false)]
    [InlineData("not a url", false)]
    public void The_publisher_only_sends_its_token_to_a_secure_livekit_address(string url, bool allowed) =>
        Assert.Equal(allowed, NativeScreenPublisher.IsAllowedUrl(url));

    [Fact]
    public async Task The_publisher_refuses_an_insecure_address_before_loading_anything()
    {
        var publisher = new NativeScreenPublisher(() => throw new InvalidOperationException("must not capture"));
        var token = new PublisherTokenDto("ws://evil.example.com", "t", "r", 300,
            new ShareRequestDto(ViewId, Guid.NewGuid(), "APPROVED", DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, null, null, null, null));
        Assert.False(await publisher.StartAsync(token, () => true));
        Assert.Equal("The live-view server address is not a secure address.", publisher.LastError);
    }

    [Fact]
    public async Task Api_reads_the_direct_view_and_asks_for_its_token()
    {
        var kit = new TestKit();
        kit.RespondLogin();
        await kit.Auth.LoginAsync("acme", "emp@acme.com", "pw", keepSignedIn: false);
        kit.Handler.Responder = r => r.Path switch
        {
            "/api/v1/screen-share/my/pending" => TestKit.Json(HttpStatusCode.OK,
                $$$"""{"configured":true,"server_time":"2026-11-23T09:00:00Z","request":null,"direct":{"id":"{{{ViewId}}}","requested_by_name":"Priya Admin","requested_by_role":"ADMIN","reason":"{{{Reason}}}","requested_at":"2026-11-23T09:00:00Z","expires_at":"2026-11-23T09:02:00Z"}}"""),
            var p when p.EndsWith("/direct-token") => TestKit.Json(HttpStatusCode.OK,
                $$$"""{"url":"wss://x.livekit.cloud","token":"tok","room":"ss-1","expires_in":300,"request":{"id":"{{{ViewId}}}","employee_id":"{{{ViewId}}}","status":"APPROVED","requested_at":"2026-11-23T09:00:00Z","expires_at":"2026-11-23T09:02:00Z","responded_at":null,"started_at":null,"ended_at":null,"end_reason":null,"mode":"DIRECT","reason":"{{{Reason}}}"}}"""),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        };
        var api = new ScreenShareApi(kit.Api);
        var pending = await api.GetPendingAsync();
        Assert.Equal(ViewId, pending.Direct!.Id);
        Assert.Equal(Reason, pending.Direct.Reason);
        Assert.Equal("Priya Admin", pending.Direct.RequestedByName);
        var token = await api.DirectTokenAsync(ViewId);
        Assert.Equal("tok", token.Token);
        Assert.Equal("DIRECT", token.Request.Mode);
        Assert.Contains(kit.Handler.Seen, s => s.Method == HttpMethod.Post && s.Path == $"/api/v1/screen-share/my/{ViewId}/direct-token" && s.Authorization != null);
    }

    [Fact]
    public void The_app_reads_every_section_of_the_v4_policy_from_the_backend()
    {
        // The exact JSON the backend returns for policy v4 (generated from backend/app/core/monitoring_policy.py).
        const string json = @"{""title"": ""Trackora work-activity and live screen monitoring policy"", ""summary"": ""While you are clocked in, the Trackora desktop app records which application is in the foreground and whether you are active or idle. Your organization has also authorized live screen viewing: during your work session, an authorized administrator, or your own department's manager, can view your screen live without asking you first each time. You always see when this happens and you can always stop it. Nothing is recorded outside a work session, during a break, or before you sign in and accept this policy."", ""collected"": [""The name of the application in the foreground (for example 'chrome' or 'excel') and its process number."", ""Once per application: the icon and product name built into its program file (for example 'Google Chrome'), so the dashboard can show it. This describes the application, not you."", ""When you switched to and away from each application, and how long you used it."", ""Whether you were active or idle (no keyboard or mouse use for longer than the idle limit, default 5 minutes), and when that changed."", ""During live screen viewing only: a live picture of one screen, sent directly to the viewer and not stored.""], ""not_collected"": [""Keystrokes, passwords or anything you type."", ""Screenshots or screen recordings. The live view is never recorded or saved, by Trackora or by the viewer's browser."", ""Your screen outside a work session, during a break, after clock-out or sign-out."", ""Your screen without the red indicator showing on your screen."", ""Sound from your computer or microphone, or your camera."", ""Window titles, web addresses, document names or document contents (except what is visible during a live view)."", ""Clipboard contents, messages or emails (except what is visible during a live view).""], ""purposes"": [""Show how work time is spent across applications."", ""Show idle and active time within a work session."", ""Live screen viewing, for a specific work reason that the viewer must write down each time (for example support, supervision of a task, or investigating a reported security incident).""], ""screen_sharing"": [""Who can view: administrators of your organization, and the manager of your own department. Nobody else, and nobody from another organization."", ""When: only while you are clocked in and not on a break, and only while the Trackora desktop app is running and signed in. A live view lasts at most the time your organization configured, and ends automatically."", ""How you know: a red panel appears on your screen for the whole time, showing who is viewing and the reason they gave. Windows also shows its own capture border. Trackora never hides either."", ""Your control: the red panel always has a Stop Sharing button. Stopping is your right; it is logged like every other event, but it does not count against you."", ""Live viewing ends immediately when you stop it, the viewer stops, you start a break, clock out or sign out, your sign-in expires, your connection is lost, or your organization withdraws its authorization."", ""This takes effect no earlier than 7 days after your organization published this notice, and only after you accepted this version of the policy. Until then you are asked to approve each request.""], ""audit_and_retention"": [""Every live view is logged: who viewed, whose screen, the organization and department, the reason given, the authorization and policy version it relied on, when it started and ended, and why it ended."", ""The log contains no picture of your screen."", ""These log entries are kept for 365 days and then deleted."", ""Only administrators of your organization can read the log.""], ""employee_rights"": [""You can ask your organization's administrator or HR for the log entries about you."", ""You can raise a concern or complaint about a live view through your organization's HR or grievance procedure, and, where it applies, with the data-protection authority of your country."", ""Using Stop Sharing, raising a concern or making a complaint must not lead to any disadvantage for you.""], ""sensitive_information"": [""Please keep personal matters (banking, health, private messages) off your work screen during work time; if something private is on screen when a live view starts, click Stop Sharing."", ""Viewers must not copy, photograph or share what they see, and must only use it for the reason they gave."", ""Information seen during a live view is handled under your organization's confidentiality and data-protection rules.""], ""direct_monitoring"": true, ""version"": ""2026-12-v4"", ""accepted"": false, ""accepted_at"": null, ""direct_monitoring_effective_at"": ""2026-11-30T09:00:00Z""}
";
        var policy = System.Text.Json.JsonSerializer.Deserialize<PolicyInfo>(json, Trackora.Infrastructure.Http.JsonDefaults.Options)!;
        Assert.Equal("2026-12-v4", policy.Version);
        Assert.True(policy.DirectMonitoring);
        Assert.Equal(new DateTimeOffset(2026, 11, 30, 9, 0, 0, TimeSpan.Zero), policy.DirectMonitoringEffectiveAt!.Value);
        Assert.Equal(6, policy.ScreenSharing!.Count);
        Assert.Equal(4, policy.AuditAndRetention!.Count);
        Assert.Equal(3, policy.EmployeeRights!.Count);
        Assert.Equal(3, policy.SensitiveInformation!.Count);
    }
}
