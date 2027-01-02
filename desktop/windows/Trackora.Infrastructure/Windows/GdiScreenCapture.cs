using System.Runtime.InteropServices;
using Trackora.Infrastructure.ScreenShare;

namespace Trackora.Infrastructure.Windows;

/// <summary>
/// Captures the primary screen with the standard Windows GDI API (BitBlt into a DIB section), including the mouse
/// pointer. Wider screens are scaled down to <see cref="MaxWidth"/>. Only used while a direct view or a disclosed
/// session recording runs and its notice is visible; nothing is written to disk here.
/// </summary>
public sealed class GdiScreenCapture : IScreenFrameSource
{
    public const int MaxWidth = 1920;

    private readonly int _srcX, _srcY, _srcW, _srcH;
    private IntPtr _screenDc, _memDc, _bitmap, _oldBitmap, _bits;

    public GdiScreenCapture(int maxWidth = MaxWidth)
    {
        if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException("Screen capture needs Windows.");
        var dc = GetDC(IntPtr.Zero);
        if (dc == IntPtr.Zero) throw new InvalidOperationException("No screen device context.");
        _srcX = 0; _srcY = 0;
        // Physical pixels of the primary screen, whatever the display scaling (the app is DPI aware).
        _srcW = GetDeviceCaps(dc, DESKTOPHORZRES);
        _srcH = GetDeviceCaps(dc, DESKTOPVERTRES);
        ReleaseDC(IntPtr.Zero, dc);
        if (_srcW <= 0 || _srcH <= 0) { _srcW = GetSystemMetrics(SM_CXSCREEN); _srcH = GetSystemMetrics(SM_CYSCREEN); }
        if (_srcW <= 0 || _srcH <= 0) throw new InvalidOperationException("No primary screen.");

        var scale = _srcW > maxWidth ? (double)maxWidth / _srcW : 1.0;
        Width = Math.Max(2, (int)(_srcW * scale) & ~1);   // even sizes for the video encoder
        Height = Math.Max(2, (int)(_srcH * scale) & ~1);
    }

    /// <summary>GDI objects are created on the capture thread, at the first frame.</summary>
    private bool EnsureReady()
    {
        if (_bits != IntPtr.Zero) return true;
        if (_disposed) return false;
        _screenDc = GetDC(IntPtr.Zero);
        if (_screenDc == IntPtr.Zero) return false;
        _memDc = CreateCompatibleDC(_screenDc);
        var bmi = new BITMAPINFO
        {
            biSize = Marshal.SizeOf<BITMAPINFO>(), biWidth = Width, biHeight = -Height, // negative: top-down rows
            biPlanes = 1, biBitCount = 32, biCompression = 0,
        };
        _bitmap = _memDc == IntPtr.Zero ? IntPtr.Zero : CreateDIBSection(_memDc, ref bmi, 0, out _bits, IntPtr.Zero, 0);
        if (_memDc == IntPtr.Zero || _bitmap == IntPtr.Zero || _bits == IntPtr.Zero)
        {
            Release();
            return false;
        }
        _oldBitmap = SelectObject(_memDc, _bitmap);
        SetStretchBltMode(_memDc, HALFTONE);
        return true;
    }

    public int Width { get; }
    public int Height { get; }

    public IntPtr CaptureFrame()
    {
        if (!EnsureReady()) return IntPtr.Zero;
        var ok = Width == _srcW && Height == _srcH
            ? BitBlt(_memDc, 0, 0, Width, Height, _screenDc, _srcX, _srcY, SRCCOPY | CAPTUREBLT)
            : StretchBlt(_memDc, 0, 0, Width, Height, _screenDc, _srcX, _srcY, _srcW, _srcH, SRCCOPY | CAPTUREBLT);
        if (!ok) return IntPtr.Zero;
        DrawCursor();
        GdiFlush();
        return _bits;
    }

