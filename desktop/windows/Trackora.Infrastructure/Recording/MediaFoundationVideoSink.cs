using System.Runtime.InteropServices;

namespace Trackora.Infrastructure.Recording;

/// <summary>Where the finished video is collected. Only <see cref="Memory"/> is used for recordings; the others are for the self-test.</summary>
public enum VideoTarget { Memory, ShellMemory }

/// <summary>
/// H.264 in an MP4 container with the encoder that is part of Windows (Media Foundation), written to memory.
/// Windows "N" editions need the free Media Feature Pack. COM methods are called through their vtable slots because the
/// video is written on the capture thread and finished on another one; the slot numbers follow mfobjects.h / mfreadwrite.h.
/// </summary>
public sealed unsafe class MediaFoundationVideoSink : IVideoSink
{
    private readonly int _width, _height;
    private readonly long _frameTicks;
    private IntPtr _memory, _clone, _byteStream, _writer;
    private uint _index;
    private readonly bool _nv12;
    private bool _started, _finished;

    /// <param name="nv12">Convert the picture to NV12 here instead of letting Windows convert RGB32.</param>
    public MediaFoundationVideoSink(int width, int height, int fps, int bitrateKbps, bool nv12 = false, VideoTarget target = VideoTarget.Memory)
    {
        _nv12 = nv12;
        _width = width; _height = height; _frameTicks = TimeSpan.TicksPerSecond / fps;
        Check(MFStartup(0x00020070, 0), "MFStartup");
        _started = true;
        IntPtr attributes = default, output = default, input = default;
        try
        {
            OpenTarget(target);
            Check(MFCreateAttributes(out attributes, 1), "MFCreateAttributes");
            SetGuid(attributes, TranscodeContainerType, ContainerMpeg4);
            Check(MFCreateSinkWriterFromURL(null, _byteStream, attributes, out _writer), "MFCreateSinkWriterFromURL");

            output = VideoType(SubtypeH264, fps);
            SetUInt32(output, AvgBitrate, (uint)bitrateKbps * 1000);
            uint index;
            Check(((delegate* unmanaged[Stdcall]<IntPtr, IntPtr, uint*, int>)Slot(_writer, 3))(_writer, output, &index), "AddStream");
            _index = index;
            input = VideoType(nv12 ? SubtypeNv12 : SubtypeRgb32, fps);
            Check(((delegate* unmanaged[Stdcall]<IntPtr, uint, IntPtr, IntPtr, int>)Slot(_writer, 4))(_writer, _index, input, IntPtr.Zero), "SetInputMediaType");
            Check(((delegate* unmanaged[Stdcall]<IntPtr, int>)Slot(_writer, 5))(_writer), "BeginWriting");
        }
        catch { Dispose(); throw; }
        finally { Release(ref attributes); Release(ref output); Release(ref input); }
    }

    public void Write(IntPtr frame, TimeSpan at)
    {
        IntPtr buffer = default, sample = default;
        try
        {
            var stride = _width * 4;
            var size = (uint)(_nv12 ? _width * _height * 3 / 2 : stride * _height);
            Check(MFCreateMemoryBuffer(size, out buffer), "MFCreateMemoryBuffer");
            byte* target;
            Check(((delegate* unmanaged[Stdcall]<IntPtr, byte**, uint*, uint*, int>)Slot(buffer, 3))(buffer, &target, null, null), "Lock");
            // RGB32 is stored bottom-up in Media Foundation; the captured frame is top-down.
            if (_nv12) ToNv12((byte*)frame, target);
            else for (var y = 0; y < _height; y++)
                Buffer.MemoryCopy((byte*)frame + (long)y * stride, target + (long)(_height - 1 - y) * stride, stride, stride);
            Check(((delegate* unmanaged[Stdcall]<IntPtr, int>)Slot(buffer, 4))(buffer), "Unlock");
            Check(((delegate* unmanaged[Stdcall]<IntPtr, uint, int>)Slot(buffer, 6))(buffer, size), "SetCurrentLength");

            Check(MFCreateSample(out sample), "MFCreateSample");
            Check(((delegate* unmanaged[Stdcall]<IntPtr, IntPtr, int>)Slot(sample, 42))(sample, buffer), "AddBuffer");
            Check(((delegate* unmanaged[Stdcall]<IntPtr, long, int>)Slot(sample, 36))(sample, at.Ticks), "SetSampleTime");
            Check(((delegate* unmanaged[Stdcall]<IntPtr, long, int>)Slot(sample, 38))(sample, _frameTicks), "SetSampleDuration");
            Check(((delegate* unmanaged[Stdcall]<IntPtr, uint, IntPtr, int>)Slot(_writer, 6))(_writer, _index, sample), "WriteSample");
        }
        finally { Release(ref sample); Release(ref buffer); }
    }

