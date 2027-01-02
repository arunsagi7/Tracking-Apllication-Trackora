using System;
using System.Collections.ObjectModel;
using System.Diagnostics;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Threading;
using Trackora.Core.Abstractions;
using Trackora.Core.Activity;
using Trackora.Core.Display;
using Trackora.Core.Models;
using Trackora.Core.Rules;
using Trackora.Core.Session;
using Trackora.Desktop.Mvvm;
using Trackora.Desktop.Services;

namespace Trackora.Desktop.ViewModels
{
    public sealed class DashboardViewModel : ObservableObject, IDisposable
    {
        private static readonly TimeSpan ResyncEvery = TimeSpan.FromSeconds(60);

        private readonly IEmployeeProfileService _profiles;
        private readonly ISessionStatusService _statusService;
        private readonly IAttendanceService _attendance;
        private readonly IStartupRegistration _startup;
        private readonly ISessionState _session;
        private readonly Func<Task> _logout;
        private readonly IAuthService _auth;
        private readonly Uri? _policyUri;
        private readonly Uri? _webAppUri;
        private readonly DispatcherTimer _tick;
        private DateTime _lastSync = DateTime.MinValue;
        private bool _syncing;
        private bool _autoClockInInFlight;

        private string _employeeName = "—", _employeeCode = "—", _department = "—", _designation = "";
        private string _attendanceText = "Not recorded yet", _stateText = "Not clocked in";
        private string _work = "00:00:00", _break = "00:00:00", _session1 = "00:00:00";
        private string _clockInText = "—";
        private string _organization = "—", _today = "—", _stateKind = "idle";
        private string _shortToday = "—", _cardDate = "—", _clockInTime = "--", _clockOutTime = "--";
        private string _employeeInitials = "T", _employeeSubtitle = "—", _timerHeading = "Ready to Start";
        private string _attendanceBadgeKind = "idle", _activeTab = "home";
        private bool _isTracking, _isBusy;
        private string? _error, _info;
        private bool _startWithWindows;
        private bool _menuOpen;
        private TimeSpan _serverIdle = TimeSpan.Zero;
        private DateTime _lastSummary = DateTime.MinValue;
        private bool _summaryLoading;
        private string _activityState = "Loading today's activity…";
        private static readonly TimeSpan SummaryEvery = TimeSpan.FromSeconds(60);
        private static readonly TimeSpan NotificationsEvery = TimeSpan.FromSeconds(20);
        private DateTime _lastNotifications = DateTime.MinValue;
        private bool _notificationsLoading;

        public DashboardViewModel(IEmployeeProfileService profiles, ISessionStatusService statusService,
            IAttendanceService attendance, IStartupRegistration startup, ISessionState session,
            IMyTaskService myTasks, IAuthService auth, Uri? policyUri,
            Uri? webAppUri, Func<Task> logout)
        {
            _profiles = profiles; _statusService = statusService; _attendance = attendance;
            _startup = startup; _session = session; _policyUri = policyUri; _webAppUri = webAppUri; _logout = logout;
            _auth = auth;
            Tasks = new MyTasksViewModel(myTasks, () => _session.Profile?.Id.ToString());
            Tasks.OpenTask = id => OpenWebRouteAsync($"/me/tasks?task={id}");
            try { _startWithWindows = _startup.IsEnabled; } catch (Exception) { _startWithWindows = false; }

            ClockInCommand = new AsyncCommand(() => RunAsync(AttendanceAction.ClockIn), () => Can(AttendanceAction.ClockIn), OnError);
            ClockOutCommand = new AsyncCommand(() => RunAsync(AttendanceAction.ClockOut), () => Can(AttendanceAction.ClockOut), OnError);
            BreakStartCommand = new AsyncCommand(() => RunAsync(AttendanceAction.BreakStart), () => Can(AttendanceAction.BreakStart), OnError);
            BreakEndCommand = new AsyncCommand(() => RunAsync(AttendanceAction.BreakEnd), () => Can(AttendanceAction.BreakEnd), OnError);
            RefreshCommand = new AsyncCommand(() => SyncAsync(showErrors: true), () => !_isBusy, OnError);
            LogoutCommand = new AsyncCommand(() => _logout(), null, OnError);
            OpenPolicyCommand = new RelayCommand(OpenPolicy);
            OpenDashboardCommand = new AsyncCommand(() => OpenWebRouteAsync(), null, OnError);
            OpenAttendanceHistoryCommand = new AsyncCommand(() => OpenWebRouteAsync("/me/attendance"), null, OnError);
            OpenLogsWebCommand = new AsyncCommand(() => OpenWebRouteAsync("/me/history"), null, OnError);
            OpenReportsWebCommand = new AsyncCommand(() => OpenWebRouteAsync("/me/reports"), null, OnError);
            AttendanceEntryCommand = new AsyncCommand(EnterAttendanceAsync, () => !_isBusy, OnError);
            SelectAttendanceCommand = new RelayCommand(() => SetActiveTab("attendance"));
            SelectTasksCommand = new RelayCommand(() => SetActiveTab("tasks"));
            SelectActivityCommand = new RelayCommand(() => SetActiveTab("activity"));
            SelectLogsCommand = new RelayCommand(() => SetActiveTab("logs"));
            SelectReportsCommand = new RelayCommand(() => SetActiveTab("reports"));
            SelectHomeCommand = new RelayCommand(() => SetActiveTab("home"));
            SelectTimeCommand = new RelayCommand(() => SetActiveTab("time"));
            ToggleBreakCommand = new AsyncCommand(ToggleBreakAsync, () => CenterAction is not null, OnError);
            ToggleMenuCommand = new RelayCommand(() => IsMenuOpen = !IsMenuOpen);
            CloseMenuCommand = new RelayCommand(() => IsMenuOpen = false);
            UseLightCommand = new RelayCommand(() => SetAppearance(ThemeService.Light));
            UseDarkCommand = new RelayCommand(() => SetAppearance(ThemeService.Dark));
            Break15Command = new RelayCommand(() => SetBreakPlan(15));
            Break30Command = new RelayCommand(() => SetBreakPlan(30));
            Break60Command = new RelayCommand(() => SetBreakPlan(60));
            _appearance = ThemeService.LoadAppearance();
            _breakPlan = BreakCountdown.Normalize(ThemeService.LoadBreakPlan());
            OpenActivityWebCommand = new AsyncCommand(() => OpenWebRouteAsync("/me/activity"), null, OnError);
            OpenTasksWebCommand = new AsyncCommand(() => OpenWebRouteAsync("/me/tasks"), null, OnError);
            MarkAllReadCommand = new AsyncCommand(MarkAllReadAsync, () => _unreadCount > 0, OnError);
            SelectNotificationsCommand = new RelayCommand(() => SetActiveTab("notifications"));
            RefreshActivityCommand = new AsyncCommand(() => LoadSummaryAsync(force: true), () => !_summaryLoading, OnError);
            Tasks.PropertyChanged += (_, e) =>
            {
                if (e.PropertyName is nameof(MyTasksViewModel.NewTaskText)) OnPropertyChanged(nameof(NewTaskText));
            };

            _tick = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
            _tick.Tick += (_, _) => OnTick();
        }

