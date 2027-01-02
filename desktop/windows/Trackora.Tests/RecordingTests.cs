using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using Trackora.Core.Activity;
using Trackora.Core.Models;
using Trackora.Core.Recording;
using Trackora.Core.Session;
using Trackora.Infrastructure.Recording;
using Trackora.Infrastructure.ScreenShare;

namespace Trackora.Tests;

/// <summary>Work-session screen recording: when it may run, when it must stop, and what is sent where.</summary>
public class RecordingTests
{
    private static readonly Guid Emp = Guid.Parse("33333333-3333-3333-3333-333333333333");
    private static readonly Guid Ws = Guid.Parse("44444444-4444-4444-4444-444444444444");
    private static readonly string Key = Convert.ToBase64String(new byte[32]);

    private sealed class Clock : ITimeSource { public DateTimeOffset UtcNow { get; set; } = new(2027, 1, 4, 9, 0, 0, TimeSpan.Zero); }

    private sealed class FakeSegment : ISegmentRecording
    {
        public TimeSpan Captured { get; set; } = TimeSpan.FromMinutes(1);
        public string? EndedReason { get; set; }
        public bool Stopped;
        public void StopCapture() => Stopped = true;
        public Task<byte[]?> FinishAsync() => Task.FromResult<byte[]?>(Encoding.ASCII.GetBytes("video"));
    }

    private sealed class FakeRecorder : ISegmentRecorder
    {
        public List<FakeSegment> Started { get; } = new();
        public ISegmentRecording? Start(RecordingStatusDto options, Func<bool> visible)
        {
            Started.Add(new FakeSegment());
            return Started[^1];
        }
    }

    private sealed class FakeBadge : IRecordingIndicator
    {
        public bool CanShow = true, Visible;
        public bool IsVisibleToEmployee => Visible;
        public bool Show() => Visible = CanShow;
        public void Close() => Visible = false;
    }

    private sealed class MemoryQueue : IRecordingQueue
    {
        public List<RecordedSegment> Items { get; } = new();
        public void Add(RecordedSegment s) => Items.Add(s);
        public RecordedSegment? Peek(Guid employee) => Items.Where(i => i.EmployeeId == employee).MinBy(i => i.StartedAt);
        public void Remove(Guid id) => Items.RemoveAll(i => i.ClientId == id);
    }

    private sealed class FakeApi : IRecordingApi
    {
        public Func<RecordingStatusDto> Status = () => Answer();
        public Func<RecordingTicketRequestDto, RecordingTicketDto> Ticket = r => new(r.ClientId, "recordings/x.bin", Key, "https://s/x", false);
        public Exception? UploadError;
        public int StatusCalls;
        public List<byte[]> Uploaded { get; } = new();
        public List<Guid> Completed { get; } = new();
        public Task<RecordingStatusDto> GetStatusAsync(CancellationToken ct) { StatusCalls++; return Task.FromResult(Status()); }
        public Task<RecordingTicketDto> CreateTicketAsync(RecordingTicketRequestDto r, CancellationToken ct) => Task.FromResult(Ticket(r));
        public Task UploadAsync(RecordingTicketDto t, byte[] data, CancellationToken ct)
        { if (UploadError is not null) throw UploadError; Uploaded.Add(data); return Task.CompletedTask; }
        public Task CompleteAsync(Guid id, CancellationToken ct) { Completed.Add(id); return Task.CompletedTask; }
    }

    private static RecordingStatusDto Answer(bool allowed = true, string reason = "OK") =>
        new(allowed, reason, Ws, 300, 5, 300, 1280, default);

    private static MyStatus Work(WorkState state) => new(state, default, "UTC", null, null, null, null, 0, 0, null, null,
        new AllowedActions(false, false, false, false));

    private sealed class Rig
    {
        public readonly SessionState Session = new();
        public readonly FakeApi Api = new();
        public readonly FakeRecorder Recorder = new();
        public readonly FakeBadge Badge = new();
        public readonly MemoryQueue Queue = new();
        public readonly Clock Time = new();
        public readonly RecordingCoordinator Coordinator;

