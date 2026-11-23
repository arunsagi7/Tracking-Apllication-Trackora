using System.Collections.Concurrent;
using System.Runtime.InteropServices;

namespace Trackora.Infrastructure.ScreenShare.LiveKit;

/// <summary>
/// Thin bridge to LiveKit's official native client library (livekit_ffi, from github.com/livekit/rust-sdks).
/// Requests and events are protobuf messages; this class only moves bytes and matches callbacks to requests.
/// It never sees a LiveKit API key or secret: it only connects with the short-lived token issued by the backend.
/// </summary>
internal sealed class LiveKitFfi
{
    private const string Lib = "livekit_ffi";

    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private delegate void EventCallback(IntPtr data, UIntPtr len);

    [DllImport(Lib, CallingConvention = CallingConvention.Cdecl)]
    private static extern void livekit_ffi_initialize(EventCallback cb, [MarshalAs(UnmanagedType.I1)] bool captureLogs,
        [MarshalAs(UnmanagedType.LPUTF8Str)] string sdk, [MarshalAs(UnmanagedType.LPUTF8Str)] string sdkVersion);

    [DllImport(Lib, CallingConvention = CallingConvention.Cdecl)]
    private static extern unsafe ulong livekit_ffi_request(byte* data, UIntPtr len, out IntPtr resPtr, out UIntPtr resLen);

    [DllImport(Lib, CallingConvention = CallingConvention.Cdecl)]
    [return: MarshalAs(UnmanagedType.I1)]
    private static extern bool livekit_ffi_drop_handle(ulong handle);

    // FfiRequest / FfiResponse / FfiEvent field numbers (livekit-ffi protocol/ffi.proto).
    internal const int ReqConnect = 3, ReqDisconnect = 4, ReqPublishTrack = 5, ReqUnpublishTrack = 6;
    internal const int ReqCreateVideoTrack = 15, ReqNewVideoSource = 21, ReqCaptureVideoFrame = 22;
    internal const int EvRoomEvent = 1, EvConnect = 5, EvDisconnect = 7, EvPublishTrack = 9, EvUnpublishTrack = 10, EvPanic = 20;

    private static readonly Lazy<LiveKitFfi> _instance = new(() => new LiveKitFfi(), LazyThreadSafetyMode.ExecutionAndPublication);
    public static LiveKitFfi Instance => _instance.Value;

    private readonly EventCallback _callback; // kept alive for the lifetime of the process
    private readonly ConcurrentDictionary<ulong, TaskCompletionSource<ProtoMessage>> _pending = new();
    private long _nextAsyncId = 1L << 48; // our own ids, far from the library's counter

    /// <summary>Room events: (room handle, RoomEvent field number, the event message).</summary>
    public event Action<ulong, int, ProtoMessage>? RoomEvent;
    /// <summary>The native library reported a panic: every room must be treated as gone.</summary>
    public event Action<string>? Panicked;

    private LiveKitFfi()
    {
        _callback = OnEvent;
        livekit_ffi_initialize(_callback, false, "trackora-desktop", "1.0");
    }

    public ulong NextAsyncId() => (ulong)Interlocked.Increment(ref _nextAsyncId);

    /// <summary>Send a request. Returns the FfiResponse (the response buffer is released before returning).</summary>
    public unsafe ProtoMessage Request(ProtoWriter request)
    {
        var bytes = request.ToArray();
        IntPtr resPtr; UIntPtr resLen;
        ulong handle;
        fixed (byte* p = bytes) handle = livekit_ffi_request(p, (UIntPtr)bytes.Length, out resPtr, out resLen);
        if (handle == 0) throw new LiveKitException("The LiveKit library rejected the request.");
        try
        {
            var len = checked((int)resLen.ToUInt64());
            return ProtoMessage.Parse(new ReadOnlySpan<byte>((void*)resPtr, len));
        }
        finally { livekit_ffi_drop_handle(handle); }
    }

    /// <summary>Send an async request whose callback carries <paramref name="asyncId"/> (registered before sending).</summary>
    public async Task<ProtoMessage> RequestAsync(ProtoWriter request, ulong asyncId, TimeSpan timeout, CancellationToken ct)
    {
        var tcs = new TaskCompletionSource<ProtoMessage>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pending[asyncId] = tcs;
        try
        {
            Request(request);
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(timeout);
            using (cts.Token.Register(() => tcs.TrySetCanceled()))
                return await tcs.Task.ConfigureAwait(false);
        }
        finally { _pending.TryRemove(asyncId, out _); }
    }

    public static void DropHandle(ulong handle)
    {
        if (handle != 0) livekit_ffi_drop_handle(handle);
    }

    private void OnEvent(IntPtr data, UIntPtr len)
    {
        try
        {
            ProtoMessage ev;
            unsafe { ev = ProtoMessage.Parse(new ReadOnlySpan<byte>((void*)data, checked((int)len.ToUInt64()))); }
            foreach (var field in new[] { EvConnect, EvDisconnect, EvPublishTrack, EvUnpublishTrack })
            {
                if (ev.Message(field) is not { } cb) continue;
                if (_pending.TryRemove(cb.UInt64(1), out var tcs)) tcs.TrySetResult(cb);
                return;
            }
            if (ev.Message(EvRoomEvent) is { } room)
            {
                var roomHandle = room.UInt64(1);
                for (var f = 2; f <= 40; f++)
                    if (room.Has(f)) { RoomEvent?.Invoke(roomHandle, f, room.Message(f) ?? room); break; }
                return;
            }
            if (ev.Message(EvPanic) is { } panic)
            {
                var msg = panic.String(1) ?? "LiveKit library panic";
                foreach (var p in _pending.Values) p.TrySetException(new LiveKitException(msg));
                Panicked?.Invoke(msg);
            }
        }
        catch
        {
            // Never let an exception cross back into native code.
        }
    }
}

public sealed class LiveKitException : Exception
{
    public LiveKitException(string message) : base(message) { }
}
