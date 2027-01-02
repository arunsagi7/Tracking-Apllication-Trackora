using Trackora.Core.Display;
using Trackora.Core.Models;
using CoreTaskStatus = Trackora.Core.Models.TaskStatus;

namespace Trackora.Tests;

public class TaskChangesTests
{
    private static TaskItem T(Guid id, CoreTaskStatus s, string name = "Build hero") =>
        new(id, "ENG-001", "Website", name, "", TaskPriority.High, s, null, new DateOnly(2026, 12, 10), null, null);

    [Fact]
    public void FirstRun_AnnouncesNothing()
    {
        Assert.Empty(TaskChanges.Diff(null, new[] { T(Guid.NewGuid(), CoreTaskStatus.NotStarted) }));
    }

    [Fact]
    public void NewTasks_AndReworkAreAnnounced_ClosedOnesAreNot()
    {
        var a = Guid.NewGuid(); var b = Guid.NewGuid(); var c = Guid.NewGuid(); var d = Guid.NewGuid();
        var before = new Dictionary<Guid, CoreTaskStatus> { [a] = CoreTaskStatus.NotStarted, [b] = CoreTaskStatus.Submitted };
        var now = new[] { T(a, CoreTaskStatus.InProgress), T(b, CoreTaskStatus.ReworkNeeded), T(c, CoreTaskStatus.NotStarted, "Docs"), T(d, CoreTaskStatus.Completed) };
        var changes = TaskChanges.Diff(before, now);
        Assert.Equal(2, changes.Count);
        Assert.Contains(changes, x => x.Task.Id == b && x.Kind == TaskChangeKind.Rework && x.Title == "Task sent back for rework");
        Assert.Contains(changes, x => x.Task.Id == c && x.Kind == TaskChangeKind.Assigned && x.Message == "Website · Docs (ENG-001) · due 10 Dec");
    }

    [Fact]
    public void Snapshot_RoundTrips()
    {
        var id = Guid.NewGuid();
        var text = TaskChanges.Serialize(TaskChanges.Snapshot(new[] { T(id, CoreTaskStatus.Paused) }));
        Assert.Equal(CoreTaskStatus.Paused, TaskChanges.Deserialize(text)![id]);
        Assert.Null(TaskChanges.Deserialize(null));
    }
}