        public Rig(bool working = true)
        {
            Coordinator = new(Session, Api, Recorder, Badge, Queue, Time, a => a());
            if (!working) return;
            Session.SignedIn(new CurrentUser(Guid.NewGuid(), Guid.NewGuid(), "e@x", "EMPLOYEE", true, new(Guid.NewGuid(), "o", "o"), Emp, null));
            Session.SetStatus(Work(WorkState.Working));
        }

        public async Task After(double seconds) { Time.UtcNow += TimeSpan.FromSeconds(seconds); await Coordinator.TickAsync(); }
    }

    [Fact]
    public async Task Nothing_is_recorded_signed_out_or_before_clock_in()
    {
        var rig = new Rig(working: false);
        await rig.After(20);
        rig.Session.SignedIn(new CurrentUser(Guid.NewGuid(), Guid.NewGuid(), "e@x", "EMPLOYEE", true, new(Guid.NewGuid(), "o", "o"), Emp, null));
        rig.Session.SetStatus(Work(WorkState.NotClockedIn));
        await rig.After(20);
        Assert.Empty(rig.Recorder.Started);
        Assert.Equal(0, rig.Api.StatusCalls);
        Assert.False(rig.Badge.Visible);
    }

    [Fact]
    public async Task Records_only_when_the_server_allows_it_and_the_badge_is_visible()
    {
        var rig = new Rig();
        rig.Api.Status = () => Answer(false, "POLICY_NOT_ACCEPTED");
        await rig.After(0);
        Assert.Empty(rig.Recorder.Started);
        rig.Api.Status = () => Answer();
        rig.Badge.CanShow = false;
        await rig.After(11);
        Assert.Empty(rig.Recorder.Started);
        rig.Badge.CanShow = true;
        await rig.After(16);
        Assert.Single(rig.Recorder.Started);
        Assert.True(rig.Badge.Visible);
    }

    [Fact]
    public async Task A_long_session_is_cut_into_segments_without_a_gap()
    {
        var rig = new Rig();
        await rig.After(0);
        var start = rig.Time.UtcNow;
        rig.Recorder.Started[0].Captured = TimeSpan.FromSeconds(299.8);
        await rig.After(300);
        Assert.Equal(2, rig.Recorder.Started.Count);
        Assert.True(rig.Recorder.Started[0].Stopped);
        var s = Assert.Single(rig.Queue.Items);
        Assert.Equal(start, s.StartedAt);
        Assert.Equal(start + TimeSpan.FromSeconds(299.8), s.EndedAt);
        Assert.Equal(Ws, s.WorkSessionId);
        Assert.True(rig.Badge.Visible);
    }

    [Theory]
    [InlineData(WorkState.OnBreak)]
    [InlineData(WorkState.ClockedOut)]
    public async Task A_break_or_clock_out_stops_at_once_and_keeps_what_was_recorded_before(WorkState state)
    {
        var rig = new Rig();
        await rig.After(0);
        rig.Session.SetStatus(Work(state));   // no tick and no server answer needed
        Assert.True(rig.Recorder.Started[0].Stopped);
        Assert.False(rig.Coordinator.IsRecording);
        Assert.False(rig.Badge.Visible);
        Assert.Single(rig.Queue.Items);
        await rig.After(60);
        Assert.Single(rig.Recorder.Started);
        rig.Session.SetStatus(Work(WorkState.Working));
        await rig.After(1);
        Assert.Equal(2, rig.Recorder.Started.Count);
    }

    [Fact]
    public async Task Sign_out_stops_at_once()
    {
        var rig = new Rig();
        await rig.After(0);
        rig.Session.Clear();
        Assert.True(rig.Recorder.Started[0].Stopped);
        Assert.False(rig.Badge.Visible);
        Assert.Equal(Emp, Assert.Single(rig.Queue.Items).EmployeeId);
    }

    [Fact]
    public async Task A_break_started_on_the_web_discards_the_running_segment()
    {
        var rig = new Rig();
        await rig.After(0);
        rig.Api.Status = () => Answer(false, "ON_BREAK");
        await rig.After(11);
        Assert.True(rig.Recorder.Started[0].Stopped);
        Assert.Empty(rig.Queue.Items);
        Assert.False(rig.Badge.Visible);
    }

