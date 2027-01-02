namespace Trackora.Core.Display;

/// <summary>Text for the desktop app's digital clocks (Home tab). Pure, so it is unit-tested.</summary>
public static class ClockText
{
    /// <summary>"06:49:20". Hours grow past 99 instead of wrapping; negative spans show as zero.</summary>
    public static string Long(TimeSpan span)
    {
        if (span < TimeSpan.Zero) span = TimeSpan.Zero;
        var h = (int)span.TotalHours;
        return $"{h:00}:{span.Minutes:00}:{span.Seconds:00}";
    }

    /// <summary>"04:20" as minutes:seconds under an hour, hours:minutes from one hour on (the small Idle/Break dials).</summary>
    public static string Short(TimeSpan span)
    {
        if (span < TimeSpan.Zero) span = TimeSpan.Zero;
        return span.TotalHours >= 1
            ? $"{(int)span.TotalHours:00}:{span.Minutes:00}"
            : $"{span.Minutes:00}:{span.Seconds:00}";
    }

    /// <summary>The unit of <see cref="Short"/>, shown under the dial ("min:sec" or "hr:min").</summary>
    public static string ShortUnit(TimeSpan span) => span.TotalHours >= 1 ? "hr : min" : "min : sec";

    /// <summary>"1h 05m" / "12m" / "40s" for lists.</summary>
    public static string Compact(TimeSpan span)
    {
        if (span < TimeSpan.Zero) span = TimeSpan.Zero;
        if (span.TotalHours >= 1) return $"{(int)span.TotalHours}h {span.Minutes:00}m";
        if (span.TotalMinutes >= 1) return $"{span.Minutes}m";
        return $"{span.Seconds}s";
    }

    /// <summary>"just now", "5 min ago", "2 h ago", "3 days ago", then the date.</summary>
    public static string Ago(DateTimeOffset when, DateTimeOffset now)
    {
        var d = now - when;
        if (d < TimeSpan.FromMinutes(1)) return "just now";
        if (d < TimeSpan.FromHours(1)) return $"{(int)d.TotalMinutes} min ago";
        if (d < TimeSpan.FromDays(1)) return $"{(int)d.TotalHours} h ago";
        if (d < TimeSpan.FromDays(7)) return $"{(int)d.TotalDays} day{((int)d.TotalDays == 1 ? "" : "s")} ago";
        return when.ToLocalTime().ToString("dd MMM yyyy");
    }
}
