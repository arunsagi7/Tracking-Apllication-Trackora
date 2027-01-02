using Trackora.Core.Activity;

namespace Trackora.Core.Display;

/// <summary>
/// Decides which notifications are new since the app last looked, so each one pops up on Windows exactly once.
/// With no memory yet (first run on this PC) nothing pops up: what is already waiting stays in the web bell.
/// </summary>
public static class NotificationFeed
{
    public const int Remember = 300;

    public static IReadOnlyList<NotificationDto> New(IReadOnlyCollection<Guid>? seen, IEnumerable<NotificationDto> unread)
    {
        if (seen is null) return Array.Empty<NotificationDto>();
        var known = seen as ISet<Guid> ?? new HashSet<Guid>(seen);
        return unread.Where(n => !known.Contains(n.Id)).OrderBy(n => n.CreatedAt).ToList();
    }

    /// <summary>The ids to remember after this check: newest first, capped so the file stays small.</summary>
    public static List<Guid> Merge(IEnumerable<Guid>? seen, IEnumerable<NotificationDto> unread) =>
        unread.OrderByDescending(n => n.CreatedAt).Select(n => n.Id)
            .Concat(seen ?? Enumerable.Empty<Guid>()).Distinct().Take(Remember).ToList();

    public static string Serialize(IEnumerable<Guid> ids) => string.Join("\n", ids);

    public static List<Guid>? Deserialize(string? text) =>
        text is null ? null : text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(l => Guid.TryParse(l, out var g) ? g : Guid.Empty).Where(g => g != Guid.Empty).ToList();
}
