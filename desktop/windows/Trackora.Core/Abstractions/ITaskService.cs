using Trackora.Core.Models;

namespace Trackora.Core.Abstractions;

/// <summary>Reads the signed-in employee's own assigned tasks (GET /tasks/mine).</summary>
public interface IMyTaskService
{
    Task<IReadOnlyList<TaskItem>> GetMyTasksAsync(CancellationToken ct = default);
}
