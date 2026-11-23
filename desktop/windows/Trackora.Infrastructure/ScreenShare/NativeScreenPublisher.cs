using System.Runtime.InteropServices;
using Microsoft.Extensions.Logging;
using Trackora.Core.ScreenShare;
using Trackora.Infrastructure.ScreenShare.LiveKit;

namespace Trackora.Infrastructure.ScreenShare;

/// <summary>
/// Publishes the primary screen for a direct view: native Windows capture (<see cref="IScreenFrameSource"/>) pushed
/// into LiveKit's official native client (livekit_ffi). Only the short-lived publish token from the backend is used;
/// the token's grant allows publishing a screen-share track and nothing else. Nothing is recorded or stored.
/// </summary>
public sealed class NativeScreenPublisher : IDirectScreenPublisher
{
    public const double FramesPerSecond = 8;
    public const ulong MaxBitrate = 2_500_000;
    private static readonly TimeSpan ConnectTimeout = TimeSpan.FromSeconds(20);
    private static readonly TimeSpan PublishTimeout = TimeSpan.FromSeconds(15);

    // Field numbers of the LiveKit FFI protocol (room.proto, track.proto, video_frame.proto).
    private const int TrackSourceScreenShare = 3, VideoBufferBgra = 3, VideoSourceNative = 0, VideoRotation0 = 0;
    private const int RoomEvConnectionStateChanged = 21, RoomEvDisconnected = 22, RoomEvEos = 26;

    private readonly Func<IScreenFrameSource> _sourceFactory;
    private readonly ILogger<NativeScreenPublisher>? _log;
    private readonly object _gate = new();
    private Session? _session;
    private int _generation;

    public NativeScreenPublisher(Func<IScreenFrameSource> sourceFactory, ILogger<NativeScreenPublisher>? log = null)
    {
        _sourceFactory = sourceFactory; _log = log;
    }

    public event EventHandler<string>? Ended;
    public string? LastError { get; private set; }

    /// <summary>
    /// Only secure LiveKit addresses are accepted (wss://), plus ws:// to this computer for local development.
    /// A token is never sent anywhere else.
    /// </summary>
    public static bool IsAllowedUrl(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u)
        && (u.Scheme == "wss" || (u.Scheme == "ws" && (u.IsLoopback || u.Host == "localhost")))
        && string.IsNullOrEmpty(u.UserInfo);

    public async Task<bool> StartAsync(PublisherTokenDto token, Func<bool> indicatorVisible, CancellationToken ct = default)
    {
        await StopAsync();
        LastError = null;
        if (!IsAllowedUrl(token.Url)) { LastError = "The live-view server address is not a secure address."; return false; }
        if (!indicatorVisible()) { LastError = "The live-view notice is not visible."; return false; }

        int generation;
        lock (_gate) generation = ++_generation;
        var session = new Session();
        try
        {
            var ffi = LiveKitFfi.Instance;
            session.Ffi = ffi;
            ffi.RoomEvent += session.OnRoomEvent = (room, kind, ev) => OnRoomEvent(session, room, kind, ev);

            // 1. Connect to the room named in the token (publish-only grant).
            var connectId = ffi.NextAsyncId();
            var connect = await ffi.RequestAsync(new ProtoWriter().Message(LiveKitFfi.ReqConnect, c => c
                .String(1, token.Url).String(2, token.Token)
                // RoomOptions: no auto-subscribe, no adaptive stream / dynacast, and ONE peer connection: the token
                // is publish-only (canSubscribe=false), so a separate receiving connection would never come up.
                .Message(3, o => o.Bool(1, false).Bool(2, false).Bool(3, false).Bool(8, true))
                .UInt64(4, connectId)), connectId, ConnectTimeout, ct);
            if (connect.String(2) is { } connectError) { Fail(session, "Could not connect to the live-view server.", connectError); return false; }
            session.Room = connect.Path(3, 1, 1)?.UInt64(1) ?? 0;
            session.Participant = connect.Path(3, 2, 1)?.UInt64(1) ?? 0;
            if (session.Room == 0 || session.Participant == 0) { Fail(session, "The live-view server did not answer as expected.", "no room handle"); return false; }
            if (Superseded(generation)) { await Cleanup(session); return false; }

            // 2. Screen capture (native Windows API) and a LiveKit video source of the same size.
            session.Source = _sourceFactory();
            var w = (uint)session.Source.Width; var h = (uint)session.Source.Height;
            var src = ffi.Request(new ProtoWriter().Message(LiveKitFfi.ReqNewVideoSource, r => r
                .Enum(1, VideoSourceNative).Message(2, res => res.UInt32(1, w).UInt32(2, h)).Bool(3, true)));
            session.VideoSource = src.Path(LiveKitFfi.ReqNewVideoSource, 1, 1)?.UInt64(1) ?? 0;
            var track = ffi.Request(new ProtoWriter().Message(LiveKitFfi.ReqCreateVideoTrack, r => r
                .String(1, "screen").UInt64(2, session.VideoSource)));
            session.Track = track.Path(LiveKitFfi.ReqCreateVideoTrack, 1, 1)?.UInt64(1) ?? 0;
            if (session.VideoSource == 0 || session.Track == 0) { Fail(session, "The live view could not be prepared.", "no source/track handle"); return false; }

            // 3. Publish it as a screen share (the only kind of track the token allows).
            var publishId = ffi.NextAsyncId();
            var published = await ffi.RequestAsync(new ProtoWriter().Message(LiveKitFfi.ReqPublishTrack, p => p
                .UInt64(1, session.Participant).UInt64(2, session.Track)
                .Message(3, o => o.Message(1, e => e.UInt64(1, MaxBitrate).Double(2, FramesPerSecond))
                                  .Bool(6, false).Enum(7, TrackSourceScreenShare))
                .UInt64(4, publishId)), publishId, PublishTimeout, ct);
            if (published.String(2) is { } publishError) { Fail(session, "Your screen could not be published.", publishError); return false; }
            session.Publication = published.Path(3, 1)?.UInt64(1) ?? 0;
            if (Superseded(generation)) { await Cleanup(session); return false; }

            // 4. Capture: frames only while the notice is visible (enforced inside CaptureLoop).
            var videoSource = session.VideoSource;
            session.Loop = new CaptureLoop(session.Source, indicatorVisible,
                (ptr, width, height, ts) => PushFrame(ffi, videoSource, ptr, width, height, ts), FramesPerSecond);
            session.Loop.Ended += reason => RaiseEnded(session, reason);
            lock (_gate)
            {
                if (generation != _generation) { _ = Cleanup(session); return false; }
                _session = session;
            }
            session.Loop.Start();
            _log?.LogInformation("Direct live view publishing started ({Width}x{Height})", w, h);
            return true;
        }
        catch (DllNotFoundException ex)
        {
            Fail(session, "The live-view component (livekit_ffi.dll) is missing. Reinstall Trackora.", ex.Message);
        }
        catch (OperationCanceledException)
        {
            Fail(session, "The live-view server did not answer in time.", "timeout");
        }
        catch (Exception ex)
        {
            Fail(session, "The live view could not start.", ex.Message);
        }
        await Cleanup(session);
        return false;
    }