    [Fact]
    public async Task Without_the_server_it_goes_on_for_ten_minutes_only()
    {
        var rig = new Rig();
        await rig.After(0);
        rig.Api.Status = () => throw new ApiException(ApiErrorKind.Network, "down");
        await rig.After(200);
        Assert.True(rig.Coordinator.IsRecording);
        await rig.After(500);
        Assert.False(rig.Coordinator.IsRecording);
        Assert.Single(rig.Queue.Items);
    }

    [Fact]
    public async Task When_the_capture_ends_by_itself_it_starts_again_later()
    {
        var rig = new Rig();
        await rig.After(0);
        rig.Recorder.Started[0].EndedReason = "capture_failed";   // for example the locked screen
        await rig.After(2);
        Assert.Single(rig.Queue.Items);
        await rig.After(5);
        Assert.Single(rig.Recorder.Started);
        await rig.After(11);
        Assert.Equal(2, rig.Recorder.Started.Count);
    }

    [Fact]
    public async Task Upload_sends_only_encrypted_video_and_then_forgets_it()
    {
        var rig = new Rig();
        rig.Queue.Add(new RecordedSegment(Guid.NewGuid(), Emp, Ws, rig.Time.UtcNow, rig.Time.UtcNow.AddMinutes(5), Encoding.ASCII.GetBytes("secret frames")));
        await rig.Coordinator.UploadAsync();
        var sent = Assert.Single(rig.Api.Uploaded);
        Assert.DoesNotContain("secret", Encoding.ASCII.GetString(sent));
        Assert.Single(rig.Api.Completed);
        Assert.Empty(rig.Queue.Items);
        var plain = new byte[sent.Length - RecordingCrypto.Overhead];
        using var aes = new AesGcm(new byte[32], 16);
        aes.Decrypt(sent.AsSpan(0, 12), sent.AsSpan(12, plain.Length), sent.AsSpan(12 + plain.Length), plain, Encoding.UTF8.GetBytes("recordings/x.bin"));
        Assert.Equal("secret frames", Encoding.ASCII.GetString(plain));
    }

    [Fact]
    public async Task A_failed_upload_is_kept_and_tried_later_but_a_refused_one_is_deleted()
    {
        var rig = new Rig();
        rig.Queue.Add(new RecordedSegment(Guid.NewGuid(), Emp, Ws, rig.Time.UtcNow, rig.Time.UtcNow.AddMinutes(5), new byte[9]));
        rig.Api.UploadError = new ApiException(ApiErrorKind.Network, "down");
        await rig.Coordinator.UploadAsync();
        rig.Api.UploadError = null;
        await rig.Coordinator.UploadAsync();
        Assert.Single(rig.Queue.Items);                    // waits before it tries again
        rig.Time.UtcNow += TimeSpan.FromSeconds(31);
        await rig.Coordinator.UploadAsync();
        Assert.Empty(rig.Queue.Items);

        rig.Queue.Add(new RecordedSegment(Guid.NewGuid(), Emp, Ws, rig.Time.UtcNow, rig.Time.UtcNow.AddMinutes(5), new byte[9]));
        rig.Api.Ticket = _ => throw new ApiException(ApiErrorKind.Validation, "overlaps a break");
        await rig.Coordinator.UploadAsync();
        Assert.Empty(rig.Queue.Items);
        Assert.Single(rig.Api.Uploaded);
    }