        public AsyncCommand ClockInCommand { get; }
        public AsyncCommand ClockOutCommand { get; }
        public AsyncCommand BreakStartCommand { get; }
        public AsyncCommand BreakEndCommand { get; }
        public AsyncCommand RefreshCommand { get; }
        public AsyncCommand LogoutCommand { get; }
        public RelayCommand OpenPolicyCommand { get; }
        public AsyncCommand OpenDashboardCommand { get; }
        public AsyncCommand OpenAttendanceHistoryCommand { get; }
        public AsyncCommand OpenLogsWebCommand { get; }
        public AsyncCommand OpenReportsWebCommand { get; }
        public AsyncCommand AttendanceEntryCommand { get; }
        public RelayCommand SelectAttendanceCommand { get; }
        public RelayCommand SelectTasksCommand { get; }
        public RelayCommand SelectActivityCommand { get; }
        public RelayCommand SelectLogsCommand { get; }
        public RelayCommand SelectReportsCommand { get; }
        public RelayCommand SelectHomeCommand { get; }
        public RelayCommand SelectTimeCommand { get; }
        /// <summary>The round centre button: start a break while working, end it while on a break, clock in otherwise.</summary>
        public AsyncCommand ToggleBreakCommand { get; }
        public RelayCommand ToggleMenuCommand { get; }
        public RelayCommand CloseMenuCommand { get; }
        public RelayCommand UseLightCommand { get; }
        public RelayCommand UseDarkCommand { get; }
        public RelayCommand Break15Command { get; }
        public RelayCommand Break30Command { get; }
        public RelayCommand Break60Command { get; }
        public AsyncCommand OpenActivityWebCommand { get; }
        public AsyncCommand OpenTasksWebCommand { get; }
        public AsyncCommand RefreshActivityCommand { get; }

        // ---- redesigned home (digital clocks, Home / Time / Activity tabs, colour theme) ----------------------
        public bool IsHomeTab => _activeTab == "home";
        public bool IsTimeTab => _activeTab == "time";
        public bool IsMenuOpen { get => _menuOpen; set => Set(ref _menuOpen, value); }
        // ---- look: colour follows the state (blue working, red on break); Light or Dark is the employee's choice ----
        private string _appearance;
        private int _breakPlan;
        private bool _breakOverNotified;
        public bool IsDark => _appearance == ThemeService.Dark;
        public bool IsLight => !IsDark;
        public bool IsOnBreak => _session.Status?.State == WorkState.OnBreak;
        /// <summary>Design canvas height: 822 normally, 920 on a break (room for the break-length buttons).</summary>
        public double CanvasHeight => IsOnBreak ? 920 : 822;
        public double CornerRadius => CanvasHeight / 2;
        public string BackgroundSource =>
            $"pack://application:,,,/Trackora;component/Resources/Backgrounds/bg_{(IsDark ? "dark" : "light")}_{(IsOnBreak ? "break" : "working")}.png";
        /// <summary>Selected-pill text colour: design blue #257DFF while working, red #FF2428 on a break.</summary>
        public string AccentColor => IsOnBreak ? "#FF2428" : "#257DFF";
        public string StatusChipText => IsOnBreak ? "On break" : (Monitor?.ModeText ?? "Tracking Stopped");
        public string StatusChipKind => IsOnBreak ? "break" : (Monitor?.ModeKind ?? "stopped");
        public int BreakPlan => _breakPlan;
        public bool Is15 => _breakPlan == 15;
        public bool Is30 => _breakPlan == 30;
        public bool Is60 => _breakPlan == 60;
        /// <summary>"Working for" / "Break end in" / "Break over by" / "Ready to Start" …</summary>
        public string BigHeading { get; private set; } = "Ready to Start";
        public string BigClock { get; private set; } = "00:00:00";
        public bool IsBreakOverdue { get; private set; }
        // Position shifts between the working (822 tall) and on-break (920 tall) designs.
        public double HeaderOffset => IsOnBreak ? 10 : 0;
        public double HeaderLeftShift => IsOnBreak ? 12 : 0;
        public double HeaderRightShift => IsOnBreak ? -12 : 0;
        public double MiddleOffset => IsOnBreak ? 20 : 0;
        public double LowerOffset => IsOnBreak ? 98 : 0;
        public bool ShowBreakOptions => IsOnBreak && IsHomeTab;

