using System;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Windows.Threading;
using Trackora.Core.Abstractions;
using Trackora.Core.Models;
using Trackora.Core.Rules;
using Trackora.Core.Session;
using Trackora.Desktop.Mvvm;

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
        private bool _isTracking, _isBusy;
        private string? _error, _info;
        private bool _startWithWindows;

        public DashboardViewModel(IEmployeeProfileService profiles, ISessionStatusService statusService,
            IAttendanceService attendance, IStartupRegistration startup, ISessionState session,
            IMyTaskService myTasks, IAuthService auth, Uri? policyUri,
            Uri? webAppUri, Func<Task> logout)
        {
            _profiles = profiles; _statusService = statusService; _attendance = attendance;
            _startup = startup; _session = session; _policyUri = policyUri; _webAppUri = webAppUri; _logout = logout;
            _auth = auth;
            Tasks = new MyTasksViewModel(myTasks);
            try { _startWithWindows = _startup.IsEnabled; } catch (Exception) { _startWithWindows = false; }

            ClockInCommand = new AsyncCommand(() => RunAsync(AttendanceAction.ClockIn), () => Can(AttendanceAction.ClockIn), OnError);
            ClockOutCommand = new AsyncCommand(() => RunAsync(AttendanceAction.ClockOut), () => Can(AttendanceAction.ClockOut), OnError);
            BreakStartCommand = new AsyncCommand(() => RunAsync(AttendanceAction.BreakStart), () => Can(AttendanceAction.BreakStart), OnError);
            BreakEndCommand = new AsyncCommand(() => RunAsync(AttendanceAction.BreakEnd), () => Can(AttendanceAction.BreakEnd), OnError);
            RefreshCommand = new AsyncCommand(() => SyncAsync(showErrors: true), () => !_isBusy, OnError);
            LogoutCommand = new AsyncCommand(() => _logout(), null, OnError);
            OpenPolicyCommand = new RelayCommand(OpenPolicy);
            OpenDashboardCommand = new AsyncCommand(OpenDashboardAsync, null, OnError);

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
        public string AttendanceText { get => _attendanceText; private set => Set(ref _attendanceText, value); }
        public string StateText { get => _stateText; private set => Set(ref _stateText, value); }
        public string WorkDuration { get => _work; private set => Set(ref _work, value); }
        public string BreakDuration { get => _break; private set => Set(ref _break, value); }
        public string SessionDuration { get => _session1; private set => Set(ref _session1, value); }
        public string Organization { get => _organization; private set => Set(ref _organization, value); }
        public string TodayText { get => _today; private set => Set(ref _today, value); }
        /// <summary>working / break / idle: drives the status colour (green / orange / blue).</summary>
        public string StateKind { get => _stateKind; private set => Set(ref _stateKind, value); }
        public string ClockInText { get => _clockInText; private set => Set(ref _clockInText, value); }

        public bool IsTracking
        {
            get => _isTracking;
            private set { if (Set(ref _isTracking, value)) OnPropertyChanged(nameof(NotTracking)); }
        }
        public bool NotTracking => !_isTracking;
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
                            ? "Trackora will start in the tray when you sign in to Windows. Your organization has turned on automatic clock-in, so Trackora clocks you in automatically once it starts and you have accepted the monitoring policy. You can still clock out at any time."
                            : "Trackora will start in the tray when you sign in to Windows. It does not clock you in by itself.")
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
            "and whether you are active or idle. It never records keystrokes, screenshots, window titles, " +
            "websites, passwords or clipboard contents, and it records nothing on breaks or after you clock out.";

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
            }
            Organization = _session.User?.Organization.Name ?? "—";
            var s = _session.Status;
            if (s is not null)
            {
                TodayText = FormatDate(s.ServerTime, s.Timezone);
                StateKind = s.State == WorkState.Working ? "working" : s.State == WorkState.OnBreak ? "break" : "idle";
                StateText = StatusText.StateLabel(s.State);
                AttendanceText = StatusText.AttendanceLabel(s.AttendanceStatus);
                ClockInText = s.FirstClockIn is { } t ? FormatLocal(t, s.Timezone) : "—";
                IsTracking = ActionGuard.IsTrackingActive(s);
                UpdateDurations();
            }
            OnPropertyChanged(nameof(TrayText));
            OnPropertyChanged(nameof(IsWorkSessionActive));
            RaiseCommands();
            StatusChanged?.Invoke(this, EventArgs.Empty);
        }

        private static string FormatLocal(DateTimeOffset t, string ianaZone)
        {
            try
            {
                var zone = TimeZoneInfo.FindSystemTimeZoneById(ianaZone);
                return TimeZoneInfo.ConvertTime(t, zone).ToString("dd MMM yyyy, hh:mm tt");
            }
            catch (Exception) // unknown zone name on this machine: show in the computer's zone
            {
                return t.ToLocalTime().ToString("dd MMM yyyy, hh:mm tt");
            }
        }

        private static string FormatDate(DateTimeOffset t, string ianaZone)
        {
            try { return TimeZoneInfo.ConvertTime(t, TimeZoneInfo.FindSystemTimeZoneById(ianaZone)).ToString("dddd, dd MMM yyyy"); }
            catch (Exception) { return t.ToLocalTime().ToString("dddd, dd MMM yyyy"); }
        }

        private void RaiseCommands()
        {
            ClockInCommand.RaiseCanExecuteChanged();
            ClockOutCommand.RaiseCanExecuteChanged();
            BreakStartCommand.RaiseCanExecuteChanged();
            BreakEndCommand.RaiseCanExecuteChanged();
            RefreshCommand.RaiseCanExecuteChanged();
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

        private async Task OpenDashboardAsync()
        {
            if (_webAppUri is null)
            {
                Info = "No web dashboard address is configured for this app. Ask your administrator, " +
                       "or set TRACKORA_WEB_APP_URL to your Trackora web address.";
                return;
            }

            // Try a one-time SSO handoff so the browser opens already signed in. On any failure, fall
            // back to the plain dashboard URL (the employee simply signs in there as usual).
            Uri target = _webAppUri;
            try
            {
                var code = await _auth.GetDashboardSsoCodeAsync();
                if (!string.IsNullOrWhiteSpace(code))
                {
                    var baseUrl = _webAppUri.ToString().TrimEnd('/');
                    target = new Uri($"{baseUrl}/sso?code={Uri.EscapeDataString(code)}");
                }
            }
            catch (Exception)
            {
                // keep the plain dashboard URL
            }

            try { Process.Start(new ProcessStartInfo(target.ToString()) { UseShellExecute = true }); }
            catch (Exception) { Error = "Could not open the web dashboard."; }
        }
    }
}
