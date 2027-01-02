using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Trackora.Core.Recording;
using Trackora.Infrastructure.Http;

namespace Trackora.Infrastructure.Recording;

/// <summary>
/// Segments waiting for upload, one file each, encrypted for this Windows user (DPAPI), so an outage or a restart loses
/// nothing. The oldest are dropped when they take more than <c>maxBytes</c>, and all after 7 days.
/// </summary>
public sealed class FileRecordingQueue : IRecordingQueue
{
    public static readonly TimeSpan MaxAge = TimeSpan.FromDays(7);
    private sealed record Meta(Guid ClientId, Guid EmployeeId, Guid WorkSessionId, DateTimeOffset StartedAt, DateTimeOffset EndedAt);

    private readonly string _directory;
    private readonly long _maxBytes;
    private readonly bool _encrypt;
    private readonly ILogger? _log;
    private readonly object _gate = new();

    public FileRecordingQueue(string directory, ILogger? log = null, long maxBytes = 1L << 30, bool encrypt = true)
    {
        _directory = directory; _log = log; _maxBytes = maxBytes; _encrypt = encrypt;
    }

    // File name: start time (sorts oldest first) _ employee _ client id. Names hold no personal data.
    private static string NameOf(Meta m) => $"{m.StartedAt.UtcTicks:D19}_{m.EmployeeId:N}_{m.ClientId:N}.seg";

    private List<FileInfo> Files() => Directory.Exists(_directory)
        ? new DirectoryInfo(_directory).GetFiles("*.seg").OrderBy(f => f.Name, StringComparer.Ordinal).ToList() : new();

    public void Add(RecordedSegment s)
    {
        var meta = new Meta(s.ClientId, s.EmployeeId, s.WorkSessionId, s.StartedAt, s.EndedAt);
        var header = JsonSerializer.SerializeToUtf8Bytes(meta, JsonDefaults.Options);
        var bytes = new byte[4 + header.Length + s.Video.Length];
        BinaryPrimitives.WriteInt32LittleEndian(bytes, header.Length);
        header.CopyTo(bytes, 4);
        s.Video.CopyTo(bytes, 4 + header.Length);
        if (_encrypt) bytes = ProtectedData.Protect(bytes, null, DataProtectionScope.CurrentUser);
        lock (_gate)
        {
            Directory.CreateDirectory(_directory);
            var path = Path.Combine(_directory, NameOf(meta));
            File.WriteAllBytes(path + ".tmp", bytes);
            File.Move(path + ".tmp", path, overwrite: true);
            var files = Files();
            var total = files.Sum(f => f.Length);
            foreach (var old in files.Take(files.Count - 1))
            {
                if (total <= _maxBytes) break;
                total -= old.Length;
                _log?.LogWarning("Recording queue is full; the oldest waiting segment is dropped");
                Delete(old);
            }
        }
    }

    public RecordedSegment? Peek(Guid employeeId)
    {
        lock (_gate)
        {
            foreach (var file in Files())
            {
                if (file.LastWriteTimeUtc < DateTime.UtcNow - MaxAge) { Delete(file); continue; }
                if (!file.Name.Contains($"_{employeeId:N}_", StringComparison.Ordinal)) continue;
                try
                {
                    var bytes = File.ReadAllBytes(file.FullName);
                    if (_encrypt) bytes = ProtectedData.Unprotect(bytes, null, DataProtectionScope.CurrentUser);
                    var length = BinaryPrimitives.ReadInt32LittleEndian(bytes);
                    var m = JsonSerializer.Deserialize<Meta>(bytes.AsSpan(4, length), JsonDefaults.Options)!;
                    return new RecordedSegment(m.ClientId, m.EmployeeId, m.WorkSessionId, m.StartedAt, m.EndedAt, bytes[(4 + length)..]);
                }
                catch (Exception ex) when (ex is CryptographicException or JsonException or ArgumentException)
                {
                    _log?.LogWarning("A waiting recording could not be read ({Kind}) and is deleted", ex.GetType().Name);
                    Delete(file);
                }
                catch (IOException) { return null; }
            }
            return null;
        }
    }

    public void Remove(Guid clientId)
    {
        lock (_gate)
            foreach (var file in Files().Where(f => f.Name.EndsWith($"_{clientId:N}.seg", StringComparison.Ordinal))) Delete(file);
    }

    private static void Delete(FileInfo file)
    {
        try { file.Delete(); } catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { /* next time */ }
    }
}
