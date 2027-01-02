using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;
using Microsoft.Extensions.Logging;
using Trackora.Core.Activity;
using Trackora.Core.Models;
using Trackora.Core.Session;
using Trackora.Desktop.Mvvm;
using Trackora.Desktop.Activity;

namespace Trackora.Desktop.ViewModels
{
    /// <summary>
    /// What the employee sees about activity tracking: a visible Active / Paused / Stopped indicator,
    /// the current application, active or idle, and the monitoring information screen with the policy.
    /// It also drives the periodic work (ticks, server confirmation, uploads).
    /// </summary>
    public sealed class ActivityMonitorViewModel : ObservableObject, IDisposable
    {
        private static readonly TimeSpan ConfirmEvery = TimeSpan.FromSeconds(30);
        private static readonly TimeSpan FlushEvery = TimeSpan.FromSeconds(30);
        private static readonly TimeSpan IdleLogEvery = TimeSpan.FromSeconds(30);   // diagnostics cadence

        private readonly TrackingCoordinator _coordinator;
        private readonly ActivityTracker _tracker;
        private readonly ActivityUploader _uploader;
        private readonly IActivityQueue _queue;
        private readonly IActivityApi _api;
        private readonly ISessionState _session;
        private readonly Dispatcher _ui;
        private DispatcherTimer? _timer;
        private DateTime _lastConfirm = DateTime.MinValue, _lastFlush = DateTime.MinValue;
        private PolicyInfo? _policy;
        private bool _infoVisible, _busy;
        private string? _message;
        private IdleCountdownWindow? _idleCountdown;
        private IdleReturnWindow? _idleReturn;
        private readonly ILogger _log;
        private TrackingMode? _loggedMode;
        private string? _loggedReason;
        private DateTime _lastIdleLog = DateTime.MinValue;
        private bool _policyPrompted;   // the policy screen was opened automatically once for this sign-in

        public ActivityMonitorViewModel(TrackingCoordinator coordinator, ActivityTracker tracker, ActivityUploader uploader,
            IActivityQueue queue, IActivityApi api, ISessionState session, ILogger<ActivityMonitorViewModel> log)
        {
            _coordinator = coordinator; _tracker = tracker; _uploader = uploader; _queue = queue; _api = api; _session = session;
            _log = log;
            _ui = Dispatcher.CurrentDispatcher;
            _coordinator.Changed += (_, _) => OnUi(OnCoordinatorChanged);
            _tracker.Changed += (_, _) => OnUi(RaiseIndicator);
            _tracker.IdleWarningStarted += untilIdle =>
            {
                _log.LogInformation("Idle countdown started: inactive {Inactive:F0}s (threshold {Warn:F0}s), {Left:F0}s until idle",
                    _tracker.LastIdleSpan?.TotalSeconds ?? -1, _tracker.IdleWarningThreshold.TotalSeconds, untilIdle.TotalSeconds);
                OnUi(() => ShowCountdown(untilIdle));
            };
            _tracker.IdleWarningCanceled += (_, _) =>
            {
                _log.LogInformation("Idle countdown canceled: input resumed (inactive {Inactive:F0}s)", _tracker.LastIdleSpan?.TotalSeconds ?? -1);
                OnUi(CloseCountdown);
            };
            _tracker.IdleConfirmed += (_, _) =>
            {
                _log.LogInformation("Idle confirmed: no input for {Inactive:F0}s, employee is now IDLE", _tracker.LastIdleSpan?.TotalSeconds ?? -1);
                OnUi(CloseCountdown);
            };
            _tracker.ReturnedFromIdle += info =>
            {
                _log.LogInformation("Returned from idle after {Idle:F0}s (idle event {Id}); showing the return dialog",
                    info.IdleDuration.TotalSeconds, info.IdleEventId);
                OnUi(() => ShowReturn(info));
            };
            _session.Changed += (_, _) => OnUi(OnSessionChanged);
            ShowInfoCommand = new AsyncCommand(ShowInfoAsync, null, _ => Message = "Could not load the monitoring information.");
            HideInfoCommand = new RelayCommand(() => IsInfoVisible = false);
            AcceptPolicyCommand = new AsyncCommand(AcceptAsync, () => !_busy && _policy is { Accepted: false },
                _ => Message = "Could not record your acceptance. Please try again.");
        }

        public RelayCommand HideInfoCommand { get; }
        public AsyncCommand ShowInfoCommand { get; }
        public AsyncCommand AcceptPolicyCommand { get; }

        /// <summary>Raised when the indicator changes (the tray listens).</summary>
        public event EventHandler? StateChanged;

