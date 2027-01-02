using Trackora.Core.Activity;
using Trackora.Core.Display;

namespace Trackora.Tests;

public class NotificationFeedTests
{
    private static NotificationDto N(int minute, string title = "Idle time approved") =>
        new(Guid.NewGuid(), "admin@x", title, "msg", "GENERAL", "/me/activity", false,
            new DateTimeOffset(2026, 12, 8, 10, minute, 0, TimeSpan.Zero));

    [Fact]
    public void FirstRun_ShowsNothing()
    {
        Assert.Empty(NotificationFeed.New(null, new[] { N(1) }));
    }

    [Fact]
    public void OnlyUnseen_OldestFirst_AndRemembered()
    {
        var a = N(1); var b = N(5, "New task assigned"); var c = N(3);
        var seen = new List<Guid> { a.Id };
        var fresh = NotificationFeed.New(seen, new[] { a, b, c });
        Assert.Equal(new[] { c.Id, b.Id }, fresh.Select(x => x.Id));
        var merged = NotificationFeed.Merge(seen, new[] { a, b, c });
        Assert.Empty(NotificationFeed.New(merged, new[] { a, b, c }));
        Assert.Equal(merged, NotificationFeed.Deserialize(NotificationFeed.Serialize(merged)));
    }
}
