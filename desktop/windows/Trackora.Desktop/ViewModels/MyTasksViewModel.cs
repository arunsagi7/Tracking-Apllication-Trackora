using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Threading;
using Trackora.Core.Abstractions;
using Trackora.Core.Display;
using Trackora.Core.Models;
using Trackora.Desktop.Mvvm;
using Trackora.Desktop.Services;
using CoreTaskStatus = Trackora.Core.Models.TaskStatus;
using CoreTaskPriority = Trackora.Core.Models.TaskPriority;

namespace Trackora.Desktop.ViewModels
{
    /// <summary>
    /// Shows the signed-in employee the tasks assigned to them. Read-only: it polls GET /tasks/mine and
    /// renders the list. It never creates, edits or submits a task (that stays on the web dashboard), and it
    /// keeps the last successfully loaded list on a transient network error instead of blanking the panel.
    /// </summary>
    public sealed class MyTasksViewModel : ObservableObject, IDisposable
    {
        private static readonly TimeSpan RefreshEvery = TimeSpan.FromSeconds(30);

        private readonly IMyTaskService _service;
        private readonly DispatcherTimer _tick;
        private bool _loading;
        private bool _loadedOnce;
        private string? _error;

        private readonly Func<string?> _employeeKey;

        /// <param name="employeeKey">The signed-in employee's id, so each person on this PC has their own "seen" list.</param>
        public MyTasksViewModel(IMyTaskService service, Func<string?>? employeeKey = null)
        {
            _service = service;
            _employeeKey = employeeKey ?? (() => null);
            RefreshCommand = new AsyncCommand(LoadAsync, () => !_loading, OnError);
            _tick = new DispatcherTimer { Interval = RefreshEvery };
            _tick.Tick += (_, _) => { if (!_loading) RefreshCommand.Execute(null); };
        }

        public ObservableCollection<MyTaskRow> Items { get; } = new();

        /// <summary>Opens one task in full (set by the dashboard: the web task view with that task's side panel).</summary>
        public Func<Guid, Task>? OpenTask { get; set; }

        private Guid? _highlightId;

        /// <summary>
        /// Marks one task (for example the one a notification is about) so it stands out in the list. Kept across
        /// refreshes; applied as soon as the task is in the list.
        /// </summary>
        public void Highlight(Guid taskId)
        {
            _highlightId = taskId;
            foreach (var row in Items) row.IsHighlighted = row.Id == taskId;
            if (Items.All(r => r.Id != taskId)) _ = LoadAsync(); // not loaded yet (a brand-new task): fetch now
        }

        /// <summary>A task was assigned to me, or sent back for rework, since the app last looked (popup + sound).</summary>
        public event EventHandler<TaskChange>? TaskChanged;

        public AsyncCommand RefreshCommand { get; }

        public bool IsLoading
        {
            get => _loading;
            private set { if (Set(ref _loading, value)) { RefreshCommand.RaiseCanExecuteChanged(); OnPropertyChanged(nameof(IsEmpty)); } }
        }

        public string? Error
        {
            get => _error;
            private set { if (Set(ref _error, value)) { OnPropertyChanged(nameof(HasError)); OnPropertyChanged(nameof(IsEmpty)); } }
        }

        public bool HasError => !string.IsNullOrEmpty(_error);

        /// <summary>Assigned but not started yet (the "New task" chip on the Home tab).</summary>
        public int NewCount => Items.Count(i => i.IsNew);
        public string NewTaskText => NewCount switch { 0 => "My tasks", 1 => "1 new task", var n => $"{n} new tasks" };

        /// <summary>True only once a load has completed with no error and no tasks came back.</summary>
        public bool IsEmpty => _loadedOnce && !_loading && !HasError && Items.Count == 0;

        /// <summary>Begins polling and does the first load. Safe to call once, from the dashboard.</summary>
        public void Start()
        {
            _tick.Start();
            RefreshCommand.Execute(null);
        }

        public void Dispose() => _tick.Stop();

        private async Task LoadAsync()
        {
            IsLoading = true;
            try
            {
                var tasks = await _service.GetMyTasksAsync();
                Announce(tasks);
                Items.Clear();
                foreach (var row in tasks.Select(t => new MyTaskRow(t, OpenTask)))
                {
                    row.IsHighlighted = row.Id == _highlightId;
                    Items.Add(row);
                }
                _loadedOnce = true;
                Error = null;
                OnPropertyChanged(nameof(NewCount));
                OnPropertyChanged(nameof(NewTaskText));
            }
            catch (ApiException ex) when (ex.Kind == ApiErrorKind.SessionExpired)
            {
                // The dashboard's own status poll detects this and returns to the sign-in screen; nothing to show here.
            }
            catch (ApiException ex)
            {
                Error = ex.Message;
            }
            finally
            {
                IsLoading = false;
                OnPropertyChanged(nameof(IsEmpty));
            }
        }