    public async Task StopAsync()
    {
        Session? session;
        lock (_gate) { session = _session; _session = null; _generation++; }
        if (session is not null) await Cleanup(session);
    }

    private bool Superseded(int generation) { lock (_gate) return generation != _generation; }

    private static unsafe void PushFrame(LiveKitFfi ffi, ulong source, IntPtr data, int width, int height, long timestampUs)
    {
        var stride = (uint)(width * 4);
        ffi.Request(new ProtoWriter().Message(LiveKitFfi.ReqCaptureVideoFrame, r => r
            .UInt64(1, source)
            .Message(2, b => b.Enum(1, VideoBufferBgra).UInt32(2, (uint)width).UInt32(3, (uint)height)
                              .UInt64(4, (ulong)data.ToInt64()).UInt32(6, stride))
            .Int64(3, timestampUs)
            .Enum(4, VideoRotation0)));
    }

    private void OnRoomEvent(Session session, ulong room, int kind, ProtoMessage ev)
    {
        if (room != session.Room || session.Room == 0) return;
        var gone = kind is RoomEvDisconnected or RoomEvEos
                   || (kind == RoomEvConnectionStateChanged && ev.UInt64(1) == 0);
        if (gone) RaiseEnded(session, "disconnected");
    }

    private void RaiseEnded(Session session, string reason)
    {
        lock (_gate) { if (_session != session) return; }
        if (Interlocked.Exchange(ref session.EndedRaised, 1) != 0) return;
        _log?.LogInformation("Direct live view publishing ended: {Reason}", reason);
        session.Loop?.Stop(); // stop capturing at once (no-op on the capture thread itself; it is already ending)
        Ended?.Invoke(this, reason);
    }

    private void Fail(Session session, string forEmployee, string detail)
    {
        LastError = forEmployee;
        _log?.LogWarning("Direct live view could not start: {Detail}", detail);
    }

    private static async Task Cleanup(Session s)
    {
        if (Interlocked.Exchange(ref s.CleanedUp, 1) != 0) return;
        s.Loop?.Stop(); // when this returns, no further frame is captured
        if (s.Ffi is { } ffi)
        {
            if (s.OnRoomEvent is not null) ffi.RoomEvent -= s.OnRoomEvent;
            if (s.Room != 0)
            {
                try
                {
                    var id = ffi.NextAsyncId();
                    await ffi.RequestAsync(new ProtoWriter().Message(LiveKitFfi.ReqDisconnect, d => d.UInt64(1, s.Room).UInt64(2, id)),
                        id, TimeSpan.FromSeconds(5), CancellationToken.None);
                }
                catch (Exception) { /* dropping the room handle below also leaves the room */ }
            }
            foreach (var h in new[] { s.Publication, s.Track, s.VideoSource, s.Participant, s.Room })
            {
                try { LiveKitFfi.DropHandle(h); } catch (Exception) { /* already released */ }
            }
        }
        s.Source?.Dispose();
    }

    private sealed class Session
    {
        public LiveKitFfi? Ffi;
        public Action<ulong, int, ProtoMessage>? OnRoomEvent;
        public ulong Room, Participant, VideoSource, Track, Publication;
        public IScreenFrameSource? Source;
        public CaptureLoop? Loop;
        public int EndedRaised, CleanedUp;
    }
}
