namespace Trackora.Core.Recording;

/// <summary>GET /recordings/my-status: may the screen be recorded now, and how?</summary>
public sealed record RecordingStatusDto(bool Allowed, string Reason, Guid? WorkSessionId, int SegmentSeconds, int Fps,
    int BitrateKbps, int MaxWidth, DateTimeOffset ServerTime);

public sealed record RecordingTicketRequestDto(Guid ClientId, Guid WorkSessionId, DateTimeOffset StartedAt,
    DateTimeOffset EndedAt, long SizeBytes);

/// <summary>A key and an upload address for ONE segment. UploadUrl is null on a development server without cloud storage.</summary>
public sealed record RecordingTicketDto(Guid Id, string ObjectKey, string KeyBase64, string? UploadUrl, bool AlreadyUploaded);

public sealed record RecordingContentDto(string ContentBase64);

/// <summary>A finished piece of video waiting for upload.</summary>
public sealed record RecordedSegment(Guid ClientId, Guid EmployeeId, Guid WorkSessionId, DateTimeOffset StartedAt,
    DateTimeOffset EndedAt, byte[] Video);

public interface IRecordingApi
{
    Task<RecordingStatusDto> GetStatusAsync(CancellationToken ct = default);
    Task<RecordingTicketDto> CreateTicketAsync(RecordingTicketRequestDto request, CancellationToken ct = default);
    /// <summary>Sends the encrypted video to the storage address of the ticket.</summary>
    Task UploadAsync(RecordingTicketDto ticket, byte[] encrypted, CancellationToken ct = default);
    Task CompleteAsync(Guid recordingId, CancellationToken ct = default);
}

/// <summary>The "Recording" badge. The screen is captured only while it is really visible to the employee.</summary>
public interface IRecordingIndicator
{
    bool IsVisibleToEmployee { get; }
    bool Show();
    void Close();
}

/// <summary>One segment being recorded.</summary>
public interface ISegmentRecording
{
    /// <summary>Time from the start to the last captured frame.</summary>
    TimeSpan Captured { get; }
    /// <summary>Set when the capture ended by itself (badge hidden, screen not available, encoder failure).</summary>
    string? EndedReason { get; }
    /// <summary>Returns at once from any thread; no later frame is kept.</summary>
    void StopCapture();
    /// <summary>Finishes the video. Null when nothing usable was captured.</summary>
    Task<byte[]?> FinishAsync();
}

public interface ISegmentRecorder
{
    /// <summary>Null when the screen or the encoder is not available.</summary>
    ISegmentRecording? Start(RecordingStatusDto options, Func<bool> indicatorVisible);
}

public interface IRecordingQueue
{
    void Add(RecordedSegment segment);
    /// <summary>The oldest waiting segment of this employee.</summary>
    RecordedSegment? Peek(Guid employeeId);
    void Remove(Guid clientId);
}