        public string WorkClock { get; private set; } = "00:00:00";
        public string BreakClock { get; private set; } = "00:00";
        public string BreakClockUnit { get; private set; } = "min : sec";
        public string IdleClock { get; private set; } = "00:00";
        public string IdleClockUnit { get; private set; } = "min : sec";
        public bool IsIdleNow => Monitor?.IsIdleNow == true;

        /// <summary>"pause" (working: tap to take a break), "play" (on a break: tap to resume work, or clock in), "none".</summary>
        public string CenterIcon => CenterAction switch
        {
            AttendanceAction.BreakStart => "pause",                                // working: tap to take a break
            AttendanceAction.BreakEnd or AttendanceAction.ClockIn => "play",       // on a break: tap to resume work; or clock in
            _ => "none",
        };
        public string CenterTip => CenterAction switch
        {
            AttendanceAction.BreakStart => "Take a break",
            AttendanceAction.BreakEnd => "End break and continue working",
            AttendanceAction.ClockIn => "Clock in",
            _ => "Nothing to do right now",
        };
        public string NewTaskText => Tasks.NewTaskText;
        /// <summary>The bell chip: "3 new" while there are unread notifications.</summary>
        public string BellText => _unreadCount > 0 ? $"{_unreadCount} new" : "Notifications";
        public bool IsNotificationsTab => _activeTab == "notifications";
        public ObservableCollection<NotificationRow> Notifications { get; } = new();
        public bool HasNoNotifications => Notifications.Count == 0;
        public RelayCommand SelectNotificationsCommand { get; private set; } = null!;

        /// <summary>A new notification from the admin side (task assigned, idle time approved/rejected, rework, comment …).
        /// The view shows it as a Windows notification.</summary>
        public event EventHandler<NotificationDto>? NotificationArrived;

        private int _unreadCount;
        /// <summary>Unread notifications (shown as a red count on the Trackora taskbar icon).</summary>
        public int UnreadCount
        {
            get => _unreadCount;
            private set { if (Set(ref _unreadCount, value)) { OnPropertyChanged(nameof(MarkReadText)); OnPropertyChanged(nameof(BellText)); OnPropertyChanged(nameof(HasUnread)); } }
        }
        /// <summary>True while something new is waiting (a new task, a decision, a comment...): the bell chip turns white.</summary>
        public bool HasUnread => _unreadCount > 0;
        public string MarkReadText => _unreadCount > 0 ? $"Mark {_unreadCount} notification{(_unreadCount == 1 ? "" : "s")} as read" : "No unread notifications";
        public AsyncCommand MarkAllReadCommand { get; private set; } = null!;

        public ObservableCollection<TodayAppRow> TodayApps { get; } = new();
        public string ActivityState { get => _activityState; private set => Set(ref _activityState, value); }
        public bool HasTodayApps => TodayApps.Count > 0;
        public string TodayActiveText { get; private set; } = "—";
        public string TodayIdleText { get; private set; } = "—";

        private AttendanceAction? CenterAction =>
            _isBusy ? null
            : ActionGuard.CanExecute(_session.Status, AttendanceAction.BreakStart) ? AttendanceAction.BreakStart
            : ActionGuard.CanExecute(_session.Status, AttendanceAction.BreakEnd) ? AttendanceAction.BreakEnd
            : ActionGuard.CanExecute(_session.Status, AttendanceAction.ClockIn) ? AttendanceAction.ClockIn
            : null;

        /// <summary>True when a web dashboard URL is configured, so the "Open my dashboard" button is shown.</summary>
        public bool HasWebApp => _webAppUri is not null;

        /// <summary>The signed-in employee's assigned tasks (GET /tasks/mine), shown as a card on the dashboard.</summary>
        public MyTasksViewModel Tasks { get; }

        /// <summary>The tracking indicator and monitoring information screen (set by MainViewModel).</summary>
        public ActivityMonitorViewModel? Monitor { get; set; }

        /// <summary>Raised on the UI thread whenever the server-reported status changes (tray listens).</summary>
        public event EventHandler? StatusChanged;

        public string EmployeeName { get => _employeeName; private set => Set(ref _employeeName, value); }
        public string EmployeeCode { get => _employeeCode; private set => Set(ref _employeeCode, value); }
        public string Department { get => _department; private set => Set(ref _department, value); }
        public string Designation { get => _designation; private set => Set(ref _designation, value); }
        public string EmployeeInitials { get => _employeeInitials; private set => Set(ref _employeeInitials, value); }
        public string EmployeeSubtitle { get => _employeeSubtitle; private set => Set(ref _employeeSubtitle, value); }
        public string AttendanceText { get => _attendanceText; private set => Set(ref _attendanceText, value); }
        public string StateText { get => _stateText; private set => Set(ref _stateText, value); }
        public string WorkDuration { get => _work; private set => Set(ref _work, value); }
        public string BreakDuration { get => _break; private set => Set(ref _break, value); }
        public string SessionDuration { get => _session1; private set => Set(ref _session1, value); }
        public string BreakAndSessionSummary => $"Break: {BreakDuration}  |  Session: {SessionDuration}";
        public string TimerHeading { get => _timerHeading; private set => Set(ref _timerHeading, value); }
        public string AttendanceBadgeKind { get => _attendanceBadgeKind; private set => Set(ref _attendanceBadgeKind, value); }
        public string Organization { get => _organization; private set => Set(ref _organization, value); }
        public string TodayText { get => _today; private set => Set(ref _today, value); }
        public string ShortTodayText { get => _shortToday; private set => Set(ref _shortToday, value); }
        public string CardDateText { get => _cardDate; private set => Set(ref _cardDate, value); }
        /// <summary>working / break / idle: drives the status colour (green / orange / blue).</summary>
        public string StateKind { get => _stateKind; private set => Set(ref _stateKind, value); }
        public string ClockInText { get => _clockInText; private set => Set(ref _clockInText, value); }
        public string ClockInTimeText { get => _clockInTime; private set => Set(ref _clockInTime, value); }
        public string ClockOutTimeText { get => _clockOutTime; private set => Set(ref _clockOutTime, value); }

