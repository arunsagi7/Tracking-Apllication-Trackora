using System;
using System.IO;

namespace Trackora.Desktop.Services
{
    /// <summary>
    /// Remembers, per person on this PC, which tasks (and their status) and which notifications the app has already
    /// shown, so each is announced exactly once, also after a restart. Holds only ids and statuses, no content.
    /// </summary>
    public static class TaskSnapshotStore
    {
        private static string PathFor(string employeeKey, string kind = "tasks") => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Trackora", $"{kind}-seen-{employeeKey}.txt");

        public static string? Load(string employeeKey, string kind = "tasks")
        {
            try { var p = PathFor(employeeKey, kind); return File.Exists(p) ? File.ReadAllText(p) : null; }
            catch (IOException) { return null; }
            catch (UnauthorizedAccessException) { return null; }
        }

        public static void Save(string employeeKey, string text, string kind = "tasks")
        {
            try
            {
                var p = PathFor(employeeKey, kind);
                Directory.CreateDirectory(Path.GetDirectoryName(p)!);
                File.WriteAllText(p, text);
            }
            catch (IOException) { /* best effort */ }
            catch (UnauthorizedAccessException) { }
        }
    }
}
