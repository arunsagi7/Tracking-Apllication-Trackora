using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Trackora.Core.Activity;
using Trackora.Infrastructure.Http;

namespace Trackora.Infrastructure.Activity;

/// <summary>
/// Events waiting for upload, saved to disk (encrypted for this Windows user with DPAPI) so a crash,
/// restart or long network outage loses nothing. Events older than 14 days are discarded.
/// </summary>
public sealed class FileActivityQueue : InMemoryActivityQueue
{
    public static readonly TimeSpan MaxAge = TimeSpan.FromDays(14);
    private readonly string _path;
    private readonly ILogger? _log;
    private readonly bool _encrypt;
    private readonly object _io = new();

    public FileActivityQueue(string path, ILogger? log = null, bool encrypt = true, int maxItems = 20_000) : base(maxItems)
    {
        _path = path; _log = log; _encrypt = encrypt;
        try
        {
            if (File.Exists(_path))
            {
                var bytes = File.ReadAllBytes(_path);
                if (_encrypt) bytes = ProtectedData.Unprotect(bytes, null, DataProtectionScope.CurrentUser);
                var items = JsonSerializer.Deserialize<List<ActivityEvent>>(bytes, JsonDefaults.Options) ?? new();
                var cutoff = DateTimeOffset.UtcNow - MaxAge;
                Load(items.Where(i => i.EndedAt >= cutoff));
            }
        }
        catch (Exception ex) when (ex is CryptographicException or JsonException or IOException)
        {
            _log?.LogWarning("Activity queue file could not be read ({Kind}); starting empty.", ex.GetType().Name);
        }
    }

    protected override void OnChanged()
    {
        try
        {
            var bytes = JsonSerializer.SerializeToUtf8Bytes(Snapshot(), JsonDefaults.Options);
            if (_encrypt) bytes = ProtectedData.Protect(bytes, null, DataProtectionScope.CurrentUser);
            lock (_io)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
                var tmp = _path + ".tmp";
                File.WriteAllBytes(tmp, bytes);
                File.Move(tmp, _path, overwrite: true);   // atomic replace: never a half-written queue
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or CryptographicException)
        {
            _log?.LogWarning("Activity queue could not be saved ({Kind}).", ex.GetType().Name);
        }
    }
}