        public bool IsAttendanceTab => _activeTab == "attendance";
        public bool IsTasksTab => _activeTab == "tasks";
        public bool IsActivityTab => _activeTab == "activity";
        public bool IsLogsTab => _activeTab == "logs";
        public bool IsReportsTab => _activeTab == "reports";

        public bool IsTracking
        {
            get => _isTracking;
            private set
            {
                if (Set(ref _isTracking, value))
                {
                    OnPropertyChanged(nameof(NotTracking));
                    OnPropertyChanged(nameof(ShortBannerText));
                }
            }
        }
        public bool NotTracking => !_isTracking;
        public bool HasEnteredAttendance => ActionGuard.HasEnteredAttendance(_session.Status);
        public string ShortBannerText => IsTracking
            ? "Work session active. Trackora records active/idle time, apps and website domains, and your screen while the red Recording badge shows. Nothing is recorded on breaks or after you clock out."
            : "Attendance not entered yet. Click Clock In to start tracking — Minimize and Close unlock once you clock in.";
        public bool IsBusy { get => _isBusy; private set => Set(ref _isBusy, value); }

        public string? Error { get => _error; private set { if (Set(ref _error, value)) OnPropertyChanged(nameof(HasError)); } }
        public bool HasError => !string.IsNullOrEmpty(_error);
        public string? Info { get => _info; private set { if (Set(ref _info, value)) OnPropertyChanged(nameof(HasInfo)); } }
        public bool HasInfo => !string.IsNullOrEmpty(_info);

        public bool StartWithWindows
        {
            get => _startWithWindows;
            set
            {
                if (_startWithWindows == value) return;
                try
                {
                    _startup.SetEnabled(value);
                    _startWithWindows = value;
                    Info = value
                        ? (_session.Status?.AutoClockIn == true
                            ? "Trackora will open automatically when you sign in to Windows. Your organization has turned on automatic clock-in, so Trackora clocks you in automatically once it starts and you have accepted the monitoring policy. You can still clock out at any time."
                            : "Trackora will open automatically when you sign in to Windows so you can enter attendance. It does not clock you in by itself.")
                        : "Trackora will no longer start with Windows.";
                }
                catch (Exception)
                {
                    Error = "Could not change the Windows startup setting.";
                }
                OnPropertyChanged();
            }
        }

        public string TrackingBanner =>
            "Work session active. While you work, Trackora records which application is in the foreground " +
            "(and the website domain in a browser) and whether you are active or idle. It never records keystrokes, " +
            "window titles, passwords as you type them or clipboard contents, and it records nothing on breaks or after " +
            "you clock out. If your organization records screens, a red Recording badge is shown while it happens.";

        public string TrayText => ActionGuard.IsTrackingActive(_session.Status)
            ? $"Trackora – {StatusText.StateLabel(_session.Status!.State)} (work session active)"
            : "Trackora – no active work session";

        public bool IsWorkSessionActive => ActionGuard.IsTrackingActive(_session.Status);

        public async Task StartAsync()
        {
            _tick.Start();
            Tasks.Start();
            await SyncAsync(showErrors: true);
        }

        public void Dispose()
        {
            _tick.Stop();
            Tasks.Dispose();
        }

        private bool Can(AttendanceAction a) => !_isBusy && ActionGuard.CanExecute(_session.Status, a);

        private async Task SyncAsync(bool showErrors)
        {
            if (_syncing) return;
            _syncing = true;
            IsBusy = true;
            RaiseCommands();
            var synced = false;
            try
            {
                if (_session.Profile is null) await _profiles.GetMyProfileAsync();
                // While clocked in, this regular resync doubles as the desktop "still on" heartbeat so the
                // server does not auto clock-out this machine as offline. my-status deliberately does NOT
                // refresh the heartbeat (a left-open web tab must not keep the clock alive), so only the
                // desktop heartbeat endpoint may. In every other state a plain my-status is enough.
                if (_session.Status?.State is WorkState.Working or WorkState.OnBreak)
                    await _statusService.HeartbeatAsync();
                else
                    await _statusService.GetMyStatusAsync();
                _lastSync = DateTime.UtcNow;
                if (showErrors) Error = null;
                synced = true;
            }
            catch (ApiException ex) when (ex.Kind == ApiErrorKind.SessionExpired)
            {
                throw; // MainViewModel returns to the sign-in screen
            }
            catch (ApiException ex)
            {
                if (showErrors) Error = ex.Message;
            }
            finally
            {
                _syncing = false;
                IsBusy = false;
                Render();
            }

            // Only after a confirmed, authoritative status: evaluate organization auto clock-in.
            if (synced) await MaybeAutoClockInAsync();
        }

