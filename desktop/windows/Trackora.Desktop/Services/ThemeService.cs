using System;
using System.IO;

namespace Trackora.Desktop.Services
{
    /// <summary>
    /// The employee's look for the desktop window: Light (white glass) or Dark. The colour itself follows the work
    /// state (blue while working, red on a break), as in the design. Only a look: it never changes what is recorded.
    /// Remembered per Windows user in %LOCALAPPDATA%\Trackora, together with the last chosen break length.
    /// </summary>
    public static class ThemeService
    {
        public const string Light = "Light";
        public const string Dark = "Dark";

        private static string Folder => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Trackora");

        public static string LoadAppearance() => Read("theme.txt") == Dark ? Dark : Light;
        public static void SaveAppearance(string value) => Write("theme.txt", value == Dark ? Dark : Light);

        public static int LoadBreakPlan() => int.TryParse(Read("break-plan.txt"), out var m) ? m : 0;
        public static void SaveBreakPlan(int minutes) => Write("break-plan.txt", minutes.ToString());

        private static string? Read(string name)
        {
            try { var p = Path.Combine(Folder, name); return File.Exists(p) ? File.ReadAllText(p).Trim() : null; }
            catch (IOException) { return null; }
            catch (UnauthorizedAccessException) { return null; }
        }

        private static void Write(string name, string value)
        {
            try { Directory.CreateDirectory(Folder); File.WriteAllText(Path.Combine(Folder, name), value); }
            catch (IOException) { /* best effort */ }
            catch (UnauthorizedAccessException) { }
        }
    }
}
