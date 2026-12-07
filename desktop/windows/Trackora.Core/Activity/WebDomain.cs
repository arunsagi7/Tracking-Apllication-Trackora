using System.Globalization;
using System.Text.RegularExpressions;

namespace Trackora.Core.Activity;

/// <summary>Reads the website DOMAIN of a browser's active tab. Must never block: return what is known now.</summary>
public interface IBrowserDomainProvider
{
    /// <summary>The domain shown in <paramref name="app"/>'s active tab, or null when unknown or not a website.</summary>
    string? GetDomain(ForegroundApp app);
}

/// <summary>The browsers whose active-tab domain is recorded (disclosed in the monitoring policy).</summary>
public static class BrowserApps
{
    public enum Family { None, Chromium, Firefox }

    private static readonly Dictionary<string, Family> Known = new(StringComparer.OrdinalIgnoreCase)
    {
        ["chrome"] = Family.Chromium,
        ["msedge"] = Family.Chromium,
        ["brave"] = Family.Chromium,
        ["opera"] = Family.Chromium,      // Opera and Opera GX
        ["firefox"] = Family.Firefox,
    };

    public static Family Of(string? processName) =>
        processName is not null && Known.TryGetValue(processName, out var f) ? f : Family.None;

    public static bool IsBrowser(string? processName) => Of(processName) != Family.None;
}

/// <summary>
/// Reduces an address-bar value to a bare domain ("https://www.github.com/a?b" -> "github.com"), or null.
/// The path, query, fragment, port and user name are thrown away here, before anything is queued or sent,
/// and the server repeats the same reduction (app/core/web_domain.py). Search text typed into the address
/// bar (anything with a space) is never a domain.
/// </summary>
public static class WebDomain
{
    public const int MaxLength = 253;
    private static readonly Regex Label = new("^(?!-)[a-z0-9-]{1,63}(?<!-)$", RegexOptions.CultureInvariant);
    private static readonly IdnMapping Idn = new();

    public static string? Normalize(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var text = value.Trim();
        if (text.Length > 2048 || text.Any(char.IsWhiteSpace)) return null;
        var scheme = text.IndexOf("://", StringComparison.Ordinal);
        if (scheme >= 0)
        {
            var name = text[..scheme].ToLowerInvariant();
            if (name is not ("http" or "https")) return null;   // chrome://, edge://, file://, about: ...
            text = text[(scheme + 3)..];
        }
        var cut = text.IndexOfAny(['/', '?', '#', '\\']);
        if (cut >= 0) text = text[..cut];
        var at = text.LastIndexOf('@');
        if (at >= 0) text = text[(at + 1)..];                   // never keep user:password@
        if (text.StartsWith('[')) return null;                  // IPv6 literal
        var colon = text.IndexOf(':');
        if (colon >= 0) text = text[..colon];
        text = text.TrimEnd('.').ToLowerInvariant();
        if (text.StartsWith("www.", StringComparison.Ordinal)) text = text[4..];
        if (text.Length == 0 || text.Length > MaxLength) return null;

        var parts = text.Split('.');
        if (parts.Length == 4 && parts.All(p => p.Length is > 0 and <= 3 && p.All(char.IsAsciiDigit)))
            return parts.All(p => int.Parse(p, CultureInfo.InvariantCulture) <= 255) ? text : null;  // IPv4 host

        try { text = Idn.GetAscii(text); }                      // bücher.de -> xn--bcher-kva.de
        catch (ArgumentException) { return null; }
        parts = text.Split('.');
        if (parts.Length < 2 || !parts.All(p => Label.IsMatch(p))) return null;
        if (parts[^1].All(char.IsAsciiDigit)) return null;
        return text.Length <= MaxLength ? text : null;
    }
}