        /// <summary>
        /// Organization-wide automatic clock-in. It fires only when the SERVER says so and the employee is
        /// genuinely eligible: auto clock-in is enabled for the org, there is a valid authenticated session,
        /// the monitoring policy is server-confirmed accepted, and the server-reported state is EXACTLY
        /// NotClockedIn. It never fires on Working, OnBreak or ClockedOut. Because a manual clock-out moves
        /// the server state to ClockedOut (not NotClockedIn), that clock-out stays in effect for the rest of
        /// the organization's local day across app restarts and session restores — the state is the server's,
        /// never a local flag. It de-duplicates across polling, restarts and retries (an in-flight guard here,
        /// plus the server's own idempotent clock-in), never starts screen sharing, and never assumes success:
        /// the work session is announced only once a fresh server status reports Working.
        /// </summary>
        private async Task MaybeAutoClockInAsync()
        {
            if (_autoClockInInFlight || _isBusy || _syncing) return;

            // Pure, server-authoritative eligibility (tested in Trackora.Core): org-enabled, authenticated,
            // monitoring policy accepted, state is exactly NotClockedIn, and the server still allows clock-in.
            if (!AutoClockInPolicy.ShouldAutoClockIn(_session.Status, _session.IsAuthenticated,
                    Monitor?.ServerPolicyAccepted == true))
                return;

            _autoClockInInFlight = true;
            IsBusy = true;
            RaiseCommands();
            try
            {
                await _attendance.ExecuteAsync(AttendanceAction.ClockIn);
                // Do not assume success: re-read the authoritative status before telling the employee anything.
                await _statusService.GetMyStatusAsync();
                _lastSync = DateTime.UtcNow;
                if (_session.Status is { State: WorkState.Working })
                    Info = "Automatically clocked in by your organization.";
            }
            catch (ApiException ex) when (ex.Kind == ApiErrorKind.SessionExpired)
            {
                throw; // routed to the sign-in screen by MainViewModel
            }
            catch (ApiException ex) when (ex.Kind == ApiErrorKind.Conflict)
            {
                // Already clocked in (e.g. a concurrent client): not an error. Re-sync to the source of truth.
                try { await _statusService.GetMyStatusAsync(); } catch (ApiException) { /* keep current state */ }
            }
            catch (ApiException)
            {
                // Network, timeout, unavailable or server error: leave the employee clocked out and show NO
                // success. The next poll retries while the state is still NotClockedIn; the server's idempotent
                // clock-in makes a retry safe even if a timed-out request actually succeeded.
            }
            finally
            {
                _autoClockInInFlight = false;
                IsBusy = false;
                Render();
            }
        }

        private async Task RunAsync(AttendanceAction action)
        {
            Error = null; Info = null;
            IsBusy = true;
            RaiseCommands();
            try
            {
                await _attendance.ExecuteAsync(action);
                _lastSync = DateTime.UtcNow;
            }
            catch (ApiException ex) when (ex.Kind == ApiErrorKind.Conflict)
            {
                // The screen was stale. Show the server's reason and re-sync from the source of truth.
                Error = ex.Message;
                try { await _statusService.GetMyStatusAsync(); } catch (ApiException) { /* keep the error above */ }
            }
            catch (ApiException ex) when (ex.Kind == ApiErrorKind.SessionExpired)
            {
                throw;
            }
            catch (ApiException ex)
            {
                Error = ex.Message;
            }
            finally
            {
                IsBusy = false;
                Render();
            }
        }

        private void OnTick()
        {
            if (_session.Status is null) return;
            UpdateDurations();
            if (_session.IsAuthenticated && DateTime.UtcNow - _lastSummary > SummaryEvery) _ = LoadSummaryAsync(force: false);
            if (_session.IsAuthenticated && DateTime.UtcNow - _lastNotifications > NotificationsEvery) _ = CheckNotificationsAsync();
            if (!_isBusy && DateTime.UtcNow - _lastSync > ResyncEvery)
            {
                _lastSync = DateTime.UtcNow; // avoid piling up retries while offline
                RefreshCommand.Execute(null);
            }
        }

        private void UpdateDurations()
        {
            var (work, brk, session) = LiveDurations.Compute(_session.Status, _session.SinceStatus);
            WorkDuration = LiveDurations.Format(work);
            BreakDuration = LiveDurations.Format(brk);
            SessionDuration = LiveDurations.Format(session);
            OnPropertyChanged(nameof(BreakAndSessionSummary));
            UpdateClocks(work, brk);
        }

        private void UpdateClocks(TimeSpan work, TimeSpan brk)
        {
            var idle = _serverIdle + (Monitor?.LiveIdle ?? TimeSpan.Zero);
            WorkClock = ClockText.Long(work);
            if (IsOnBreak)
            {
                var current = TimeSpan.FromSeconds(_session.Status?.ActiveBreak?.Seconds ?? 0) + _session.SinceStatus;
                var (heading, clock, overdue) = BreakCountdown.Compute(_breakPlan, current);
                BigHeading = heading;
                BigClock = ClockText.Long(clock);
                IsBreakOverdue = overdue;
                if (overdue && !_breakOverNotified)
                {
                    _breakOverNotified = true;
                    Info = $"Your {_breakPlan}-minute break is over. Press Finish when you are back at work.";
                }
            }
            else
            {
                BigHeading = TimerHeading;
                BigClock = WorkClock;
                IsBreakOverdue = false;
                _breakOverNotified = false;
            }
            OnPropertyChanged(nameof(BigHeading));
            OnPropertyChanged(nameof(BigClock));
            OnPropertyChanged(nameof(IsBreakOverdue));
            OnPropertyChanged(nameof(StatusChipText));
            OnPropertyChanged(nameof(StatusChipKind));
            BreakClock = ClockText.Short(brk);
            BreakClockUnit = ClockText.ShortUnit(brk);
            IdleClock = ClockText.Short(idle);
            IdleClockUnit = ClockText.ShortUnit(idle);
            OnPropertyChanged(nameof(WorkClock));
            OnPropertyChanged(nameof(BreakClock));
            OnPropertyChanged(nameof(BreakClockUnit));
            OnPropertyChanged(nameof(IdleClock));
            OnPropertyChanged(nameof(IdleClockUnit));
            OnPropertyChanged(nameof(IsIdleNow));
        }

