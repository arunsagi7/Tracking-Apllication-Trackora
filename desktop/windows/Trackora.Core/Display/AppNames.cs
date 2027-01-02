namespace Trackora.Core.Display;

/// <summary>Friendly names for process names (e.g. "msedge" → "Microsoft Edge"). Same list as the web dashboard.</summary>
public static class AppNames
{
    private static readonly Dictionary<string, string> Friendly = new(StringComparer.OrdinalIgnoreCase)
    {
        ["chrome"] = "Google Chrome", ["msedge"] = "Microsoft Edge", ["firefox"] = "Firefox", ["brave"] = "Brave",
        ["opera"] = "Opera", ["opera_gx"] = "Opera GX", ["explorer"] = "File Explorer", ["winword"] = "Microsoft Word",
        ["excel"] = "Microsoft Excel", ["powerpnt"] = "Microsoft PowerPoint", ["outlook"] = "Microsoft Outlook",
        ["ms-teams"] = "Microsoft Teams", ["teams"] = "Microsoft Teams", ["code"] = "Visual Studio Code",
        ["devenv"] = "Visual Studio",
    };

    public static string Display(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return "Unknown";
        var key = name.Trim();
        if (key.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) key = key[..^4];
        return Friendly.TryGetValue(key, out var friendly) ? friendly : name;
    }
}
