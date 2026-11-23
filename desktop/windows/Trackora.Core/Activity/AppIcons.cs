using Trackora.Core.Models;

namespace Trackora.Core.Activity;

/// <summary>The icon and product name built into an application's program file (application data, not the person's).</summary>
public sealed record AppIconData(string? DisplayName, byte[] Png);

/// <summary>
/// Reads the icon of the program a process runs. Only the program file's own icon and product name:
/// never windows, titles, the screen or any document.
/// </summary>
public interface IAppIconProvider { AppIconData? GetIcon(long processId); }

public sealed record AppIconDto(string AppName, string? DisplayName, string PngBase64);
public sealed record AppIconUploadDto(List<AppIconDto> Icons);
public sealed record RejectedIconDto(string AppName, string Reason);
public sealed record AppIconResultDto(int Stored, int AlreadyKnown, List<RejectedIconDto> Rejected);
public sealed record KnownAppIconsDto(List<string> AppNames);

public interface IAppIconApi
{
    Task<KnownAppIconsDto> GetKnownAppIconsAsync(CancellationToken ct = default);
    Task<AppIconResultDto> UploadAppIconsAsync(AppIconUploadDto request, CancellationToken ct = default);
}

/// <summary>
/// Sends each application's icon and product name to the server once, so the dashboard can show real icons.
/// It only learns about applications from the tracker, which records only during an authorized work session.
/// Applications the server already knows are skipped; a failed upload is retried on the next flush.
/// </summary>
public sealed class AppIconSync
{
    public const int BatchSize = 10;
    public const int MaxAttempts = 3;
    public const int MaxPngBytes = 24 * 1024;

    private readonly IAppIconProvider _provider;
    private readonly IAppIconApi _api;
    private readonly object _gate = new();
    private readonly HashSet<string> _done = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, (long Pid, string Name, int Attempts)> _pending = new(StringComparer.OrdinalIgnoreCase);
    private readonly SemaphoreSlim _one = new(1, 1);
    private bool _knownLoaded;

    public AppIconSync(IAppIconProvider provider, IAppIconApi api) { _provider = provider; _api = api; }

    public int Pending { get { lock (_gate) return _pending.Count; } }
    public int Sent { get; private set; }

    /// <summary>The tracker opened an application segment. Cheap: only remembers the process to look at later.</summary>
    public void Notice(ForegroundApp app)
    {
        if (string.IsNullOrWhiteSpace(app.Name)) return;
        lock (_gate)
        {
            if (_done.Contains(app.Name)) return;
            _pending[app.Name] = _pending.TryGetValue(app.Name, out var p)
                ? (app.ProcessId, p.Name, p.Attempts)                  // newest process of that program
                : (app.ProcessId, app.Name, 0);
        }
    }

    /// <summary>Sign-out: forget everything (the next user may belong to another organization).</summary>
    public void Reset()
    {
        lock (_gate) { _done.Clear(); _pending.Clear(); _knownLoaded = false; }
    }

    public async Task FlushAsync(CancellationToken ct = default)
    {
        if (!await _one.WaitAsync(0, ct).ConfigureAwait(false)) return;
        try
        {
            if (Pending == 0) return;
            if (!_knownLoaded)
            {
                var known = await _api.GetKnownAppIconsAsync(ct).ConfigureAwait(false);
                lock (_gate)
                {
                    foreach (var name in known.AppNames) { _done.Add(name); _pending.Remove(name); }
                    _knownLoaded = true;
                }
            }

            List<(long Pid, string Name, int Attempts)> batch;
            lock (_gate) batch = _pending.Values.Take(BatchSize).ToList();
            var icons = new List<AppIconDto>();
            foreach (var item in batch)
            {
                AppIconData? data = null;
                try { data = _provider.GetIcon(item.Pid); } catch (Exception) { /* process ended or access denied */ }
                if (data is null || data.Png.Length == 0 || data.Png.Length > MaxPngBytes)
                {
                    lock (_gate)
                    {
                        if (item.Attempts + 1 >= MaxAttempts) { _pending.Remove(item.Name); _done.Add(item.Name); }   // give up on it
                        else if (_pending.ContainsKey(item.Name)) _pending[item.Name] = (_pending[item.Name].Pid, item.Name, item.Attempts + 1);
                    }
                    continue;
                }
                var display = string.IsNullOrWhiteSpace(data.DisplayName) ? null : data.DisplayName.Trim();
                if (display is { Length: > 120 }) display = display[..120];
                icons.Add(new AppIconDto(item.Name, display, Convert.ToBase64String(data.Png)));
            }
            if (icons.Count == 0) return;

            await _api.UploadAppIconsAsync(new AppIconUploadDto(icons), ct).ConfigureAwait(false);
            lock (_gate)
            {
                // stored, already known or rejected: the answer is final for these applications
                foreach (var i in icons) { _pending.Remove(i.AppName); _done.Add(i.AppName); }
            }
            Sent += icons.Count;
        }
        catch (ApiException) { /* offline or not allowed right now: try again on the next flush */ }
        finally { _one.Release(); }
    }
}
