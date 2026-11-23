using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Trackora.Core.Activity;

namespace Trackora.Desktop.Services
{
    /// <summary>
    /// Reads the icon and product name built into the program file of a process (the same icon Windows shows
    /// in Task Manager). It opens the process only to ask for its program path, with the most limited access
    /// right; windows, titles, the screen and documents are never read.
    /// </summary>
    public sealed class WindowsAppIconProvider : IAppIconProvider
    {
        private const uint ProcessQueryLimitedInformation = 0x1000;
        private const int IconSize = 64;

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(uint access, bool inherit, uint processId);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder path, ref uint size);

        [DllImport("kernel32.dll")]
        private static extern bool CloseHandle(IntPtr handle);

        public AppIconData? GetIcon(long processId)
        {
            var path = ProgramPath(processId);
            if (path is null || !File.Exists(path)) return null;
            using var icon = System.Drawing.Icon.ExtractIcon(path, 0, IconSize);
            if (icon is null) return null;
            using var bitmap = icon.ToBitmap();
            using var png = new MemoryStream();
            bitmap.Save(png, System.Drawing.Imaging.ImageFormat.Png);
            return new AppIconData(ProductName(path), png.ToArray());
        }

        private static string? ProgramPath(long processId)
        {
            if (processId <= 0 || processId > uint.MaxValue) return null;
            var handle = OpenProcess(ProcessQueryLimitedInformation, false, (uint)processId);
            if (handle == IntPtr.Zero) return null;
            try
            {
                var buffer = new StringBuilder(1024);
                var size = (uint)buffer.Capacity;
                return QueryFullProcessImageName(handle, 0, buffer, ref size) ? buffer.ToString(0, (int)size) : null;
            }
            finally { CloseHandle(handle); }
        }

        private static string? ProductName(string path)
        {
            try
            {
                var info = FileVersionInfo.GetVersionInfo(path);
                var name = string.IsNullOrWhiteSpace(info.FileDescription) ? info.ProductName : info.FileDescription;
                return string.IsNullOrWhiteSpace(name) ? null : name.Trim();
            }
            catch (Exception) { return null; }
        }
    }
}