        private async Task ToggleBreakAsync()
        {
            if (CenterAction is { } action) await RunAsync(action);
        }

        private void SetAppearance(string appearance)
        {
            _appearance = appearance;
            ThemeService.SaveAppearance(appearance);
            IsMenuOpen = false;
            OnPropertyChanged(nameof(IsDark));
            OnPropertyChanged(nameof(IsLight));
            OnPropertyChanged(nameof(BackgroundSource));
        }

        private void SetBreakPlan(int minutes)
        {
            _breakPlan = BreakCountdown.Normalize(minutes);
            ThemeService.SaveBreakPlan(_breakPlan);
            _breakOverNotified = false;
            OnPropertyChanged(nameof(BreakPlan));
            OnPropertyChanged(nameof(Is15));
            OnPropertyChanged(nameof(Is30));
            OnPropertyChanged(nameof(Is60));
            UpdateDurations();
        }

        /// <summary>Everything that depends on working vs on-break (canvas size, background, accent, chip).</summary>
        private void RaiseLook()
        {
            OnPropertyChanged(nameof(IsOnBreak));
            OnPropertyChanged(nameof(CanvasHeight));
            OnPropertyChanged(nameof(CornerRadius));
            OnPropertyChanged(nameof(BackgroundSource));
            OnPropertyChanged(nameof(AccentColor));
            OnPropertyChanged(nameof(StatusChipText));
            OnPropertyChanged(nameof(StatusChipKind));
            OnPropertyChanged(nameof(HeaderOffset));
            OnPropertyChanged(nameof(HeaderLeftShift));
            OnPropertyChanged(nameof(HeaderRightShift));
            OnPropertyChanged(nameof(MiddleOffset));
            OnPropertyChanged(nameof(LowerOffset));
            OnPropertyChanged(nameof(ShowBreakOptions));
        }

        /// <summary>Pops up each new notification once (also ones that arrived while the app was closed).</summary>
        private async Task CheckNotificationsAsync()
        {
            if (_notificationsLoading || Monitor is null) return;
            var key = _session.User?.Id.ToString();
            if (key is null) return;
            _notificationsLoading = true;
            _lastNotifications = DateTime.UtcNow;
            try
            {
                var unread = await Monitor.TryGetUnreadNotificationsAsync();
                if (unread is null) return;
                UnreadCount = await Monitor.TryGetUnreadNotificationCountAsync() ?? unread.Count;
                MarkAllReadCommand.RaiseCanExecuteChanged();
                var seen = NotificationFeed.Deserialize(TaskSnapshotStore.Load(key, "notifications"));
                var fresh = NotificationFeed.New(seen, unread);
                TaskSnapshotStore.Save(key, NotificationFeed.Serialize(NotificationFeed.Merge(seen, unread)), "notifications");
                // Windows shows one tray notification at a time, so several at once become one summary.
                if (fresh.Count == 1) NotificationArrived?.Invoke(this, fresh[0]);
                else if (fresh.Count > 1)
                {
                    var latest = fresh[^1];
                    var titles = string.Join(" · ", fresh.TakeLast(4).Select(n => n.Title));
                    NotificationArrived?.Invoke(this, latest with { Title = $"{fresh.Count} new updates", Message = titles });
                }
                if (fresh.Any(n => n.EventType.StartsWith("TASK", StringComparison.Ordinal))) Tasks.RefreshCommand.Execute(null);
                if (fresh.Any(n => n.ActionUrl.StartsWith("/me/activity", StringComparison.Ordinal))) _ = LoadSummaryAsync(force: true);
                if (fresh.Count > 0 && IsNotificationsTab) _ = OpenNotificationsAsync(); // panel open: show the new ones too
            }
            finally
            {
                _notificationsLoading = false;
            }
        }

        /// <summary>Loads the Notifications panel. Nothing is marked read here: each one is read when it is opened.</summary>
        private async Task OpenNotificationsAsync()
        {
            if (Monitor is null) return;
            var list = await Monitor.TryGetNotificationsAsync();
            if (list is null) return;
            var now = DateTimeOffset.UtcNow;
            Notifications.Clear();
            foreach (var n in list)
            {
                NotificationRow? row = null;
                row = new NotificationRow(n, now, () => _ = OpenNotificationAsync(n, row!));
                Notifications.Add(row);
            }
            OnPropertyChanged(nameof(HasNoNotifications));
            var count = await Monitor.TryGetUnreadNotificationCountAsync();
            if (count is { } c) { UnreadCount = c; MarkAllReadCommand.RaiseCanExecuteChanged(); }
        }

        /// <summary>Opening one notification marks only that one read (10 unread → 9), then goes where it points.</summary>
        private async Task OpenNotificationAsync(NotificationDto n, NotificationRow row)
        {
            if (row.IsNew && Monitor is not null && await Monitor.TryMarkNotificationReadAsync(n.Id))
            {
                row.IsNew = false;
                UnreadCount = Math.Max(0, UnreadCount - 1);
                MarkAllReadCommand.RaiseCanExecuteChanged();
            }
            var url = n.ActionUrl ?? string.Empty;
            if (n.EventType.StartsWith("TASK", StringComparison.Ordinal) || url.StartsWith("/me/tasks", StringComparison.Ordinal))
            {
                // Go to that task, not just the task list: show the Tasks tab with this task outlined.
                SetActiveTab("tasks");
                if (TaskIdFrom(url) is { } taskId) Tasks.Highlight(taskId);
            }
            else if (url.StartsWith("/me/activity", StringComparison.Ordinal)) SetActiveTab("activity");
            else if (url.StartsWith("/", StringComparison.Ordinal)) await OpenWebRouteAsync(url);
        }

