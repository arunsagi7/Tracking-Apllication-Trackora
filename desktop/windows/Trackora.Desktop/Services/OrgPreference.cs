using System;
using System.IO;

namespace Trackora.Desktop.Services
{
    /// <summary>Remembers only the organization slug (not a secret) between runs.</summary>
    public static class OrgPreference
    {
        private static string FilePath => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Trackora", "organization.txt");

        public static string? Load()
        {
            try { return File.Exists(FilePath) ? File.ReadAllText(FilePath).Trim() : null; }
            catch (IOException) { return null; }
        }

        public static void Save(string? slug)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(slug)) { if (File.Exists(FilePath)) File.Delete(FilePath); return; }
                Directory.CreateDirectory(Path.GetDirectoryName(FilePath)!);
                File.WriteAllText(FilePath, slug);
            }
            catch (IOException) { /* best effort */ }
            catch (UnauthorizedAccessException) { }
        }
    }
}
