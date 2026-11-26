using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Extensions.Logging;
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

/// <summary>
/// Idle time that ignores bare mouse movement: only a click, scroll or key press counts as activity.
/// A low-level mouse hook (WH_MOUSE_LL) tells a <see cref="MeaningfulInputClock"/> about mouse moves vs.
/// clicks/scrolls; keyboard activity is inferred from GetLastInputInfo so the keyboard is never hooked and
/// no keystroke is ever read. The hook reads only the message TYPE, never coordinates or wheel deltas.
/// </summary>
public sealed class WindowsMeaningfulInputProvider : IIdleTimeProvider, IDisposable
{
    private const int WH_MOUSE_LL = 14;
    private const int WM_QUIT = 0x0012;
    private const int WM_MOUSEMOVE = 0x0200;
    private const int WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202;
    private const int WM_RBUTTONDOWN = 0x0204, WM_RBUTTONUP = 0x0205;
    private const int WM_MBUTTONDOWN = 0x0207, WM_MBUTTONUP = 0x0208;
    private const int WM_XBUTTONDOWN = 0x020B, WM_XBUTTONUP = 0x020C;
    private const int WM_MOUSEWHEEL = 0x020A, WM_MOUSEHWHEEL = 0x020E;

    [StructLayout(LayoutKind.Sequential)]
    private struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG { public IntPtr Hwnd; public uint Message; public IntPtr WParam; public IntPtr LParam; public uint Time; public int X; public int Y; }

    private delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")] private static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
    [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetWindowsHookExW(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);
    [DllImport("user32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool UnhookWindowsHookEx(IntPtr hhk);
    [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr GetModuleHandleW(string? lpModuleName);
    [DllImport("user32.dll")] private static extern int GetMessageW(out MSG lpMsg, IntPtr hWnd, uint min, uint max);
    [DllImport("user32.dll")] private static extern bool TranslateMessage(ref MSG lpMsg);
    [DllImport("user32.dll")] private static extern IntPtr DispatchMessageW(ref MSG lpMsg);
    [DllImport("user32.dll")] private static extern bool PostThreadMessageW(uint threadId, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();

    private readonly MeaningfulInputClock _clock = new();
    private readonly ILogger? _log;
    private readonly HookProc _proc;          // kept in a field so the GC does not collect the delegate
    private readonly Thread _thread;
    private IntPtr _hook;
    private uint _threadId;
    private volatile bool _running = true;

    public WindowsMeaningfulInputProvider(ILogger? log = null)
    {
        _log = log;
        _proc = HookCallback;
        _thread = new Thread(Run) { IsBackground = true, Name = "TrackoraInputHook" };
        _thread.Start();
    }

    private void Run()
    {
        _threadId = GetCurrentThreadId();
        _hook = SetWindowsHookExW(WH_MOUSE_LL, _proc, GetModuleHandleW(null), 0);
        if (_hook == IntPtr.Zero)
            _log?.LogError("Mouse activity hook failed to install (Win32 error {Error}). Bare cursor movement will keep counting as activity.", Marshal.GetLastWin32Error());
        else
            _log?.LogInformation("Mouse activity hook installed: cursor movement alone no longer counts as activity.");
        // A low-level hook needs a message pump on the installing thread.
        while (_running && GetMessageW(out var msg, IntPtr.Zero, 0, 0) > 0)
        {
            TranslateMessage(ref msg);
            DispatchMessageW(ref msg);
        }
        if (_hook != IntPtr.Zero) { UnhookWindowsHookEx(_hook); _hook = IntPtr.Zero; }
    }

    private IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            var tick = unchecked((uint)Environment.TickCount);
            switch ((int)wParam)
            {
                case WM_MOUSEMOVE:
                    _clock.OnMouseMove(tick);
                    break;
                case WM_LBUTTONDOWN: case WM_LBUTTONUP:
                case WM_RBUTTONDOWN: case WM_RBUTTONUP:
                case WM_MBUTTONDOWN: case WM_MBUTTONUP:
                case WM_XBUTTONDOWN: case WM_XBUTTONUP:
                case WM_MOUSEWHEEL: case WM_MOUSEHWHEEL:
                    _clock.OnMeaningfulMouse(tick);
                    break;
            }
        }
        return CallNextHookEx(_hook, nCode, wParam, lParam);
    }

    public TimeSpan GetIdleTime()
    {
        var info = new LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf<LASTINPUTINFO>() };
        if (!GetLastInputInfo(ref info)) return TimeSpan.Zero;
        return _clock.IdleSince(info.dwTime, unchecked((uint)Environment.TickCount));
    }

    public void Dispose()
    {
        _running = false;
        if (_threadId != 0) PostThreadMessageW(_threadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
        try { _thread.Join(TimeSpan.FromSeconds(1)); } catch (Exception) { /* best effort */ }
    }
}