        private void Announce(IReadOnlyList<TaskItem> tasks)
        {
            var key = _employeeKey();
            if (string.IsNullOrWhiteSpace(key)) return;
            var previous = TaskChanges.Deserialize(TaskSnapshotStore.Load(key));
            var changes = TaskChanges.Diff(previous, tasks);
            TaskSnapshotStore.Save(key, TaskChanges.Serialize(TaskChanges.Snapshot(tasks)));
            foreach (var change in changes.Take(5)) TaskChanged?.Invoke(this, change); // a bulk upload never floods the screen
        }

        private void OnError(Exception ex)
        {
            if (ex is ApiException { Kind: ApiErrorKind.SessionExpired }) return;
            Error = "Could not load your tasks. Please try again.";
        }
    }

    /// <summary>A single task shaped for display (friendly labels and colour hints computed once).</summary>
    public sealed class MyTaskRow : ObservableObject
    {
        private bool _isHighlighted;

        public MyTaskRow(TaskItem t, Func<Guid, Task>? open = null)
        {
            Id = t.Id;
            OpenCommand = new AsyncCommand(() => open is null ? Task.CompletedTask : open(t.Id), () => open is not null);
            Title = string.IsNullOrWhiteSpace(t.TaskName) ? "(untitled task)" : t.TaskName;

            var project = string.IsNullOrWhiteSpace(t.ProjectName) ? null : t.ProjectName;
            var code = string.IsNullOrWhiteSpace(t.TaskCode) ? null : t.TaskCode;
            Subtitle = (project, code) switch
            {
                (not null, not null) => $"{project}  ·  {code}",
                (not null, null) => project!,
                (null, not null) => code!,
                _ => "No project",
            };

            DueText = FormatDue(t.DueDate, t.DueTime);
            PriorityText = PriorityLabel(t.Priority);
            PriorityKind = t.Priority switch
            {
                CoreTaskPriority.High => "high",
                CoreTaskPriority.Medium => "medium",
                _ => "low",
            };
            StatusText = StatusLabel(t.Status);
            StatusKind = StatusColorKind(t.Status);
            IsNew = t.Status is CoreTaskStatus.NotStarted or CoreTaskStatus.ReworkNeeded;
        }

        public bool IsNew { get; }

        public Guid Id { get; }

        /// <summary>True for the task a notification pointed to: drawn with a white outline.</summary>
        public bool IsHighlighted
        {
            get => _isHighlighted;
            set => Set(ref _isHighlighted, value);
        }

        /// <summary>Opens this task in full (its side panel in the web dashboard).</summary>
        public AsyncCommand OpenCommand { get; }

        public string Title { get; }
        public string Subtitle { get; }
        public string DueText { get; }
        public string PriorityText { get; }
        public string PriorityKind { get; }
        public string StatusText { get; }
        public string StatusKind { get; }

        private static string FormatDue(DateOnly? due, TimeOnly? time)
        {
            if (due is not { } d) return "No due date";
            var text = "Due " + d.ToString("dd MMM yyyy");
            if (time is { } t) text += ", " + t.ToString("hh:mm tt");
            return text;
        }

        private static string PriorityLabel(CoreTaskPriority p) => p switch
        {
            CoreTaskPriority.High => "HIGH",
            CoreTaskPriority.Medium => "MEDIUM",
            CoreTaskPriority.Low => "LOW",
            _ => p.ToString().ToUpperInvariant(),
        };

        private static string StatusLabel(CoreTaskStatus s) => s switch
        {
            CoreTaskStatus.NotStarted => "Not started",
            CoreTaskStatus.InProgress => "In progress",
            CoreTaskStatus.Paused => "Paused",
            CoreTaskStatus.Submitted => "Submitted",
            CoreTaskStatus.ReworkNeeded => "Rework needed",
            CoreTaskStatus.Resubmitted => "Resubmitted",
            CoreTaskStatus.Completed => "Completed",
            CoreTaskStatus.OnHold => "On hold",
            CoreTaskStatus.Cancelled => "Cancelled",
            _ => s.ToString(),
        };

        // done = green, attention = orange (needs the employee to act / is blocked), otherwise blue.
        private static string StatusColorKind(CoreTaskStatus s) => s switch
        {
            CoreTaskStatus.Completed => "done",
            CoreTaskStatus.ReworkNeeded or CoreTaskStatus.OnHold or CoreTaskStatus.Paused => "attention",
            _ => "normal",
        };
    }
}
