using System;
using System.Threading;
using System.Runtime.InteropServices;
using System.Windows.Automation;
using Microsoft.Extensions.Logging;
using Trackora.Core.Activity;

namespace Trackora.Desktop.Services;

/// <summary>
/// Reads the website domain of the active tab of Chrome, Edge, Brave, Opera or Firefox through Windows UI
/// Automation (the accessibility interface screen readers use). Disclosed in the monitoring policy.
///
/// Privacy rules enforced here:
/// <list type="bullet">
/// <item>Only the address bar is read: never the page, its title or any other text.</item>
/// <item>The value is reduced to a bare domain immediately (<see cref="WebDomain.Normalize"/>); the full address
/// is never stored, queued, logged or sent.</item>
/// <item>While the address bar has keyboard focus the employee may be typing a search, so nothing is read.</item>
/// <item>Nothing is read unless the tracker asks, which it does only while website tracking is allowed.</item>
/// </list>
///
/// UI Automation calls cross into the browser process and can be slow, so they run on a background thread.
/// <see cref="GetDomain"/> never blocks: it returns the last domain read for that browser window, if recent.
/// </summary>
public sealed class BrowserDomainReader : IBrowserDomainProvider, IDisposable
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(1.5);
    private static readonly TimeSpan MaxAge = TimeSpan.FromSeconds(10);

    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    private readonly ILogger<BrowserDomainReader> _log;
    private readonly AutoResetEvent _wake = new(false);
    private readonly Thread _worker;
    private readonly object _gate = new();
    private volatile bool _disposed;

    private long _wantedPid;                        // the browser the tracker currently asks about
    private DateTime _wantedUntilUtc;               // stop polling soon after the tracker stops asking
    private BrowserApps.Family _wantedFamily;
    private (long Pid, string? Domain, DateTime AtUtc)? _last;

    private IntPtr _cachedWindow;                   // the address bar of the last browser window, found once
    private AutomationElement? _cachedBar;

    public BrowserDomainReader(ILogger<BrowserDomainReader> log)
    {
        _log = log;
        _worker = new Thread(Run) { IsBackground = true, Name = "Trackora browser domain reader" };
        _worker.SetApartmentState(ApartmentState.MTA);
        _worker.Start();
    }

    public string? GetDomain(ForegroundApp app)
    {
        var family = BrowserApps.Of(app.Name);
        if (family == BrowserApps.Family.None) return null;
        lock (_gate)
        {
            var changed = _wantedPid != app.ProcessId;
            _wantedPid = app.ProcessId;
            _wantedFamily = family;
            _wantedUntilUtc = DateTime.UtcNow.AddSeconds(5);
            if (changed) _wake.Set();
            return _last is { } l && l.Pid == app.ProcessId && DateTime.UtcNow - l.AtUtc <= MaxAge ? l.Domain : null;
        }
    }

    private void Run()
    {
        while (!_disposed)
        {
            _wake.WaitOne(PollInterval);
            if (_disposed) return;
            long pid; BrowserApps.Family family;
            lock (_gate)
            {
                if (DateTime.UtcNow > _wantedUntilUtc) { _last = null; continue; }   // tracker stopped asking
                pid = _wantedPid; family = _wantedFamily;
            }
            try
            {
                var read = ReadOnce(pid, family, out var skipped);
                if (skipped) continue;                         // address bar is being edited: keep the last value
                lock (_gate) _last = (pid, read, DateTime.UtcNow);
            }
            catch (Exception ex) when (ex is ElementNotAvailableException or COMException or InvalidOperationException
                                           or TimeoutException or ArgumentException)
            {
                ForgetBar();
                lock (_gate) _last = (pid, null, DateTime.UtcNow);
                _log.LogDebug("Browser address bar not readable ({Error})", ex.GetType().Name);   // never the value
            }
        }
    }

    /// <summary>Reads the foreground browser window's address bar and returns only its domain.</summary>
    private string? ReadOnce(long pid, BrowserApps.Family family, out bool skipped)
    {
        skipped = false;
        var hwnd = GetForegroundWindow();
        if (hwnd == IntPtr.Zero || GetWindowThreadProcessId(hwnd, out var fgPid) == 0 || fgPid != pid) return null;

        var bar = FindBar(hwnd, family);
        if (bar is null) return null;
        if (bar.Current.HasKeyboardFocus) { skipped = true; return null; }   // employee is typing: read nothing
        if (!bar.TryGetCurrentPattern(ValuePattern.Pattern, out var p) || p is not ValuePattern value) return null;
        return WebDomain.Normalize(value.Current.Value);                     // the full address never leaves here
    }

    private AutomationElement? FindBar(IntPtr hwnd, BrowserApps.Family family)
    {
        if (hwnd == _cachedWindow && _cachedBar is not null) return _cachedBar;
        ForgetBar();
        var window = AutomationElement.FromHandle(hwnd);
        var editable = new AndCondition(
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit),
            new PropertyCondition(AutomationElement.IsValuePatternAvailableProperty, true));
        var bar = family == BrowserApps.Family.Firefox
            // Firefox names its address field "urlbar-input".
            ? window.FindFirst(TreeScope.Descendants, new AndCondition(editable,
                  new PropertyCondition(AutomationElement.AutomationIdProperty, "urlbar-input")))
            // Chromium browsers (Chrome, Edge, Brave, Opera): the address bar is the first editable field in the
            // browser's own toolbar, before any web content.
            : window.FindFirst(TreeScope.Descendants, editable);
        _cachedWindow = hwnd; _cachedBar = bar;
        return bar;
    }

    private void ForgetBar() { _cachedWindow = IntPtr.Zero; _cachedBar = null; }

    public void Dispose()
    {
        _disposed = true;
        _wake.Set();
    }
}