    private void DrawCursor()
    {
        var ci = new CURSORINFO { cbSize = Marshal.SizeOf<CURSORINFO>() };
        if (!GetCursorInfo(ref ci) || (ci.flags & CURSOR_SHOWING) == 0 || ci.hCursor == IntPtr.Zero) return;
        if (!GetIconInfo(ci.hCursor, out var info)) return;
        try
        {
            var sx = (double)Width / _srcW; var sy = (double)Height / _srcH;
            var x = (int)((ci.ptScreenPos.X - info.xHotspot - _srcX) * sx);
            var y = (int)((ci.ptScreenPos.Y - info.yHotspot - _srcY) * sy);
            DrawIconEx(_memDc, x, y, ci.hCursor, 0, 0, 0, IntPtr.Zero, DI_NORMAL);
        }
        finally
        {
            if (info.hbmMask != IntPtr.Zero) DeleteObject(info.hbmMask);
            if (info.hbmColor != IntPtr.Zero) DeleteObject(info.hbmColor);
        }
    }

    private bool _disposed;

    /// <summary>Called after the capture loop has stopped.</summary>
    public void Dispose()
    {
        _disposed = true;
        Release();
    }

    private void Release()
    {
        if (_memDc != IntPtr.Zero && _oldBitmap != IntPtr.Zero) SelectObject(_memDc, _oldBitmap);
        if (_bitmap != IntPtr.Zero) DeleteObject(_bitmap);
        if (_memDc != IntPtr.Zero) DeleteDC(_memDc);
        if (_screenDc != IntPtr.Zero) ReleaseDC(IntPtr.Zero, _screenDc);
        _bitmap = _memDc = _screenDc = _oldBitmap = _bits = IntPtr.Zero;
    }

    private const int SRCCOPY = 0x00CC0020, CAPTUREBLT = 0x40000000, HALFTONE = 4;
    private const int DESKTOPVERTRES = 117, DESKTOPHORZRES = 118, SM_CXSCREEN = 0, SM_CYSCREEN = 1;
    private const int CURSOR_SHOWING = 1, DI_NORMAL = 3;

    [StructLayout(LayoutKind.Sequential)]
    private struct BITMAPINFO
    {
        public int biSize, biWidth, biHeight;
        public short biPlanes, biBitCount;
        public int biCompression, biSizeImage, biXPelsPerMeter, biYPelsPerMeter, biClrUsed, biClrImportant;
        public int bmiColors;
    }

    [StructLayout(LayoutKind.Sequential)] private struct POINT { public int X, Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct CURSORINFO { public int cbSize, flags; public IntPtr hCursor; public POINT ptScreenPos; }

    [StructLayout(LayoutKind.Sequential)]
    private struct ICONINFO { [MarshalAs(UnmanagedType.Bool)] public bool fIcon; public int xHotspot, yHotspot; public IntPtr hbmMask, hbmColor; }

    [DllImport("user32.dll")] private static extern IntPtr GetDC(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern int ReleaseDC(IntPtr hwnd, IntPtr hdc);
    [DllImport("user32.dll")] private static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool GetCursorInfo(ref CURSORINFO info);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool GetIconInfo(IntPtr icon, out ICONINFO info);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DrawIconEx(IntPtr hdc, int x, int y, IntPtr icon, int cx, int cy, int step, IntPtr brush, int flags);
    [DllImport("gdi32.dll")] private static extern int GetDeviceCaps(IntPtr hdc, int index);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateCompatibleDC(IntPtr hdc);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateDIBSection(IntPtr hdc, ref BITMAPINFO bmi, uint usage, out IntPtr bits, IntPtr section, uint offset);
    [DllImport("gdi32.dll")] private static extern IntPtr SelectObject(IntPtr hdc, IntPtr obj);
    [DllImport("gdi32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool DeleteDC(IntPtr hdc);
    [DllImport("gdi32.dll")] private static extern int SetStretchBltMode(IntPtr hdc, int mode);
    [DllImport("gdi32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool GdiFlush();
    [DllImport("gdi32.dll")] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool BitBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, int rop);
    [DllImport("gdi32.dll")] [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool StretchBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, int sw, int sh, int rop);
}
