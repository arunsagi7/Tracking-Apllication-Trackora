using System.Diagnostics;
using System.Runtime.InteropServices;
using Trackora.Core.Activity;

namespace Trackora.Infrastructure.Windows;

/// <summary>
/// Foreground application via GetForegroundWindow + GetWindowThreadProcessId. Only the process name and id
/// are read. Window titles, text and contents are never requested.
/// </summary>
public sealed class WindowsForegroundAppProvider : IForegroundAppProvider
{
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    public ForegroundApp? GetForegroundApp()
    {
        try
        {
            var hwnd = GetForegroundWindow();
            if (hwnd == IntPtr.Zero) return null;                 // e.g. locked screen or desktop switch
            if (GetWindowThreadProcessId(hwnd, out var pid) == 0 || pid == 0) return null;
            using var p = Process.GetProcessById((int)pid);
            return new ForegroundApp(pid, p.ProcessName);
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            return null;                                          // process ended or access denied
        }
    }
}

/// <summary>Idle time from GetLastInputInfo: only "how long ago", never what was typed or clicked.</summary>
public sealed class WindowsIdleTimeProvider : IIdleTimeProvider
{
    [StructLayout(LayoutKind.Sequential)]
    private struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }

    [DllImport("user32.dll")] private static extern bool GetLastInputInfo(ref LASTINPUTINFO info);

    public TimeSpan GetIdleTime()
    {
        var info = new LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf<LASTINPUTINFO>() };
        if (!GetLastInputInfo(ref info)) return TimeSpan.Zero;
        var elapsed = unchecked((uint)Environment.TickCount - info.dwTime);   // wraps correctly after ~49 days
        return TimeSpan.FromMilliseconds(elapsed);
    }
}