        /// <summary>The task id in a notification link such as "/me/tasks?task=&lt;id&gt;", if there is one.</summary>
        internal static Guid? TaskIdFrom(string url)
        {
            var at = url.IndexOf("task=", StringComparison.Ordinal);
            if (at < 0) return null;
            var value = url[(at + 5)..];
            var end = value.IndexOf('&');
            if (end >= 0) value = value[..end];
            return Guid.TryParse(value, out var id) ? id : null;
        }

        /// <summary>Called when the employee clicks a Windows notification.</summary>
        public void ShowNotifications() => SetActiveTab("notifications");

        private async Task MarkAllReadAsync()
        {
            if (Monitor is null) return;
            IsMenuOpen = false;
            if (await Monitor.TryMarkAllNotificationsReadAsync())
            {
                foreach (var row in Notifications) row.IsNew = false;
                UnreadCount = 0;
                MarkAllReadCommand.RaiseCanExecuteChanged();
            }
            else Error = "Could not mark your notifications as read. Please try again.";
        }

        /// <summary>Today's own idle total and apps (with the websites used in each browser), from the server.</summary>
        private async Task LoadSummaryAsync(bool force)
        {
            if (_summaryLoading || Monitor is null) return;
            if (!force && DateTime.UtcNow - _lastSummary < SummaryEvery) return;
            _summaryLoading = true;
            _lastSummary = DateTime.UtcNow;
            RefreshActivityCommand.RaiseCanExecuteChanged();
            try
            {
                var summary = await Monitor.TryGetTodaySummaryAsync();
                if (summary is null)
                {
                    if (TodayApps.Count == 0) ActivityState = "Today's activity is not available right now.";
                    return;
                }
                _serverIdle = TimeSpan.FromSeconds(summary.TotalIdleSeconds);
                TodayActiveText = ClockText.Compact(TimeSpan.FromSeconds(summary.TotalActiveSeconds));
                TodayIdleText = ClockText.Compact(TimeSpan.FromSeconds(summary.TotalIdleSeconds));
                OnPropertyChanged(nameof(TodayActiveText));
                OnPropertyChanged(nameof(TodayIdleText));
                TodayApps.Clear();
                foreach (var app in summary.Apps.Take(8)) TodayApps.Add(new TodayAppRow(app));
                ActivityState = TodayApps.Count == 0 ? "No application time recorded today yet." : string.Empty;
                OnPropertyChanged(nameof(HasTodayApps));
                UpdateDurations();
            }
            finally
            {
                _summaryLoading = false;
                RefreshActivityCommand.RaiseCanExecuteChanged();
            }
        }

        private void SetActiveTab(string tab)
        {
            if (_activeTab == tab) return;
            _activeTab = tab;
            OnPropertyChanged(nameof(IsAttendanceTab));
            OnPropertyChanged(nameof(IsTasksTab));
            OnPropertyChanged(nameof(IsActivityTab));
            OnPropertyChanged(nameof(IsLogsTab));
            OnPropertyChanged(nameof(IsReportsTab));
            OnPropertyChanged(nameof(IsHomeTab));
            OnPropertyChanged(nameof(IsTimeTab));
            OnPropertyChanged(nameof(ShowBreakOptions));
            OnPropertyChanged(nameof(IsNotificationsTab));
            IsMenuOpen = false;
            if (tab == "activity") _ = LoadSummaryAsync(force: true);
            if (tab == "notifications") _ = OpenNotificationsAsync();
        }

        private async Task EnterAttendanceAsync()
        {
            if (Can(AttendanceAction.ClockIn))
            {
                await RunAsync(AttendanceAction.ClockIn);
                return;
            }
            SetActiveTab("attendance");
            if (_webAppUri is not null) await OpenWebRouteAsync("/me/attendance");
        }

        private void Render()
        {
            var p = _session.Profile;
            if (p is not null)
            {
                EmployeeName = p.FullName;
                EmployeeCode = p.EmployeeCode;
                Department = p.Department?.Name ?? "No department";
                Designation = p.Designation ?? string.Empty;
                EmployeeInitials = ComputeInitials(p.FullName);
                EmployeeSubtitle = string.IsNullOrWhiteSpace(p.Designation)
                    ? p.EmployeeCode
                    : $"{p.Designation} · {p.EmployeeCode}";
            }
            Organization = _session.User?.Organization.Name ?? "—";
            var s = _session.Status;
            if (s is not null)
            {
                TodayText = FormatDate(s.ServerTime, s.Timezone, "dddd, dd MMM yyyy");
                ShortTodayText = FormatDate(s.ServerTime, s.Timezone, "ddd, dd MMM yyyy");
                CardDateText = FormatDate(s.ServerTime, s.Timezone, "dd MMM yyyy");
                StateKind = s.State == WorkState.Working ? "working" : s.State == WorkState.OnBreak ? "break" : "idle";
                TimerHeading = s.State switch
                {
                    WorkState.Working => "Working for",
                    WorkState.OnBreak => "On Break",
                    WorkState.ClockedOut => "Clocked Out",
                    _ => "Ready to Start",
                };
                StateText = StatusText.StateLabel(s.State);
                AttendanceText = StatusText.AttendanceLabel(s.AttendanceStatus);
                AttendanceBadgeKind = s.AttendanceStatus?.ToUpperInvariant() switch
                {
                    "PRESENT" => "present",
                    "LATE" or "HALF_DAY" => "late",
                    _ => "idle",
                };
                ClockInText = s.FirstClockIn is { } t ? FormatLocal(t, s.Timezone, "dd MMM yyyy, hh:mm tt") : "—";
                ClockInTimeText = s.FirstClockIn is { } ci ? FormatLocal(ci, s.Timezone, "hh:mm tt") : "--";
                ClockOutTimeText = s.LastClockOut is { } co ? FormatLocal(co, s.Timezone, "hh:mm tt") : "--";
                IsTracking = ActionGuard.IsTrackingActive(s);
                UpdateDurations();
            }
            RaiseLook();
            OnPropertyChanged(nameof(TrayText));
            OnPropertyChanged(nameof(IsWorkSessionActive));
            OnPropertyChanged(nameof(HasEnteredAttendance));
            RaiseCommands();
            StatusChanged?.Invoke(this, EventArgs.Empty);
        }

