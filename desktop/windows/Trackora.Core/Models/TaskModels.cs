namespace Trackora.Core.Models;

/// <summary>Task priority (backend enum TaskPriority, serialized LOW / MEDIUM / HIGH).</summary>
public enum TaskPriority { Low, Medium, High }

/// <summary>Task lifecycle (backend enum TaskStatus, serialized NOT_STARTED, IN_PROGRESS, ...).</summary>
public enum TaskStatus
{
    NotStarted,
    InProgress,
    Paused,
    Submitted,
    ReworkNeeded,
    Resubmitted,
    Completed,
    OnHold,
    Cancelled,
}

/// <summary>Generic paginated list response (backend schemas.common.Page). Extra fields are ignored.</summary>
public sealed record Page<T>(IReadOnlyList<T> Items, int Total);

/// <summary>
/// One task assigned to the signed-in employee (subset of the backend TaskResponse the desktop shows).
/// Read-only: the desktop app only displays tasks; creating, editing and reviewing stay on the web.
/// </summary>
public sealed record TaskItem(
    Guid Id,
    string TaskCode,
    string ProjectName,
    string TaskName,
    string TaskDetails,
    TaskPriority Priority,
    TaskStatus Status,
    DateOnly? StartDate,
    DateOnly? DueDate,
    TimeOnly? DueTime,
    DateOnly? AssignedDate);