        public TrackingMode Mode => _tracker.Mode;
        public string ModeKind => _tracker.Mode switch { TrackingMode.Active => "active", TrackingMode.Paused => "paused", _ => "stopped" };
        public string ModeText => _tracker.Mode switch
        {
            TrackingMode.Active => "Tracking Active",
            TrackingMode.Paused => "Tracking Paused",
            _ => "Tracking Stopped",
        };
        public string Reason => _coordinator.Decision.Reason;

        public string AppText => _tracker.Mode == TrackingMode.Active
            ? (_tracker.IsIdle ? "No application recorded while idle" : (_tracker.CurrentApp is { } app ? (_tracker.CurrentDomain is { } site ? $"{app} · {site}" : app) : "No application in the foreground"))
            : "Not recording";
        public string StateText => _tracker.Mode == TrackingMode.Active ? (_tracker.IsIdle ? "Idle" : "Active") : "—";
        public string IdleRuleText =>
            $"After {FormatSpan(_tracker.IdleWarningThreshold)} without a key press, mouse click or scroll " +
            "(moving the pointer alone does not count), a " +
            $"{FormatSpan(_tracker.IdleCountdown)} on-screen countdown warns you before you are counted as idle. " +
            "When you return you can keep that time as idle, or say you were working and give a reason for your admin to approve.";

        public int QueuedCount => _queue.Count;
        public string UploadText
        {
            get
            {
                if (_uploader.LastError is not null && _queue.Count > 0)
                    return $"{_queue.Count} event(s) saved on this PC, waiting to upload (server not reachable).";
                if (_queue.Count > 0) return $"{_queue.Count} event(s) waiting to upload.";
                return _uploader.LastSuccess is { } t ? $"All activity uploaded (last {t.ToLocalTime():hh:mm tt})." : "Nothing waiting to upload.";
            }
        }

        public bool NeedsPolicy => _session.IsAuthenticated && _coordinator.LastServerStatus is { PolicyAccepted: false };

        /// <summary>Server-confirmed acceptance of the current monitoring policy (from the tracking-status
        /// endpoint). False until the server confirms it, so callers that gate on it fail closed.</summary>
        public bool ServerPolicyAccepted => _coordinator.LastServerStatus is { PolicyAccepted: true };
        public bool IsInfoVisible { get => _infoVisible; private set => Set(ref _infoVisible, value); }
        public string? Message { get => _message; private set { if (Set(ref _message, value)) OnPropertyChanged(nameof(HasMessage)); } }
        public bool HasMessage => !string.IsNullOrEmpty(_message);

        public string PolicyTitle => _policy?.Title ?? "Monitoring information";
        public string PolicySummary => _policy?.Summary ?? "Loading…";
        public string PolicyVersion => _policy is null ? "" : $"Policy version {_policy.Version}";
        public IReadOnlyList<string> Collected => _policy?.Collected ?? Array.Empty<string>();
        public IReadOnlyList<string> NotCollected => _policy?.NotCollected ?? Array.Empty<string>();
        public IReadOnlyList<string> Purposes => _policy?.Purposes ?? Array.Empty<string>();
        public IReadOnlyList<string> ScreenSharing => _policy?.ScreenSharing ?? Array.Empty<string>();
        public bool HasScreenSharing => ScreenSharing.Count > 0;
        /// <summary>The live-viewing heading must match the policy: v3 is consent-only, v4 allows authorized direct views.</summary>
        public string ScreenSharingHeading => _policy is { DirectMonitoring: true }
            ? "Live screen monitoring by authorized administrators"
            : "Live screen sharing (only when you approve)";
        public string DirectMonitoringNotice => _policy is { DirectMonitoring: true, DirectMonitoringEffectiveAt: { } at }
            ? $"Takes effect on {at.ToLocalTime():dd MMM yyyy, HH:mm}. You are told on screen every time, with the viewer's name and reason, and you can stop it."
            : _policy is { DirectMonitoring: true } ? "You are told on screen every time, with the viewer's name and reason, and you can stop it." : "";
        public IReadOnlyList<string> AuditAndRetention => _policy?.AuditAndRetention ?? Array.Empty<string>();
        public bool HasAuditAndRetention => AuditAndRetention.Count > 0;
        public IReadOnlyList<string> EmployeeRights => _policy?.EmployeeRights ?? Array.Empty<string>();
        public bool HasEmployeeRights => EmployeeRights.Count > 0;
        public IReadOnlyList<string> SensitiveInformation => _policy?.SensitiveInformation ?? Array.Empty<string>();
        public bool HasSensitiveInformation => SensitiveInformation.Count > 0;
        public bool PolicyAccepted => _policy?.Accepted ?? false;
        public bool CanAccept => _policy is { Accepted: false };
        public string AcceptedText => _policy is { Accepted: true } p
            ? $"You accepted this policy{(p.AcceptedAt is { } at ? " on " + at.ToLocalTime().ToString("dd MMM yyyy") : "")}."
            : "You have not accepted this policy yet. Nothing is recorded until you do.";

