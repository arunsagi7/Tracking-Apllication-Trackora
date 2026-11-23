using System.Net;
using System.Text.RegularExpressions;
using Trackora.Core.Activity;
using Trackora.Core.Models;
using Trackora.Core.ScreenShare;
using Trackora.Core.Session;
using Trackora.Infrastructure.ScreenShare;

namespace Trackora.Tests;

/// <summary>Consent-based screen sharing on the employee side: no capture without approval, and every stop path.</summary>
public sealed class ScreenShareTests
{
    private static readonly Guid RequestId = Guid.Parse("44444444-4444-4444-4444-444444444444");

    private sealed class Clock : ITimeSource { public DateTimeOffset UtcNow { get; set; } = new(2026, 11, 4, 9, 0, 0, TimeSpan.Zero); }

    private sealed class FakeApi : IScreenShareApi
    {
        public List<string> Calls { get; } = new();
        public PendingRequestDto? Pending { get; set; }
        public DateTimeOffset ServerTime { get; set; } = new(2026, 11, 4, 9, 0, 0, TimeSpan.Zero);
        public Exception? PendingError, ApproveError, StartedError, HeartbeatError;
        public int ExpiresIn { get; set; } = 300;
        public HeartbeatDto Beat { get; set; } = new("ACTIVE", true, null);

        private static ShareRequestDto Req(string status, string? reason = null) =>
            new(RequestId, Guid.NewGuid(), status, DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, null, null, null, reason);

        public Task<MyPendingDto> GetPendingAsync(CancellationToken ct = default)
        {
            Calls.Add("pending");
            if (PendingError is not null) throw PendingError;
            return Task.FromResult(new MyPendingDto(true, ServerTime, Pending));
        }
        public Task<PublisherTokenDto> ApproveAsync(Guid id, CancellationToken ct = default)
        {
            Calls.Add("approve");
            if (ApproveError is not null) throw ApproveError;
            return Task.FromResult(new PublisherTokenDto("wss://x.livekit.cloud", "publish-token", "ss-room", ExpiresIn, Req("APPROVED")));
        }
        public Task<ShareRequestDto> RejectAsync(Guid id, CancellationToken ct = default) { Calls.Add("reject"); return Task.FromResult(Req("REJECTED")); }
        public Task<ShareRequestDto> StartedAsync(Guid id, CancellationToken ct = default)
        {
            Calls.Add("started");
            if (StartedError is not null) throw StartedError;
            return Task.FromResult(Req("ACTIVE"));
        }
        public Task<HeartbeatDto> HeartbeatAsync(Guid id, CancellationToken ct = default)
        {
            Calls.Add("heartbeat");
            if (HeartbeatError is not null) throw HeartbeatError;
            return Task.FromResult(Beat);
        }
        public Task<ShareRequestDto> StopAsync(Guid id, CancellationToken ct = default) { Calls.Add("stop"); return Task.FromResult(Req("ENDED")); }
        public Task<PublisherTokenDto> DirectTokenAsync(Guid id, CancellationToken ct = default) { Calls.Add("direct-token"); throw new NotSupportedException(); }
    }

    private sealed class FakePublisher : IScreenPublisher
    {
        public int Starts, Stops;
        public bool PickerResult = true;
        public bool IsCapturing;
        public string? LastToken;
        public event EventHandler<string>? Ended;
        public Task<bool> StartAsync(PublisherTokenDto token, string viewerName, CancellationToken ct = default)
        {
            Starts++; LastToken = token.Token; IsCapturing = PickerResult;
            return Task.FromResult(PickerResult);
        }
        public Task StopAsync() { Stops++; IsCapturing = false; return Task.CompletedTask; }
        public void EndByItself(string reason) { IsCapturing = false; Ended?.Invoke(this, reason); }
    }

    private sealed class Rig
    {
        public Clock Clock { get; } = new();
        public FakeApi Api { get; } = new();
        public FakePublisher Publisher { get; } = new();
        public SessionState Session { get; } = new();
        public ScreenShareCoordinator Share { get; }

        public Rig(bool signedIn = true, string state = "WORKING")
        {
            Share = new ScreenShareCoordinator(Api, Publisher, Session, Clock);
            if (signedIn) Session.SignedIn(User());
            SetState(state);
        }

        public void SetState(string state) => Session.SetStatus(Status(state));

        public void Request(int secondsLeft = 120, Guid? id = null) =>
            Api.Pending = new PendingRequestDto(id ?? RequestId, "PENDING", "admin@acme.com", "ADMIN", Api.ServerTime, Api.ServerTime.AddSeconds(secondsLeft));