        private static string ComputeInitials(string name)
        {
            if (string.IsNullOrWhiteSpace(name)) return "T";
            var parts = name.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length == 1) return parts[0][..1].ToUpperInvariant();
            return $"{char.ToUpperInvariant(parts[0][0])}{char.ToUpperInvariant(parts[^1][0])}";
        }

        private static string FormatLocal(DateTimeOffset t, string ianaZone, string format)
        {
            try
            {
                var zone = TimeZoneInfo.FindSystemTimeZoneById(ianaZone);
                return TimeZoneInfo.ConvertTime(t, zone).ToString(format);
            }
            catch (Exception) // unknown zone name on this machine: show in the computer's zone
            {
                return t.ToLocalTime().ToString(format);
            }
        }

        private static string FormatDate(DateTimeOffset t, string ianaZone, string format)
        {
            try { return TimeZoneInfo.ConvertTime(t, TimeZoneInfo.FindSystemTimeZoneById(ianaZone)).ToString(format); }
            catch (Exception) { return t.ToLocalTime().ToString(format); }
        }

        private void RaiseCommands()
        {
            ClockInCommand.RaiseCanExecuteChanged();
            ClockOutCommand.RaiseCanExecuteChanged();
            BreakStartCommand.RaiseCanExecuteChanged();
            BreakEndCommand.RaiseCanExecuteChanged();
            RefreshCommand.RaiseCanExecuteChanged();
            AttendanceEntryCommand.RaiseCanExecuteChanged();
            ToggleBreakCommand.RaiseCanExecuteChanged();
            OnPropertyChanged(nameof(CenterIcon));
            OnPropertyChanged(nameof(CenterTip));
        }

        private void OnError(Exception ex)
        {
            // SessionExpired is rethrown by the handlers above and handled by MainViewModel through ISessionEvents.
            if (ex is ApiException { Kind: ApiErrorKind.SessionExpired }) return;
            Error = "Something went wrong. Please try again.";
        }

        private void OpenPolicy()
        {
            if (_policyUri is null)
            {
                Info = "Your organization has not published a monitoring policy link for this app. " +
                       "Use \"Monitoring information\" to see exactly what Trackora records. Ask your administrator for the policy document.";
                return;
            }
            try { Process.Start(new ProcessStartInfo(_policyUri.ToString()) { UseShellExecute = true }); }
            catch (Exception) { Error = "Could not open the monitoring policy."; }
        }

        private async Task OpenWebRouteAsync(string? subPath = null)
        {
            if (_webAppUri is null)
            {
                Info = "No web dashboard address is configured for this app. Ask your administrator, " +
                       "or set TRACKORA_WEB_APP_URL to your Trackora web address.";
                return;
            }

            // Try a one-time SSO handoff so the browser opens already signed in. On any failure, fall
            // back to the plain target URL (the employee simply signs in there as usual).
            var baseUrl = _webAppUri.ToString().TrimEnd('/');
            var destination = string.IsNullOrWhiteSpace(subPath) ? baseUrl : $"{baseUrl}{subPath}";
            Uri target = new(destination);
            try
            {
                var code = await _auth.GetDashboardSsoCodeAsync();
                if (!string.IsNullOrWhiteSpace(code))
                {
                    var nextParam = string.IsNullOrWhiteSpace(subPath)
                        ? string.Empty
                        : $"&next={Uri.EscapeDataString(subPath)}";
                    target = new Uri($"{baseUrl}/sso?code={Uri.EscapeDataString(code)}{nextParam}");
                }
            }
            catch (Exception)
            {
                // keep the plain web URL
            }

            try { Process.Start(new ProcessStartInfo(target.ToString()) { UseShellExecute = true }); }
            catch (Exception) { Error = "Could not open the web dashboard."; }
        }
    }

    /// <summary>One application of today for the Activity tab, with the websites used in it when it is a browser.</summary>
    public sealed class TodayAppRow
    {
        public TodayAppRow(MyAppUsageDto app)
        {
            Name = AppNames.Display(app.AppName);
            Time = ClockText.Compact(TimeSpan.FromSeconds(app.TotalSeconds));
            Websites = (app.Websites ?? new()).Take(5)
                .Select(w => $"{w.Domain}  {ClockText.Compact(TimeSpan.FromSeconds(w.TotalSeconds))}").ToList();
        }

        public string Name { get; }
        public string Time { get; }
        public System.Collections.Generic.IReadOnlyList<string> Websites { get; }
        public bool HasWebsites => Websites.Count > 0;
    }

    /// <summary>One notification in the desktop Notifications panel.</summary>
    public sealed class NotificationRow : ObservableObject
    {
        private bool _isNew;

        public NotificationRow(NotificationDto n, DateTimeOffset now, Action open)
        {
            Title = n.Title;
            Message = n.Message;
            When = ClockText.Ago(n.CreatedAt, now);
            _isNew = !n.IsRead;
            OpenCommand = new RelayCommand(open);
        }

        public string Title { get; }
        public string Message { get; }
        public string When { get; }
        /// <summary>Unread (red dot). Becomes false when the employee opens it.</summary>
        public bool IsNew { get => _isNew; set => Set(ref _isNew, value); }
        public RelayCommand OpenCommand { get; }
    }
}
