using System.Runtime.InteropServices;

namespace Trackora.Infrastructure.Recording;

/// <summary>
/// H.264 in an MP4 container with the encoder that is part of Windows (Media Foundation), written to memory.
/// Windows "N" editions need the free Media Feature Pack. COM methods are called through their vtable slots because the
/// video is written on the capture thread and finished on another one; the slot numbers follow mfobjects.h / mfreadwrite.h.
/// </summary>
public sealed unsafe class MediaFoundationVideoSink : IVideoSink
{
    private readonly int _width, _height;
    private readonly long _frameTicks;
    private IntPtr _stream, _byteStream, _writer;
    private uint _index;
    private bool _started, _finished;

    public MediaFoundationVideoSink(int width, int height, int fps, int bitrateKbps)
    {
        _width = width; _height = height; _frameTicks = TimeSpan.TicksPerSecond / fps;
        Check(MFStartup(0x00020070, 0), "MFStartup");
        _started = true;
        IntPtr attributes = default, output = default, input = default;
        try
        {
            Check(CreateStreamOnHGlobal(IntPtr.Zero, 1, out _stream), "CreateStreamOnHGlobal");
            Check(MFCreateMFByteStreamOnStream(_stream, out _byteStream), "MFCreateMFByteStreamOnStream");
            Check(MFCreateAttributes(out attributes, 1), "MFCreateAttributes");
            SetGuid(attributes, TranscodeContainerType, ContainerMpeg4);
            Check(MFCreateSinkWriterFromURL(null, _byteStream, attributes, out _writer), "MFCreateSinkWriterFromURL");

            output = VideoType(SubtypeH264, fps);
            SetUInt32(output, AvgBitrate, (uint)bitrateKbps * 1000);
            uint index;
            Check(((delegate* unmanaged[Stdcall]<IntPtr, IntPtr, uint*, int>)Slot(_writer, 3))(_writer, output, &index), "AddStream");
            _index = index;
            input = VideoType(SubtypeRgb32, fps);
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
            var size = (uint)(stride * _height);
            Check(MFCreateMemoryBuffer(size, out buffer), "MFCreateMemoryBuffer");
            byte* target;
            Check(((delegate* unmanaged[Stdcall]<IntPtr, byte**, uint*, uint*, int>)Slot(buffer, 3))(buffer, &target, null, null), "Lock");
            // RGB32 is stored bottom-up in Media Foundation; the captured frame is top-down.
            for (var y = 0; y < _height; y++)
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
        var seek = (delegate* unmanaged[Stdcall]<IntPtr, long, uint, ulong*, int>)Slot(_stream, 5);
        ulong length;
        Check(seek(_stream, 0, 2, &length), "Seek");       // STREAM_SEEK_END: the number of bytes written
        Check(seek(_stream, 0, 0, null), "Seek");
        var result = new byte[checked((int)length)];
        var read = (delegate* unmanaged[Stdcall]<IntPtr, byte*, uint, uint*, int>)Slot(_stream, 3);
        var done = 0;
        fixed (byte* p = result)
            while (done < result.Length)
            {
                uint count;
                Check(read(_stream, p + done, (uint)(result.Length - done), &count), "Read");
                if (count == 0) throw new EndOfStreamException();
                done += (int)count;
            }
        return result;
    }

    public void Dispose()
    {
        Release(ref _writer); Release(ref _byteStream); Release(ref _stream);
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
    [DllImport("ole32.dll")] private static extern int CreateStreamOnHGlobal(IntPtr global, int deleteOnRelease, out IntPtr stream);
}