        public async Task StartSharingAsync()
        {
            Request();
            await Share.PollAsync();
            Assert.True(await Share.ApproveAsync(RequestId));
            Assert.Equal(ShareState.Sharing, Share.State);
        }

        private static CurrentUser User() => new(Guid.NewGuid(), Guid.NewGuid(), "emp@acme.com", "EMPLOYEE", true,
            new OrganizationSummary(Guid.NewGuid(), "Acme", "acme"), Guid.NewGuid(), null);

        private static MyStatus Status(string state)
        {
            var ws = state switch { "WORKING" => WorkState.Working, "ON_BREAK" => WorkState.OnBreak, "CLOCKED_OUT" => WorkState.ClockedOut, _ => WorkState.NotClockedIn };
            return new MyStatus(ws, DateTimeOffset.UtcNow, "UTC", null, null, null, null, 0, 0, null, null,
                new AllowedActions(false, ws == WorkState.Working, ws == WorkState.Working, ws == WorkState.OnBreak));
        }
    }

    // ---- consent ---------------------------------------------------------------------------------------------

    [Fact]
    public async Task A_request_only_opens_the_prompt_and_never_captures_by_itself()
    {
        var rig = new Rig();
        rig.Request();
        await rig.Share.PollAsync();
        await rig.Share.PollAsync();
        Assert.Equal(ShareState.AwaitingAnswer, rig.Share.State);
        Assert.Equal("admin@acme.com", rig.Share.ViewerName);
        Assert.Equal(0, rig.Publisher.Starts);
        Assert.DoesNotContain("approve", rig.Api.Calls);
    }

    [Fact]
    public async Task Approving_requests_a_token_then_shows_the_picker_then_reports_started()
    {
        var rig = new Rig();
        await rig.StartSharingAsync();
        Assert.Equal(new[] { "approve", "started" }, rig.Api.Calls.Where(c => c is "approve" or "started"));
        Assert.Equal("publish-token", rig.Publisher.LastToken);
        Assert.True(rig.Publisher.IsCapturing);
        Assert.Equal(RequestId, rig.Share.ActiveRequestId);
    }

    [Fact]
    public async Task Declining_tells_the_server_and_captures_nothing()
    {
        var rig = new Rig();
        rig.Request();
        await rig.Share.PollAsync();
        await rig.Share.RejectAsync();
        Assert.Contains("reject", rig.Api.Calls);
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.Equal(0, rig.Publisher.Starts);
    }

    [Fact]
    public async Task Cancelling_the_screen_picker_ends_the_request_and_never_reports_started()
    {
        var rig = new Rig();
        rig.Publisher.PickerResult = false;
        rig.Request();
        await rig.Share.PollAsync();
        Assert.False(await rig.Share.ApproveAsync(RequestId));
        Assert.Contains("stop", rig.Api.Calls);
        Assert.DoesNotContain("started", rig.Api.Calls);
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.False(rig.Publisher.IsCapturing);
    }

    [Fact]
    public async Task A_refused_approval_never_opens_the_picker()
    {
        var rig = new Rig();
        rig.Api.ApproveError = new ApiException(ApiErrorKind.Conflict, "This request is no longer waiting for your answer", 409);
        rig.Request();
        await rig.Share.PollAsync();
        Assert.False(await rig.Share.ApproveAsync(RequestId));
        Assert.Equal(0, rig.Publisher.Starts);
        Assert.Equal("This request is no longer waiting for your answer", rig.Share.Message);
    }

