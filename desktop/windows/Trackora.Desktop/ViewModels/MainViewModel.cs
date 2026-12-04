using System;
using System.Threading.Tasks;
using System.Windows.Threading;
using Trackora.Core.Abstractions;
using Trackora.Core.Models;
using Trackora.Core.Session;
using Trackora.Desktop.Mvvm;
using Trackora.Desktop.ScreenShare;
using Trackora.Infrastructure.Configuration;

namespace Trackora.Desktop.ViewModels
{
    /// <summary>Owns navigation between the sign-in screen and the dashboard.</summary>
    public sealed class MainViewModel : ObservableObject
    {
        private readonly IAuthService _auth;
        private readonly IEmployeeProfileService _profiles;
        private readonly ISessionStatusService _status;
        private readonly IAttendanceService _attendance;
        private readonly IMyTaskService _myTasks;
        private readonly IStartupRegistration _startup;
        private readonly ISessionState _session;
        private readonly ApiOptions _options;
        private readonly ActivityMonitorViewModel _monitor;
        private readonly ScreenShareViewModel _share;
        private readonly Dispatcher _ui;
        private object? _current;
        private DashboardViewModel? _dashboard;

        public MainViewModel(IAuthService auth, IEmployeeProfileService profiles, ISessionStatusService status,
            IAttendanceService attendance, IMyTaskService myTasks, IStartupRegistration startup, ISessionState session,
            ISessionEvents events, ApiOptions options, ActivityMonitorViewModel monitor, ScreenShareViewModel share)
        {
            _share = share;
            _share.StateChanged += (_, _) => RaiseStateChanged();
            _share.Notice += (_, message) => Notice?.Invoke(this, message);
            _monitor = monitor;
            _monitor.StateChanged += (_, _) => RaiseStateChanged();
            _auth = auth; _profiles = profiles; _status = status; _attendance = attendance;
            _myTasks = myTasks;
            _startup = startup; _session = session; _options = options;
            _ui = Dispatcher.CurrentDispatcher;
            events.SessionExpired += (_, _) => _ui.BeginInvoke(new Action(() =>
            {
                _session.Clear();
                ShowLogin("Your session has expired. Please sign in again.");
            }));
        }

        public object? Current { get => _current; private set => Set(ref _current, value); }

        /// <summary>True while the server reports an open work session (used by the tray and the exit prompt).</summary>
        public bool IsWorkSessionActive => _dashboard?.IsWorkSessionActive ?? false;
        public bool IsSignedIn => _session.IsAuthenticated;
        /// <summary>Window Minimize and Close are unlocked only after the employee enters attendance.</summary>
        public bool CanMinimizeOrClose => _dashboard?.HasEnteredAttendance ?? false;

        /// <summary>Raised whenever sign-in state or the tracking state changes.</summary>
        public event EventHandler? StateChanged;

        private void RaiseStateChanged()
        {
            OnPropertyChanged(nameof(CanMinimizeOrClose));
            StateChanged?.Invoke(this, EventArgs.Empty);
        }

        /// <summary>A message for the employee (shown as a tray notification).</summary>
        public event EventHandler<string>? Notice;

        public async Task InitializeAsync()
        {
            ShowLogin(null);
            var user = await _auth.TryRestoreAsync();
            if (user is not null) await ShowDashboardAsync();
        }

        public void ShowLogin(string? message)
        {
            _dashboard?.Dispose();
            _dashboard = null;
            _monitor.Dispose();
            _share.Stop();
            _ = _share.StopAllAsync("Screen sharing stopped because you signed out.");
            Current = new LoginViewModel(_auth, ShowDashboardAsync, message, Services.OrgPreference.Load(), null, Services.OrgPreference.Save);
            RaiseStateChanged();
        }

        private async Task ShowDashboardAsync()
        {
            _dashboard?.Dispose();
            _dashboard = new DashboardViewModel(_profiles, _status, _attendance, _startup, _session, _myTasks, _auth,
                _options.MonitoringPolicyUri, _options.WebAppUri, LogoutAsync);
            _dashboard.StatusChanged += (_, _) => RaiseStateChanged();
            _dashboard.Monitor = _monitor;
            Current = _dashboard;
            _monitor.Start();
            _share.Start();
            RaiseStateChanged();
            try { await _dashboard.StartAsync(); }
            catch (ApiException) { /* SessionExpired is routed through ISessionEvents */ }
        }

        public async Task LogoutAsync()
        {
            var wasWorking = IsWorkSessionActive;
            await _share.StopAllAsync("Screen sharing stopped because you signed out."); // before the token is revoked
            await _monitor.StopAndFlushAsync();   // stop recording first, then try once to upload what is left
            await _auth.LogoutAsync();
            ShowLogin(wasWorking
                ? "You signed out, but your work session is still open. Sign in again to clock out when you finish."
                : null);
        }

        public string TrayText => _dashboard is null
            ? "Trackora – signed out"
            : $"{_dashboard.TrayText} · {_monitor.ModeText}{(_share.TrayText is { } t ? " · " + t : "")}";

        /// <summary>Stops recording at once (used when the app exits).</summary>
        public Task StopTrackingAsync() => _monitor.StopAndFlushAsync();

        /// <summary>Ends a live screen share (must run on the UI thread).</summary>
        public Task StopScreenShareAsync() => _share.StopAllAsync("Screen sharing stopped because Trackora closed.");
    }
}