        public void Start()
        {
            if (_timer is not null) return;
            _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
            _timer.Tick += (_, _) => OnTimer();
            _timer.Start();
            _ = ConfirmAsync();
        }

        /// <summary>
        /// Today's own totals from the server (active, idle, apps with websites). Uploads what is queued first so
        /// the numbers include the last few minutes. Null when offline or not allowed (the Home tab keeps its last value).
        /// </summary>
        public async Task<MyActivitySummaryDto?> TryGetTodaySummaryAsync()
        {
            if (!_session.IsAuthenticated) return null;
            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                if (_queue.Count > 0) await _coordinator.FlushAsync(force: false, cts.Token);
                return await _api.GetMyTodaySummaryAsync(cts.Token);
            }
            catch (Exception ex)
            {
                _log.LogDebug("Today's activity summary not available: {Error}", ex.GetType().Name);
                return null;
            }
        }

        /// <summary>My unread in-app notifications (task assigned, idle time approved/rejected, rework …). Null when offline.</summary>
        public async Task<IReadOnlyList<NotificationDto>?> TryGetUnreadNotificationsAsync()
        {
            if (!_session.IsAuthenticated) return null;
            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                return await _api.GetMyUnreadNotificationsAsync(cts.Token);
            }
            catch (Exception ex)
            {
                _log.LogDebug("Notifications not available: {Error}", ex.GetType().Name);
                return null;
            }
        }

        public async Task<IReadOnlyList<NotificationDto>?> TryGetNotificationsAsync()
        {
            if (!_session.IsAuthenticated) return null;
            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                return await _api.GetMyNotificationsAsync(cts.Token);
            }
            catch (Exception ex) { _log.LogDebug("Notifications not available: {Error}", ex.GetType().Name); return null; }
        }

        public async Task<int?> TryGetUnreadNotificationCountAsync()
        {
            if (!_session.IsAuthenticated) return null;
            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                return await _api.GetUnreadNotificationCountAsync(cts.Token);
            }
            catch (Exception ex) { _log.LogDebug("Unread count not available: {Error}", ex.GetType().Name); return null; }
        }

        public async Task<bool> TryMarkNotificationReadAsync(Guid id)
        {
            if (!_session.IsAuthenticated) return false;
            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                await _api.MarkNotificationReadAsync(id, cts.Token);
                return true;
            }
            catch (Exception ex) { _log.LogDebug("Could not mark a notification read: {Error}", ex.GetType().Name); return false; }
        }

        public async Task<bool> TryMarkAllNotificationsReadAsync()
        {
            if (!_session.IsAuthenticated) return false;
            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                await _api.MarkAllNotificationsReadAsync(cts.Token);
                return true;
            }
            catch (Exception ex)
            {
                _log.LogDebug("Could not mark notifications read: {Error}", ex.GetType().Name);
                return false;
            }
        }

        /// <summary>Shows a short message under the clocks and clears it after a few seconds.</summary>
        private void Flash(string text)
        {
            Message = text;
            var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(8) };
            timer.Tick += (_, _) => { timer.Stop(); if (Message == text) Message = null; };
            timer.Start();
        }

        /// <summary>Idle time of the CURRENT away period not yet uploaded (0 when active).</summary>
        public TimeSpan LiveIdle
        {
            get
            {
                if (_tracker.Mode != TrackingMode.Active || !_tracker.IsIdle || _tracker.LastInputAt is not { } last) return TimeSpan.Zero;
                var span = DateTimeOffset.UtcNow - (last + _tracker.IdleThreshold);
                return span > TimeSpan.Zero ? span : TimeSpan.Zero;
            }
        }

        public bool IsIdleNow => _tracker.Mode == TrackingMode.Active && _tracker.IsIdle;

        /// <summary>Stops recording and tries once, briefly, to upload what is left (sign-out, exit).</summary>
        public async Task StopAndFlushAsync()
        {
            _tracker.Stop();
            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                await _coordinator.FlushAsync(force: true, cts.Token);
            }
            catch (Exception) { /* stays queued on disk for the next sign-in */ }
        }

        public void Dispose()
        {
            _timer?.Stop();
            _timer = null;
            CloseCountdown();
            _idleReturn?.CloseQuietly();
            _idleReturn = null;
        }

        private void OnTimer()
        {
            _coordinator.Tick();
            RaiseIndicator();
            var now = DateTime.UtcNow;
            LogIdleSample(now);
            if (now - _lastConfirm > ConfirmEvery) _ = ConfirmAsync();
            if (_queue.Count > 0 && (now - _lastFlush > FlushEvery || _queue.Count >= 100)) _ = FlushAsync();
        }

        private void OnSessionChanged()
        {
            if (!_session.IsAuthenticated) _policyPrompted = false;   // ask again after the next sign-in
            // Clocked in (or back from a break) but not recording yet: ask the server straight away.
            if (_session.IsAuthenticated && _session.Status?.State == WorkState.Working && _tracker.Mode != TrackingMode.Active)
                _ = ConfirmAsync();
            RaiseIndicator();
        }

        private void OnCoordinatorChanged()
        {
            LogDecision();
            PromptPolicyIfNeeded();
            if (_tracker.Mode != TrackingMode.Active) CloseCountdown(); // break / clock-out / sign-out overrides idle detection
            RaiseIndicator();
            if (_tracker.Mode != TrackingMode.Active && _queue.Count > 0) _ = FlushAsync(force: true); // clock-out / break: send what was recorded
        }

        private async Task ConfirmAsync()
        {
            _lastConfirm = DateTime.UtcNow;
            try { await _coordinator.RefreshAsync(); }
            catch (ApiException ex) { _log.LogWarning("Tracking confirmation failed: {Kind}", ex.Kind); /* session expiry is routed by ISessionEvents */ }
            OnUi(() => { LogDecision(); PromptPolicyIfNeeded(); RaiseIndicator(); });
        }

        private async Task FlushAsync(bool force = false)
        {
            _lastFlush = DateTime.UtcNow;
            try { await _coordinator.FlushAsync(force); } catch (Exception) { /* retried later */ }
            OnUi(RaiseIndicator);
        }

        private async Task ShowInfoAsync()
        {
            Message = null;
            IsInfoVisible = true;
            _policy = await _api.GetPolicyAsync();
            RaisePolicy();
        }

        private async Task AcceptAsync()
        {
            if (_policy is null) return;
            _busy = true; AcceptPolicyCommand.RaiseCanExecuteChanged();
            try
            {
                _policy = await _api.AcceptPolicyAsync(_policy.Version);
                Message = null;
                RaisePolicy();
                await ConfirmAsync();
            }
            finally { _busy = false; AcceptPolicyCommand.RaiseCanExecuteChanged(); }
        }

        private void RaisePolicy()
        {
            foreach (var n in new[] { nameof(PolicyTitle), nameof(PolicySummary), nameof(PolicyVersion), nameof(Collected),
                         nameof(NotCollected), nameof(Purposes), nameof(ScreenSharing), nameof(HasScreenSharing), nameof(PolicyAccepted), nameof(CanAccept), nameof(AcceptedText),
                         nameof(ScreenSharingHeading), nameof(DirectMonitoringNotice), nameof(AuditAndRetention), nameof(HasAuditAndRetention),
                         nameof(EmployeeRights), nameof(HasEmployeeRights), nameof(SensitiveInformation), nameof(HasSensitiveInformation) })
                OnPropertyChanged(n);
            AcceptPolicyCommand.RaiseCanExecuteChanged();
            RaiseIndicator();
        }

        private void RaiseIndicator()
        {
            foreach (var n in new[] { nameof(Mode), nameof(ModeKind), nameof(ModeText), nameof(Reason), nameof(AppText),
                         nameof(StateText), nameof(IdleRuleText), nameof(QueuedCount), nameof(UploadText), nameof(NeedsPolicy) })
                OnPropertyChanged(n);
            StateChanged?.Invoke(this, EventArgs.Empty);
        }

        private void ShowCountdown(TimeSpan untilIdle)
        {
            if (_tracker.Mode != TrackingMode.Active || _idleCountdown is not null)
            {
                _log.LogWarning("Idle countdown not shown: mode {Mode}, countdown already open {Open}", _tracker.Mode, _idleCountdown is not null);
                return;
            }
            try
            {
                _idleCountdown = new IdleCountdownWindow(untilIdle);
                _idleCountdown.Closed += (s, _) => { if (ReferenceEquals(_idleCountdown, s)) _idleCountdown = null; }; // closed by the user
                _idleCountdown.Show();
                _log.LogInformation("Idle countdown window shown");
            }
            catch (Exception ex)
            {
                _idleCountdown = null;
                _log.LogError(ex, "Idle countdown window could not be shown");
            }
        }

        private void CloseCountdown()
        {
            _idleCountdown?.CloseQuietly();
            _idleCountdown = null;
        }

        private void ShowReturn(IdleReturn info)
        {
            _idleReturn?.CloseQuietly();
            _idleReturn = new IdleReturnWindow(info.IdleDuration);
            _idleReturn.Answered += async (_, reason) =>
            {
                _idleReturn = null;
                if (reason is not null) await RequestApprovalAsync(info.IdleEventId, reason);
            };
            _idleReturn.Show();
            _idleReturn.Activate();
        }

        private async Task RequestApprovalAsync(Guid idleEventId, string reason)
        {
            try
            {
                await _coordinator.FlushAsync(force: true);   // make sure the idle segment is on the server first
                await _api.RequestIdleAsWorkAsync(idleEventId, reason);
                _log.LogInformation("Idle event {Id} sent for approval as work", idleEventId);
                OnUi(() => Flash("Sent to your admin for approval. You will get a Windows notification when they decide."));
            }
            catch (Exception ex)
            {
                _log.LogWarning("Idle event {Id} could not be sent for approval: {Error}", idleEventId, ex.GetType().Name + ": " + ex.Message);
                OnUi(() => Message = "Could not send your request. You can send it later from the Activity page on the web dashboard.");
            }
        }

        /// <summary>
        /// Tracking (and idle detection) cannot start until the employee accepts the current policy version.
        /// Open the policy screen once per sign-in so the employee sees it; acceptance is still their own click.
        /// </summary>
        private void PromptPolicyIfNeeded()
        {
            if (!NeedsPolicy || _policyPrompted || IsInfoVisible) return;
            _policyPrompted = true;
            _log.LogInformation("Opening the monitoring policy: version {Version} must be accepted before tracking starts",
                _coordinator.LastServerStatus?.PolicyVersion);
            _ = OpenPolicyAsync();
        }

        private async Task OpenPolicyAsync()
        {
            try { await ShowInfoAsync(); }
            catch (Exception ex)
            {
                _log.LogWarning("Could not load the monitoring policy: {Error}", ex.GetType().Name);
                Message = "Could not load the monitoring information.";
            }
        }

        /// <summary>Diagnostics: log each change of tracking mode/reason (e.g. "Stopped: Accept the monitoring policy").</summary>
        private void LogDecision()
        {
            var mode = _tracker.Mode; var reason = _coordinator.Decision.Reason;
            if (mode == _loggedMode && reason == _loggedReason) return;
            _loggedMode = mode; _loggedReason = reason;
            var server = _coordinator.LastServerStatus;
            _log.Log(mode == TrackingMode.Active ? LogLevel.Information : LogLevel.Warning,
                "Tracking {Mode}: {Reason} (server allowed={Allowed}, reason={ServerReason}, policyAccepted={Policy}, policyVersion={Version})",
                mode, reason, server?.Allowed, server?.Reason, server?.PolicyAccepted, server?.PolicyVersion);
            if (mode == TrackingMode.Active)
                _log.LogInformation("Idle rule: countdown after {Warn:F0}s without input, idle after a further {Countdown:F0}s",
                    _tracker.IdleWarningThreshold.TotalSeconds, _tracker.IdleCountdown.TotalSeconds);
        }

        /// <summary>Diagnostics: last input time and inactivity, every 30 s while recording.</summary>
        private void LogIdleSample(DateTime now)
        {
            if (_tracker.Mode != TrackingMode.Active || now - _lastIdleLog < IdleLogEvery) return;
            _lastIdleLog = now;
            _log.LogInformation("Idle check: last input {LastInput:HH:mm:ss}Z, inactive {Inactive:F0}s, warning {Warning}, idle {Idle}",
                _tracker.LastInputAt?.UtcDateTime, _tracker.LastIdleSpan?.TotalSeconds ?? -1, _tracker.IsWarning, _tracker.IsIdle);
        }

        private void OnUi(Action a)
        {
            if (_ui.CheckAccess()) a(); else _ui.BeginInvoke(a);
        }

        private static string FormatSpan(TimeSpan s) =>
            s.TotalMinutes >= 1 && s.TotalSeconds % 60 == 0 ? $"{(int)s.TotalMinutes} minute{((int)s.TotalMinutes == 1 ? "" : "s")}" : $"{(int)s.TotalSeconds} seconds";
    }
}