    [Theory]
    [InlineData("NOT_CLOCKED_IN")]
    [InlineData("ON_BREAK")]
    [InlineData("CLOCKED_OUT")]
    public async Task Not_working_means_no_prompt(string state)
    {
        var rig = new Rig(state: state);
        rig.Request();
        await rig.Share.PollAsync();
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    [Fact]
    public async Task Signed_out_does_not_even_poll()
    {
        var rig = new Rig(signedIn: false);
        rig.Request();
        await rig.Share.PollAsync();
        Assert.Empty(rig.Api.Calls);
    }

    [Fact]
    public async Task An_expired_or_withdrawn_prompt_closes_without_answering()
    {
        var rig = new Rig();
        rig.Request(secondsLeft: 30);
        await rig.Share.PollAsync();
        rig.Share.ExpirePromptIfDue(rig.Api.ServerTime.AddSeconds(31));
        Assert.Equal(ShareState.Idle, rig.Share.State);

        rig.Request();
        await rig.Share.PollAsync();
        rig.Api.Pending = null; // admin cancelled
        await rig.Share.PollAsync();
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.DoesNotContain("approve", rig.Api.Calls);
    }

    [Fact]
    public async Task An_already_expired_request_is_ignored()
    {
        var rig = new Rig();
        rig.Request(secondsLeft: -1);
        await rig.Share.PollAsync();
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    // ---- consent can never be skipped (these fail if any automatic approval path is added) ----------------------

    [Fact]
    public async Task Polling_never_approves_or_captures_no_matter_how_often_or_how_long()
    {
        var rig = new Rig();
        rig.Request();
        for (var i = 0; i < 50; i++)
        {
            await rig.Share.PollAsync();
            rig.Clock.UtcNow += TimeSpan.FromSeconds(2);
            await rig.Share.HeartbeatAsync();
        }
        Assert.Equal(ShareState.AwaitingAnswer, rig.Share.State);
        Assert.DoesNotContain("approve", rig.Api.Calls);
        Assert.DoesNotContain("started", rig.Api.Calls);
        Assert.Equal(0, rig.Publisher.Starts);
        Assert.False(rig.Publisher.IsCapturing);
    }

    [Fact]
    public async Task Missing_approval_means_no_token_and_no_capture()
    {
        var rig = new Rig();
        // No request was ever shown: approving anything is refused.
        Assert.False(await rig.Share.ApproveAsync(RequestId));
        rig.Request();
        await rig.Share.PollAsync();
        // A request id the employee was not shown is refused too.
        Assert.False(await rig.Share.ApproveAsync(Guid.NewGuid()));
        Assert.DoesNotContain("approve", rig.Api.Calls);
        Assert.Equal(0, rig.Publisher.Starts);
        Assert.Equal(ShareState.AwaitingAnswer, rig.Share.State);
    }

    [Fact]
    public async Task Publisher_starts_only_after_the_server_accepted_this_employees_approval()
    {
        var rig = new Rig();
        rig.Request();
        await rig.Share.PollAsync();
        Assert.Equal(0, rig.Publisher.Starts);
        Assert.True(await rig.Share.ApproveAsync(RequestId));
        Assert.Equal(1, rig.Publisher.Starts);
        var approve = rig.Api.Calls.IndexOf("approve");
        var started = rig.Api.Calls.IndexOf("started");
        Assert.True(approve >= 0 && started > approve);
    }

    [Fact]
    public async Task Declined_or_expired_requests_can_not_be_approved_afterwards()
    {
        var rig = new Rig();
        rig.Request();
        await rig.Share.PollAsync();
        await rig.Share.RejectAsync();
        Assert.False(await rig.Share.ApproveAsync(RequestId));

        rig.Request(secondsLeft: 30);
        await rig.Share.PollAsync();
        rig.Share.ExpirePromptIfDue(rig.Api.ServerTime.AddSeconds(30));
        Assert.False(await rig.Share.ApproveAsync(RequestId));
        Assert.DoesNotContain("approve", rig.Api.Calls);
        Assert.Equal(0, rig.Publisher.Starts);
    }

    [Fact]
    public async Task Request_expiring_on_the_server_while_the_prompt_is_open_closes_it()
    {
        var rig = new Rig();
        rig.Request(secondsLeft: 60);
        await rig.Share.PollAsync();
        rig.Api.ServerTime = rig.Api.ServerTime.AddSeconds(61); // server clock passed expires_at
        await rig.Share.PollAsync();
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.Equal(0, rig.Publisher.Starts);
    }

    [Fact]
    public async Task Duplicate_polls_show_one_prompt_and_a_replaced_request_needs_a_new_answer()
    {
        var rig = new Rig();
        var raised = 0;
        rig.Share.Changed += (_, _) => raised++;
        rig.Request();
        await rig.Share.PollAsync();
        await rig.Share.PollAsync();
        await rig.Share.PollAsync();
        Assert.Equal(1, raised); // the same request does not re-open the prompt

        var second = Guid.Parse("55555555-5555-5555-5555-555555555555");
        rig.Request(id: second);
        await rig.Share.PollAsync(); // the old prompt closes ...
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.False(await rig.Share.ApproveAsync(RequestId)); // ... and its Allow can not approve anything
        await rig.Share.PollAsync(); // the new request gets its own prompt
        Assert.Equal(ShareState.AwaitingAnswer, rig.Share.State);
        Assert.Equal(second, rig.Share.Pending!.Id);
        Assert.Equal(0, rig.Publisher.Starts);
    }

    // ---- token expiry and network interruption --------------------------------------------------------------

    [Fact]
    public async Task Expired_publish_token_means_nothing_is_shared_and_the_request_is_ended()
    {
        var rig = new Rig();
        rig.Api.ExpiresIn = 300;
        rig.Publisher.PickerResult = false; // LiveKit refuses the expired token: the publisher reports failure
        rig.Request();
        await rig.Share.PollAsync();
        Assert.False(await rig.Share.ApproveAsync(RequestId));
        Assert.False(rig.Publisher.IsCapturing);
        Assert.DoesNotContain("started", rig.Api.Calls);
        Assert.Contains("stop", rig.Api.Calls);
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    [Fact]
    public async Task Expired_sign_in_while_reporting_started_stops_capture()
    {
        var rig = new Rig();
        rig.Api.StartedError = new ApiException(ApiErrorKind.SessionExpired, "expired", 401);
        rig.Request();
        await rig.Share.PollAsync();
        Assert.False(await rig.Share.ApproveAsync(RequestId));
        Assert.False(rig.Publisher.IsCapturing);
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    [Fact]
    public async Task Network_down_while_polling_shows_no_prompt_and_starts_nothing()
    {
        var rig = new Rig();
        rig.Request();
        rig.Api.PendingError = new ApiException(ApiErrorKind.Network, "offline");
        await rig.Share.PollAsync();
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.Equal(0, rig.Publisher.Starts);
    }

    [Fact]
    public async Task Network_down_while_approving_never_opens_the_picker()
    {
        var rig = new Rig();
        rig.Request();
        await rig.Share.PollAsync();
        rig.Api.ApproveError = new ApiException(ApiErrorKind.Network, "offline");
        Assert.False(await rig.Share.ApproveAsync(RequestId));
        Assert.Equal(0, rig.Publisher.Starts);
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    [Fact]
    public async Task Short_network_blip_while_sharing_recovers_and_the_grace_restarts()
    {
        var rig = new Rig();
        await rig.StartSharingAsync();
        rig.Api.HeartbeatError = new ApiException(ApiErrorKind.Network, "offline");
        rig.Clock.UtcNow += TimeSpan.FromSeconds(30);
        await rig.Share.HeartbeatAsync();
        rig.Api.HeartbeatError = null; // back online
        await rig.Share.HeartbeatAsync();
        rig.Api.HeartbeatError = new ApiException(ApiErrorKind.Network, "offline");
        rig.Clock.UtcNow += TimeSpan.FromSeconds(30);
        await rig.Share.HeartbeatAsync();
        Assert.True(rig.Publisher.IsCapturing); // only 30 s since the last confirmation
        rig.Clock.UtcNow += TimeSpan.FromSeconds(20);
        await rig.Share.HeartbeatAsync();
        Assert.False(rig.Publisher.IsCapturing);
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    [Fact]
    public async Task Server_session_invalidated_while_sharing_stops_capture()
    {
        var rig = new Rig();
        await rig.StartSharingAsync();
        rig.Api.HeartbeatError = new ApiException(ApiErrorKind.Forbidden, "forbidden", 403);
        await rig.Share.HeartbeatAsync();
        Assert.False(rig.Publisher.IsCapturing);
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    [Fact]
    public async Task Logout_while_the_prompt_is_open_closes_it_without_answering()
    {
        var rig = new Rig();
        rig.Request();
        await rig.Share.PollAsync();
        rig.Session.Clear();
        await Task.Yield();
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.False(await rig.Share.ApproveAsync(RequestId));
        Assert.Equal(0, rig.Publisher.Starts);
    }

    // ---- every way sharing stops -----------------------------------------------------------------------------

    [Fact]
    public async Task Employee_stop_stops_capture_and_tells_the_server()
    {
        var rig = new Rig();
        await rig.StartSharingAsync();
        await rig.Share.StopAsync();
        Assert.False(rig.Publisher.IsCapturing);
        Assert.Contains("stop", rig.Api.Calls);
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    [Theory]
    [InlineData("ADMIN_STOPPED")]
    [InlineData("CLOCK_OUT")]
    [InlineData("MAX_DURATION")]
    public async Task Server_says_stop_on_heartbeat(string reason)
    {
        var rig = new Rig();
        await rig.StartSharingAsync();
        rig.Api.Beat = new HeartbeatDto("ENDED", false, reason);
        await rig.Share.HeartbeatAsync();
        Assert.False(rig.Publisher.IsCapturing);
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.NotNull(rig.Share.Message);
    }

    [Fact]
    public async Task Lost_authorization_stops_immediately()
    {
        var rig = new Rig();
        await rig.StartSharingAsync();
        rig.Api.HeartbeatError = new ApiException(ApiErrorKind.SessionExpired, "expired", 401);
        await rig.Share.HeartbeatAsync();
        Assert.False(rig.Publisher.IsCapturing);
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    [Fact]
    public async Task Server_unreachable_is_tolerated_briefly_then_stops()
    {
        var rig = new Rig();
        await rig.StartSharingAsync();
        rig.Api.HeartbeatError = new ApiException(ApiErrorKind.Network, "offline");
        rig.Clock.UtcNow += TimeSpan.FromSeconds(30);
        await rig.Share.HeartbeatAsync();
        Assert.True(rig.Publisher.IsCapturing);
        rig.Clock.UtcNow += TimeSpan.FromSeconds(20); // 50 s without confirmation > 45 s grace
        await rig.Share.HeartbeatAsync();
        Assert.False(rig.Publisher.IsCapturing);
    }

    [Theory]
    [InlineData("ON_BREAK")]
    [InlineData("CLOCKED_OUT")]
    public async Task Break_or_clock_out_seen_locally_stops_at_once(string state)
    {
        var rig = new Rig();
        await rig.StartSharingAsync();
        rig.SetState(state);
        await Task.Yield();
        Assert.False(rig.Publisher.IsCapturing);
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.Contains("stop", rig.Api.Calls);
    }

    [Fact]
    public async Task Sign_out_stops_at_once()
    {
        var rig = new Rig();
        await rig.StartSharingAsync();
        rig.Session.Clear();
        await Task.Yield();
        Assert.False(rig.Publisher.IsCapturing);
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    [Fact]
    public async Task Capture_ending_by_itself_ends_the_share_on_the_server()
    {
        var rig = new Rig();
        await rig.StartSharingAsync();
        rig.Publisher.EndByItself("capture_ended");
        await Task.Yield();
        Assert.Equal(ShareState.Idle, rig.Share.State);
        Assert.Contains("stop", rig.Api.Calls);
    }

    [Fact]
    public async Task Started_rejected_by_server_stops_capture()
    {
        var rig = new Rig();
        rig.Api.StartedError = new ApiException(ApiErrorKind.Conflict, "Sharing was not approved, or has already ended", 409);
        rig.Request();
        await rig.Share.PollAsync();
        Assert.False(await rig.Share.ApproveAsync(RequestId));
        Assert.False(rig.Publisher.IsCapturing);
        Assert.Equal(ShareState.Idle, rig.Share.State);
    }

    [Fact]
    public async Task No_polling_while_sharing()
    {
        var rig = new Rig();
        await rig.StartSharingAsync();
        var before = rig.Api.Calls.Count(c => c == "pending");
        await rig.Share.PollAsync();
        Assert.Equal(before, rig.Api.Calls.Count(c => c == "pending"));
    }

    // ---- HTTP client ------------------------------------------------------------------------------------------

    [Fact]
    public async Task Api_uses_the_employee_endpoints_and_reads_the_publish_token()
    {
        var kit = new TestKit();
        kit.RespondLogin();
        await kit.Auth.LoginAsync("acme", "emp@acme.com", "pw", keepSignedIn: false);
        kit.Handler.Responder = r => r.Path switch
        {
            "/api/v1/screen-share/my/pending" => TestKit.Json(HttpStatusCode.OK,
                $$$"""{"configured":true,"server_time":"2026-11-04T09:00:00Z","request":{"id":"{{{RequestId}}}","status":"PENDING","requested_by_name":"admin@acme.com","requested_by_role":"ADMIN","requested_at":"2026-11-04T09:00:00Z","expires_at":"2026-11-04T09:02:00Z"}}"""),
            var p when p.EndsWith("/approve") => TestKit.Json(HttpStatusCode.OK,
                $$$"""{"url":"wss://x.livekit.cloud","token":"tok","room":"ss-1","expires_in":300,"request":{"id":"{{{RequestId}}}","employee_id":"{{{RequestId}}}","status":"APPROVED","requested_at":"2026-11-04T09:00:00Z","expires_at":"2026-11-04T09:02:00Z","responded_at":null,"started_at":null,"ended_at":null,"end_reason":null}}"""),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        };
        var api = new ScreenShareApi(kit.Api);
        var pending = await api.GetPendingAsync();
        Assert.Equal(RequestId, pending.Request!.Id);
        var token = await api.ApproveAsync(RequestId);
        Assert.Equal("tok", token.Token);
        Assert.Equal("APPROVED", token.Request.Status);
        Assert.Contains(kit.Handler.Seen, s => s.Method == HttpMethod.Post && s.Path == $"/api/v1/screen-share/my/{RequestId}/approve" && s.Authorization != null);
    }
}