    public byte[] Finish()
    {
        if (_finished) throw new InvalidOperationException("The video is already finished.");
        _finished = true;
        Check(((delegate* unmanaged[Stdcall]<IntPtr, int>)Slot(_writer, 11))(_writer), "Finalize");
        // Windows closes the byte stream with the writer, so the video is read from the memory behind it. The clone shares
        // the same memory and stays readable even if the original was closed too.
        Release(ref _writer);
        Exception? failure = null;
        foreach (var source in new[] { _memory, _clone })
        {
            if (source == IntPtr.Zero) continue;
            try { return ReadAll(source); }
            catch (Exception ex) when (ex is InvalidOperationException) { failure ??= ex; }
        }
        throw failure ?? new InvalidOperationException("Windows video encoder: the finished video could not be read.");
    }

    private byte[] ReadAll(IntPtr source)
    {
        var stream = IntPtr.Zero;
        try
        {
            if (_clone == IntPtr.Zero) { stream = source; Marshal.AddRef(stream); }   // already a COM stream
            else
            {
                var id = new Guid("0000000c-0000-0000-c000-000000000046");            // IStream
                Check(CreateStreamOverRandomAccessStream(source, &id, out stream), "CreateStreamOverRandomAccessStream");
            }
            Check(((delegate* unmanaged[Stdcall]<IntPtr, long, uint, ulong*, int>)Slot(stream, 5))(stream, 0, 0, null), "Seek");
            var read = (delegate* unmanaged[Stdcall]<IntPtr, byte*, uint, uint*, int>)Slot(stream, 3);
            using var video = new MemoryStream();
            var chunk = new byte[1 << 20];
            fixed (byte* p = chunk)
                while (true)
                {
                    uint count;
                    Check(read(stream, p, (uint)chunk.Length, &count), "Read");
                    if (count == 0) break;
                    video.Write(chunk, 0, (int)count);
                }
            var result = video.ToArray();
            if (result.Length < 12 || result[4] != 'f' || result[5] != 't' || result[6] != 'y' || result[7] != 'p')
                throw new InvalidOperationException($"Windows video encoder: the result is not an MP4 file ({result.Length} bytes).");
            return result;
        }
        finally { Release(ref stream); }
    }

    private void OpenTarget(VideoTarget target)
    {
        if (target == VideoTarget.ShellMemory)
        {
            _memory = SHCreateMemStream(IntPtr.Zero, 0);
            if (_memory == IntPtr.Zero) throw new InvalidOperationException("Windows video encoder: SHCreateMemStream failed.");
            Check(MFCreateMFByteStreamOnStream(_memory, out _byteStream), "MFCreateMFByteStreamOnStream");
            return;
        }
        // The stream from CreateStreamOnHGlobal is refused by the MP4 writer (BeginWriting: 0x80070057); this one is made for it.
        const string name = "Windows.Storage.Streams.InMemoryRandomAccessStream";
        Check(WindowsCreateString(name, (uint)name.Length, out var id), "WindowsCreateString");
        try { Check(RoActivateInstance(id, out _memory), "RoActivateInstance"); }
        finally { WindowsDeleteString(id); }
        var randomAccess = new Guid("905a0fe1-bc53-11df-8c49-001e4fc686da");
        Check(Marshal.QueryInterface(_memory, in randomAccess, out var access), "IRandomAccessStream");
        try
        {
            IntPtr clone;
            Check(((delegate* unmanaged[Stdcall]<IntPtr, IntPtr*, int>)Slot(access, 12))(access, &clone), "CloneStream");
            _clone = clone;
        }
        finally { Release(ref access); }
        Check(MFCreateMFByteStreamOnStreamEx(_memory, out _byteStream), "MFCreateMFByteStreamOnStreamEx");
    }