    [Fact]
    public void The_queue_survives_a_restart_keeps_order_and_is_limited()
    {
        var dir = Path.Combine(Path.GetTempPath(), "trackora-" + Guid.NewGuid().ToString("N"));
        try
        {
            var now = DateTimeOffset.UtcNow;
            RecordedSegment Make(int minute, Guid employee) => new(Guid.NewGuid(), employee, Ws, now.AddMinutes(minute), now.AddMinutes(minute + 5), new byte[1000]);
            var queue = new FileRecordingQueue(dir, maxBytes: 3000, encrypt: false);
            var late = Make(10, Emp); var early = Make(5, Emp);
            queue.Add(late); queue.Add(early);
            var again = new FileRecordingQueue(dir, maxBytes: 3000, encrypt: false);
            var first = again.Peek(Emp)!;
            Assert.Equal(early.ClientId, first.ClientId);
            Assert.Equal(early.StartedAt, first.StartedAt);
            Assert.Equal(1000, first.Video.Length);
            Assert.Null(again.Peek(Guid.NewGuid()));
            again.Add(Make(15, Emp));                       // over the limit: the oldest goes
            Assert.Equal(late.ClientId, again.Peek(Emp)!.ClientId);
            again.Remove(late.ClientId);
            Assert.NotEqual(late.ClientId, again.Peek(Emp)!.ClientId);
        }
        finally { Directory.Delete(dir, true); }
    }

    private sealed class Frames : IScreenFrameSource
    {
        private readonly IntPtr _p = Marshal.AllocHGlobal(16);
        public int Width => 2; public int Height => 2;
        public int Count; public bool Disposed;
        public IntPtr CaptureFrame() { Count++; return _p; }
        public void Dispose() => Disposed = true;
    }

    private sealed class Sink : IVideoSink
    {
        public int Written; public bool Disposed, Broken;
        public void Write(IntPtr frame, TimeSpan at) { if (Broken) throw new InvalidOperationException("no encoder"); Written++; }
        public byte[] Finish() => new byte[] { 1, 2, 3 };
        public void Dispose() => Disposed = true;
    }

    [Fact]
    public async Task The_recorder_captures_only_while_the_badge_is_visible()
    {
        var frames = new Frames(); var sink = new Sink(); var visible = false;
        var segment = new SegmentRecorder(_ => frames, (_, _, _) => sink).Start(Answer() with { Fps = 15 }, () => visible)!;
        await Task.Delay(300);
        Assert.Equal(0, frames.Count);
        visible = true;
        await Task.Delay(500);
        Assert.True(sink.Written > 2);
        segment.StopCapture();
        await Task.Delay(100);
        var at = sink.Written;
        await Task.Delay(200);
        Assert.Equal(at, sink.Written);
        Assert.Equal(3, (await segment.FinishAsync())!.Length);
        Assert.True(frames.Disposed && sink.Disposed && segment.Captured > TimeSpan.Zero);
    }

    [Fact]
    public async Task A_missing_encoder_never_crashes_the_app()
    {
        var segment = new SegmentRecorder(_ => new Frames(), (_, _, _) => new Sink { Broken = true }).Start(Answer(), () => true)!;
        await Task.Delay(300);
        Assert.Equal("encoder_failed: no encoder", segment.EndedReason);
        Assert.Null(await segment.FinishAsync());
        Assert.Null(new SegmentRecorder(_ => throw new InvalidOperationException("no screen"), (_, _, _) => new Sink()).Start(Answer(), () => true));
    }

    [Fact]
    public async Task The_storage_never_receives_the_sign_in_and_must_be_secure()
    {
        var kit = new TestKit();
        var storage = new FakeHandler { Responder = _ => new HttpResponseMessage(HttpStatusCode.OK) };
        var api = new RecordingApi(kit.Api, new HttpClient(storage));
        await api.UploadAsync(new(Guid.NewGuid(), "k", Key, "https://s3.example.com/b/k?sig=1", false), new byte[] { 1 });
        var seen = Assert.Single(storage.Seen);
        Assert.Equal(HttpMethod.Put, seen.Method);
        Assert.Null(seen.Authorization);
        Assert.Empty(kit.Handler.Seen);
        await Assert.ThrowsAsync<ApiException>(() => api.UploadAsync(new(Guid.NewGuid(), "k", Key, "http://s3.example.com/b/k", false), new byte[] { 1 }));
        storage.Responder = _ => new HttpResponseMessage(HttpStatusCode.Forbidden);
        var ex = await Assert.ThrowsAsync<ApiException>(() => api.UploadAsync(new(Guid.NewGuid(), "k", Key, "https://s3.example.com/b/k", false), new byte[] { 1 }));
        Assert.Equal(ApiErrorKind.Unavailable, ex.Kind);   // kept and tried again
    }
}
