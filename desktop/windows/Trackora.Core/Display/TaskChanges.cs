using Trackora.Core.Models;
using TaskStatus = Trackora.Core.Models.TaskStatus;

namespace Trackora.Core.Display;

public enum TaskChangeKind { Assigned, Rework }

public sealed record TaskChange(TaskItem Task, TaskChangeKind Kind)
{
    public string Title => Kind == TaskChangeKind.Assigned ? "New task assigned" : "Task sent back for rework";

    public string Message
    {
        get
        {
            var due = Task.DueDate is { } d ? $" · due {d:dd MMM}" : string.Empty;
            var project = string.IsNullOrWhiteSpace(Task.ProjectName) ? string.Empty : $"{Task.ProjectName} · ";
            return $"{project}{Task.TaskName} ({Task.TaskCode}){due}";
        }
    }
}

/// <summary>
/// Finds what the employee should be told about since the last check: tasks that are new to them, and tasks an admin
/// sent back for rework. With no previous snapshot (first run on this PC) nothing is announced, so a fresh install
/// does not pop up every existing task.
/// </summary>
public static class TaskChanges
{
    public static IReadOnlyList<TaskChange> Diff(IReadOnlyDictionary<Guid, TaskStatus>? previous, IEnumerable<TaskItem> current)
    {
        if (previous is null) return Array.Empty<TaskChange>();
        var changes = new List<TaskChange>();
        foreach (var t in current)
        {
            if (!previous.TryGetValue(t.Id, out var before))
            {
                if (t.Status is not (TaskStatus.Completed or TaskStatus.Cancelled))
                    changes.Add(new TaskChange(t, t.Status == TaskStatus.ReworkNeeded ? TaskChangeKind.Rework : TaskChangeKind.Assigned));
            }
            else if (t.Status == TaskStatus.ReworkNeeded && before != TaskStatus.ReworkNeeded)
            {
                changes.Add(new TaskChange(t, TaskChangeKind.Rework));
            }
        }
        return changes;
    }

    public static Dictionary<Guid, TaskStatus> Snapshot(IEnumerable<TaskItem> current) =>
        current.GroupBy(t => t.Id).ToDictionary(g => g.Key, g => g.First().Status);

    /// <summary>"id=STATUS" lines, for the small file that remembers the last snapshot between runs.</summary>
    public static string Serialize(IReadOnlyDictionary<Guid, TaskStatus> snapshot) =>
        string.Join("\n", snapshot.Select(kv => $"{kv.Key}={kv.Value}"));

    public static Dictionary<Guid, TaskStatus>? Deserialize(string? text)
    {
        if (text is null) return null;
        var map = new Dictionary<Guid, TaskStatus>();
        foreach (var line in text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var parts = line.Split('=', 2);
            if (parts.Length == 2 && Guid.TryParse(parts[0], out var id) && Enum.TryParse<TaskStatus>(parts[1], out var st))
                map[id] = st;
        }
        return map;
    }
}