    /// <summary>BGRA (top-down) to NV12, BT.601 limited range: a full-size brightness plane, then half-size colour pairs.</summary>
    private void ToNv12(byte* bgra, byte* target)
    {
        var stride = _width * 4;
        var uv = target + _width * _height;
        for (var y = 0; y < _height; y++)
        {
            var p = bgra + (long)y * stride;
            var luma = target + (long)y * _width;
            for (var x = 0; x < _width; x++, p += 4)
                luma[x] = (byte)(((66 * p[2] + 129 * p[1] + 25 * p[0] + 128) >> 8) + 16);
            if ((y & 1) != 0) continue;
            p = bgra + (long)y * stride;
            var q = p + stride;
            for (var x = 0; x < _width; x += 2, p += 8, q += 8, uv += 2)
            {
                int b = (p[0] + p[4] + q[0] + q[4] + 2) >> 2, g = (p[1] + p[5] + q[1] + q[5] + 2) >> 2, r = (p[2] + p[6] + q[2] + q[6] + 2) >> 2;
                uv[0] = (byte)(((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128);
                uv[1] = (byte)(((112 * r - 94 * g - 18 * b + 128) >> 8) + 128);
            }
        }
    }

    /// <summary>Self-test: encodes a few generated pictures with every variant and says which step fails where.</summary>
    public static string Diagnose(int width, int height, int fps, int bitrateKbps)
    {
        var lines = new List<string> { $"{Environment.OSVersion.Version}, {width}x{height}" };
        var picture = Marshal.AllocHGlobal(width * height * 4);
        new Span<byte>((void*)picture, width * height * 4).Fill(0x80);
        try
        {
            foreach (var target in Enum.GetValues<VideoTarget>())
                foreach (var nv12 in new[] { false, true })
                {
                    string result;
                    try
                    {
                        using var sink = new MediaFoundationVideoSink(width, height, fps, bitrateKbps, nv12, target);
                        for (var i = 0; i < 10; i++) sink.Write(picture, TimeSpan.FromSeconds((double)i / fps));
                        result = $"OK, {sink.Finish().Length} bytes";
                    }
                    catch (Exception ex) { result = ex.Message; }
                    lines.Add($"{target} {(nv12 ? "NV12" : "RGB32")}: {result}");
                }
        }
        finally { Marshal.FreeHGlobal(picture); }
        return string.Join("\n", lines);
    }

    public void Dispose()
    {
        Release(ref _writer); Release(ref _byteStream); Release(ref _clone); Release(ref _memory);
        if (_started) { _started = false; MFShutdown(); }
    }

    private IntPtr VideoType(Guid subtype, int fps)
    {
        Check(MFCreateMediaType(out var type), "MFCreateMediaType");
        SetGuid(type, MajorType, MajorVideo);
        SetGuid(type, Subtype, subtype);
        SetUInt32(type, InterlaceMode, 2); // progressive
        SetUInt64(type, FrameSize, ((ulong)(uint)_width << 32) | (uint)_height);
        SetUInt64(type, FrameRate, ((ulong)(uint)fps << 32) | 1);
        SetUInt64(type, PixelAspect, (1UL << 32) | 1);
        return type;
    }

    private static void* Slot(IntPtr com, int index) => (*(void***)com)[index];

    private static void SetUInt32(IntPtr a, Guid key, uint value) =>
        Check(((delegate* unmanaged[Stdcall]<IntPtr, Guid*, uint, int>)Slot(a, 21))(a, &key, value), "SetUINT32");
    private static void SetUInt64(IntPtr a, Guid key, ulong value) =>
        Check(((delegate* unmanaged[Stdcall]<IntPtr, Guid*, ulong, int>)Slot(a, 22))(a, &key, value), "SetUINT64");
    private static void SetGuid(IntPtr a, Guid key, Guid value) =>
        Check(((delegate* unmanaged[Stdcall]<IntPtr, Guid*, Guid*, int>)Slot(a, 24))(a, &key, &value), "SetGUID");

    private static void Release(ref IntPtr com)
    {
        if (com == IntPtr.Zero) return;
        Marshal.Release(com);
        com = IntPtr.Zero;
    }

    private static void Check(int hr, string step)
    {
        if (hr < 0) throw new InvalidOperationException($"Windows video encoder: {step} failed (0x{hr:X8}).");
    }

    private static readonly Guid
        MajorType = new("48eba18e-f8c9-4687-bf11-0a74c9f96a8f"), Subtype = new("f7e34c9a-42e8-4714-b74b-cb29d72c35e5"),
        AvgBitrate = new("20332624-fb0d-4d9e-bd0d-cbf6786c102e"), InterlaceMode = new("e2724bb8-e676-4806-b4b2-a8d6efb44ccd"),
        FrameSize = new("1652c33d-d6b2-4012-b834-72030849a37d"), FrameRate = new("c459a2e8-3d2c-4e44-b132-fee5156c7bb0"),
        PixelAspect = new("c6376a1e-8d0a-4027-be45-6d9a0ad39bb6"), MajorVideo = new("73646976-0000-0010-8000-00aa00389b71"),
        SubtypeH264 = new("34363248-0000-0010-8000-00aa00389b71"), SubtypeRgb32 = new("00000016-0000-0010-8000-00aa00389b71"),
        SubtypeNv12 = new("3231564e-0000-0010-8000-00aa00389b71"),
        TranscodeContainerType = new("150ff23f-4abc-478b-ac4f-e1916fba1cca"), ContainerMpeg4 = new("dc6cd05d-b9d0-40ef-bd35-fa622c1ab28a");

    [DllImport("mfplat.dll")] private static extern int MFStartup(uint version, uint flags);
    [DllImport("mfplat.dll")] private static extern int MFShutdown();
    [DllImport("mfplat.dll")] private static extern int MFCreateMediaType(out IntPtr type);
    [DllImport("mfplat.dll")] private static extern int MFCreateAttributes(out IntPtr attributes, uint initialSize);
    [DllImport("mfplat.dll")] private static extern int MFCreateSample(out IntPtr sample);
    [DllImport("mfplat.dll")] private static extern int MFCreateMemoryBuffer(uint maxLength, out IntPtr buffer);
    [DllImport("mfplat.dll")] private static extern int MFCreateMFByteStreamOnStream(IntPtr stream, out IntPtr byteStream);
    [DllImport("mfreadwrite.dll", CharSet = CharSet.Unicode)]
    private static extern int MFCreateSinkWriterFromURL(string? url, IntPtr byteStream, IntPtr attributes, out IntPtr writer);
    [DllImport("mfplat.dll")] private static extern int MFCreateMFByteStreamOnStreamEx(IntPtr stream, out IntPtr byteStream);
    [DllImport("shcore.dll")] private static extern int CreateStreamOverRandomAccessStream(IntPtr stream, Guid* interfaceId, out IntPtr result);
    [DllImport("shlwapi.dll")] private static extern IntPtr SHCreateMemStream(IntPtr initial, uint length);
    [DllImport("combase.dll")] private static extern int RoActivateInstance(IntPtr classId, out IntPtr instance);
    [DllImport("combase.dll", CharSet = CharSet.Unicode)] private static extern int WindowsCreateString(string source, uint length, out IntPtr text);
    [DllImport("combase.dll")] private static extern int WindowsDeleteString(IntPtr text);
}
