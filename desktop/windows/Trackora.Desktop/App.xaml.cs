using System;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Trackora.Core.Abstractions;
using Trackora.Core.Activity;
using Trackora.Infrastructure.Activity;
using Trackora.Infrastructure.Windows;
using Trackora.Core.Session;
using Trackora.Core.ScreenShare;
using Trackora.Core.Recording;
using Trackora.Desktop.Recording;
using Trackora.Infrastructure.Recording;
using Trackora.Desktop.ScreenShare;
using Trackora.Desktop.Services;
using Trackora.Desktop.ViewModels;
using Trackora.Infrastructure.Configuration;
using Trackora.Infrastructure.Http;
using Trackora.Infrastructure.Logging;
using Trackora.Infrastructure.Security;
using Trackora.Infrastructure.ScreenShare;
using Trackora.Infrastructure.Services;

namespace Trackora.Desktop
{
    public partial class App : Application
    {
        private const string MutexName = @"Local\Trackora.Desktop.SingleInstance";
        private const string ShowEventName = @"Local\Trackora.Desktop.Show";

        private Mutex? _mutex;
        private EventWaitHandle? _showEvent;
        private ServiceProvider? _services;
        private TrayService? _tray;
        private MainWindow? _window;
        private MainViewModel? _main;
        private ILogger<App>? _log;
        private RecordingCoordinator? _recording;
        private System.Windows.Threading.DispatcherTimer? _recordingTimer;
        private bool _exiting;
        private bool _trayHintShown;

        protected override void OnStartup(StartupEventArgs e)
        {
            base.OnStartup(e);
            ShutdownMode = ShutdownMode.OnExplicitShutdown;

            if (e.Args.Any(a => string.Equals(a, "--screen-share-selftest", StringComparison.OrdinalIgnoreCase)))
            {
                _ = RunScreenShareSelfTestAsync(); // separate check; signs in to nothing and sends nothing
                return;
            }

            if (e.Args.Any(a => string.Equals(a, "--recording-selftest", StringComparison.OrdinalIgnoreCase)))
            {
                _ = RunRecordingSelfTestAsync(); // separate check; signs in to nothing and sends nothing
                return;
            }

            _mutex = new Mutex(true, MutexName, out var isFirst);
            _showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ShowEventName);
            if (!isFirst)
            {
                _showEvent.Set(); // ask the running instance to show its window
                Shutdown();
                return;
            }

            ApiOptions options;
            try { options = ApiOptions.FromEnvironment(); }
            catch (InvalidOperationException ex)
            {
                MessageBox.Show(ex.Message, "Trackora configuration", MessageBoxButton.OK, MessageBoxImage.Error);
                Shutdown();
                return;
            }

            _services = BuildServices(options);
            _log = _services.GetRequiredService<ILogger<App>>();
            _log.LogInformation("Trackora desktop started (API {Host}, secure={Secure})", options.BaseUri.Host, options.IsSecure);

            AppDomain.CurrentDomain.UnhandledException += (s, ev) =>
            {
                _log?.LogError(ev.ExceptionObject as Exception, "AppDomain unhandled exception");
            };
            DispatcherUnhandledException += (s, ev) =>
            {
                _log?.LogError(ev.Exception, "Dispatcher unhandled exception");
            };

            try
            {
                _main = _services.GetRequiredService<MainViewModel>();
                _window = new MainWindow { DataContext = _main };
                _window.HideRequested += OnWindowHidden;

                _tray = new TrayService();
                _tray.OpenRequested += (_, _) => ShowMainWindow();
                _tray.LogoutRequested += async (_, _) => { if (_main is not null) await _main.LogoutAsync(); };
                _tray.ExitRequested += (_, _) => ExitApplication();
                _main.StateChanged += (_, _) => RefreshTray();
                _main.Notice += (_, message) => _tray?.Notify("Trackora screen sharing", message);
                RefreshTray();

                var startInTray = e.Args.Any(a => string.Equals(a, "--tray", StringComparison.OrdinalIgnoreCase));
                if (!startInTray) ShowMainWindow();

                var listener = new Thread(WaitForShowRequests) { IsBackground = true, Name = "TrackoraShowListener" };
                listener.Start();

                // Work-session recording: off unless the server allows it for this employee (see Trackora.Core/Recording).
                _recording = _services.GetRequiredService<RecordingCoordinator>();
                _recordingTimer = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
                _recordingTimer.Tick += async (_, _) =>
                {
                    try { await _recording.TickAsync(); _ = UploadRecordingsAsync(); }
                    catch (Exception ex) { _log?.LogWarning("Screen recording step failed: {Error}", ex.GetType().Name); }
                };
                _recordingTimer.Start();

                _ = InitializeAsync();
            }
            catch (Exception ex)
            {
                _log?.LogError(ex, "Fatal error initializing UI or services");
                throw;
            }
        }

        private async Task UploadRecordingsAsync()
        {
            // Off the UI thread: reading, encrypting and sending a segment must not make the window stutter.
            try { await Task.Run(() => _recording!.UploadAsync()); }
            catch (Exception ex) { _log?.LogWarning("Recording upload failed: {Error}", ex.GetType().Name); }
        }

        private async Task InitializeAsync()
        {
            try
            {
                await _main!.InitializeAsync();
                if (_window is not null && !_main.CanMinimizeOrClose)
                    Dispatcher.Invoke(ShowMainWindow);
            }
            catch (Exception ex)
            {
                _log?.LogError(ex, "Startup initialization failed");
                Dispatcher.Invoke(ShowMainWindow);
            }
        }

        private static ServiceProvider BuildServices(ApiOptions options)
        {
            var sc = new ServiceCollection();
            sc.AddLogging(b => b.AddProvider(new FileLoggerProvider()).SetMinimumLevel(LogLevel.Information));
            sc.AddSingleton(options);
            sc.AddSingleton<ISecureTokenStore>(new DpapiTokenStore());
            sc.AddSingleton<ISessionState, SessionState>();
            sc.AddSingleton<SessionEvents>();
            sc.AddSingleton<ISessionEvents>(sp => sp.GetRequiredService<SessionEvents>());
            sc.AddSingleton(sp => new TokenManager(sp.GetRequiredService<ISecureTokenStore>()));
            sc.AddSingleton(_ => new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { BaseAddress = options.BaseUri, Timeout = TimeSpan.FromSeconds(20) });
            sc.AddSingleton<IApiClient, ApiClient>();
            sc.AddSingleton<IAuthService, AuthService>();
            sc.AddSingleton<IEmployeeProfileService, EmployeeProfileService>();
            sc.AddSingleton<ISessionStatusService, SessionStatusService>();
            sc.AddSingleton<IMyTaskService, MyTaskService>();
            sc.AddSingleton<IAttendanceService, AttendanceService>();
            sc.AddSingleton<IStartupRegistration>(
                new WindowsStartupRegistration(Environment.ProcessPath ?? "Trackora.exe"));
            // Activity monitoring (disclosed, policy-gated; see Trackora.Core/Activity).
            sc.AddSingleton<ServerAlignedTime>();
            sc.AddSingleton<ITimeSource>(sp => sp.GetRequiredService<ServerAlignedTime>());
            sc.AddSingleton<IForegroundAppProvider, WindowsForegroundAppProvider>();
            // Idle detection ignores bare mouse movement (only clicks, scroll and key presses count).
            // Set TRACKORA_IDLE_IGNORE_MOUSE_MOVE=false to fall back to the simple any-input behaviour.
            sc.AddSingleton<IIdleTimeProvider>(sp =>
                string.Equals(Environment.GetEnvironmentVariable("TRACKORA_IDLE_IGNORE_MOUSE_MOVE"), "false", StringComparison.OrdinalIgnoreCase)
                    ? new WindowsIdleTimeProvider()
                    : new WindowsMeaningfulInputProvider(sp.GetRequiredService<ILogger<WindowsMeaningfulInputProvider>>()));
            sc.AddSingleton<IActivityQueue>(sp => new FileActivityQueue(
                System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Trackora", "activity-queue.bin"),
                sp.GetRequiredService<ILogger<FileActivityQueue>>()));
            sc.AddSingleton<ActivityApi>();
            sc.AddSingleton<IActivityApi>(sp => sp.GetRequiredService<ActivityApi>());
            // Each application's own icon and product name, sent once (disclosed in the monitoring policy).
            sc.AddSingleton<IAppIconApi>(sp => sp.GetRequiredService<ActivityApi>());
            sc.AddSingleton<IAppIconProvider, WindowsAppIconProvider>();
            sc.AddSingleton<AppIconSync>();
            sc.AddSingleton(_ => ActivityTrackerOptions.FromEnvironment());
            // Website DOMAIN of the browser's active tab (disclosed in the policy; only while the server allows it).
            sc.AddSingleton<BrowserDomainReader>();
            sc.AddSingleton<IBrowserDomainProvider>(sp => sp.GetRequiredService<BrowserDomainReader>());
            sc.AddSingleton(sp => new ActivityTracker(
                sp.GetRequiredService<IForegroundAppProvider>(), sp.GetRequiredService<IIdleTimeProvider>(),
                sp.GetRequiredService<ITimeSource>(), sp.GetRequiredService<IActivityQueue>(),
                sp.GetRequiredService<ActivityTrackerOptions>(), sp.GetRequiredService<IBrowserDomainProvider>()));
            sc.AddSingleton<ActivityUploader>();
            sc.AddSingleton(sp => new TrackingCoordinator(
                sp.GetRequiredService<ISessionState>(), sp.GetRequiredService<IActivityApi>(),
                sp.GetRequiredService<ActivityTracker>(), sp.GetRequiredService<ActivityUploader>(),
                sp.GetRequiredService<ITimeSource>(), sp.GetRequiredService<ServerAlignedTime>().Sync,
                icons: sp.GetRequiredService<AppIconSync>()));
            sc.AddSingleton<ActivityMonitorViewModel>();
            // Live screen sharing, consent requests: only after the employee approves each request (see Trackora.Core/ScreenShare).
            sc.AddSingleton<IScreenShareApi, ScreenShareApi>();
            sc.AddSingleton<WebViewScreenPublisher>();
            sc.AddSingleton<IScreenPublisher>(sp => sp.GetRequiredService<WebViewScreenPublisher>());
            // Direct live views (policy v4, organization authorization in force; decided by the server): native Windows
            // capture + LiveKit's native client, always with the red notice and Stop Sharing. Never Chromium auto-select.
            sc.AddSingleton<ScreenShareDirectIndicator>();
            sc.AddSingleton<IDirectViewIndicator>(sp => sp.GetRequiredService<ScreenShareDirectIndicator>());
            sc.AddSingleton<IDirectScreenPublisher>(sp => new NativeScreenPublisher(
                () => new Trackora.Infrastructure.Windows.GdiScreenCapture(), sp.GetRequiredService<ILogger<NativeScreenPublisher>>()));
            sc.AddSingleton(sp => new ScreenShareCoordinator(
                sp.GetRequiredService<IScreenShareApi>(), sp.GetRequiredService<IScreenPublisher>(),
                sp.GetRequiredService<ISessionState>(), sp.GetRequiredService<ITimeSource>(),
                sp.GetRequiredService<IDirectScreenPublisher>(), sp.GetRequiredService<IDirectViewIndicator>()));
            sc.AddSingleton<ScreenShareViewModel>();
            // Work-session screen recording (disclosed in the policy; the server decides). Video goes encrypted to the storage.
            sc.AddSingleton<IRecordingIndicator>(_ => new RecordingIndicator());
            sc.AddSingleton<IRecordingApi>(sp => new RecordingApi(sp.GetRequiredService<IApiClient>(),
                new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromMinutes(10) }));
            sc.AddSingleton<IRecordingQueue>(sp => new FileRecordingQueue(
                System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Trackora", "recordings"),
                sp.GetRequiredService<ILogger<FileRecordingQueue>>()));
            sc.AddSingleton<ISegmentRecorder>(sp => NewSegmentRecorder(sp.GetRequiredService<ILogger<SegmentRecorder>>()));
            sc.AddSingleton(sp =>
            {
                var ui = System.Windows.Threading.Dispatcher.CurrentDispatcher;
                var log = sp.GetRequiredService<ILogger<RecordingCoordinator>>();
                return new RecordingCoordinator(
                    sp.GetRequiredService<ISessionState>(), sp.GetRequiredService<IRecordingApi>(),
                    sp.GetRequiredService<ISegmentRecorder>(), sp.GetRequiredService<IRecordingIndicator>(),
                    sp.GetRequiredService<IRecordingQueue>(), sp.GetRequiredService<ITimeSource>(),
                    action => ui.BeginInvoke(action), sp.GetRequiredService<ServerAlignedTime>().Sync,
                    message => log.LogInformation("{Message}", message));
            });
            sc.AddSingleton<MainViewModel>();
            return sc.BuildServiceProvider();
        }

        private static SegmentRecorder NewSegmentRecorder(ILogger? log) => new(
            maxWidth => new GdiScreenCapture(maxWidth),
            (width, height, o) => new MediaFoundationVideoSink(width, height, o.Fps, o.BitrateKbps), log);

        private void WaitForShowRequests()
        {
            while (_showEvent is not null)
            {
                try { _showEvent.WaitOne(); }
                catch (ObjectDisposedException) { return; }
                Dispatcher.BeginInvoke(new Action(ShowMainWindow));
            }
        }

        private void RefreshTray()
        {
            if (_tray is null || _main is null) return;
            _tray.Update(_main.IsSignedIn, _main.IsWorkSessionActive, _main.TrayText);
        }

        private void ShowMainWindow()
        {
            if (_window is null) return;
            _window.Show();
            if (_window.WindowState == WindowState.Minimized) _window.WindowState = WindowState.Normal;
            _window.Activate();
        }

        private void OnWindowHidden(object? sender, EventArgs e)
        {
            if (_tray is null) return;
            var active = _main?.IsWorkSessionActive == true;
            if (!active && _trayHintShown) return; // idle: one reminder is enough
            _trayHintShown = true;
            _tray.Notify("Trackora is still running",
                active
                    ? "Your work session is still active and Trackora keeps recording the foreground application and idle time. Closing the window does not clock you out. Use the tray icon to open, log out or exit."
                    : "Trackora stays in the notification area. Use the tray icon to open, log out or exit.");
        }

        private async void ExitApplication()
        {
            if (_main is { IsWorkSessionActive: true })
            {
                var answer = MessageBox.Show(
                    "You are still clocked in. Exiting Trackora does NOT clock you out.\n\nExit anyway?",
                    "Trackora", MessageBoxButton.YesNo, MessageBoxImage.Warning);
                if (answer != MessageBoxResult.Yes) return;
            }
            _exiting = true;
            try { if (_main is not null) await Task.WhenAny(_main.StopScreenShareAsync(), Task.Delay(3000)); }
            catch (Exception) { /* the server also ends it when heartbeats stop */ }
            _recordingTimer?.Stop();
            try { if (_recording is not null) await Task.WhenAny(_recording.StopAsync(), Task.Delay(5000)); }
            catch (Exception) { /* at most the last segment is lost */ }
            // Task.Run keeps the wait off the UI thread's synchronization context (no deadlock).
            try { if (_main is not null) Task.Run(() => _main.StopTrackingAsync()).Wait(TimeSpan.FromSeconds(6)); }
            catch (Exception) { /* whatever is left stays queued on disk */ }
            _window?.AllowClose();
            _log?.LogInformation("Trackora desktop exiting");
            _tray?.Dispose();
            _showEvent?.Dispose();
            _showEvent = null;
            try { _mutex?.ReleaseMutex(); } catch (ApplicationException) { }
            _services?.Dispose();
            Shutdown();
        }

        /// <summary>
        /// "Trackora.exe --screen-share-selftest": checks that WebView2 and the LiveKit client work on this PC.
        /// The employee picks a screen, it is captured for 2 seconds and sent nowhere. The report is saved to
        /// %LOCALAPPDATA%\Trackora\screenshare-selftest.txt.
        /// </summary>
        private async Task RunScreenShareSelfTestAsync()
        {
            string report;
            try
            {
                var publisher = new WebViewScreenPublisher(Microsoft.Extensions.Logging.Abstractions.NullLogger<WebViewScreenPublisher>.Instance);
                report = await publisher.SelfTestAsync();
            }
            catch (Exception ex) { report = $"{{\"error\":\"{ex.GetType().Name}: {ex.Message.Replace("\"", "'")}\"}}"; }
            var path = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Trackora", "screenshare-selftest.txt");
            try
            {
                System.IO.Directory.CreateDirectory(System.IO.Path.GetDirectoryName(path)!);
                System.IO.File.WriteAllText(path, $"{DateTimeOffset.Now:o}\r\n{report}\r\n");
            }
            catch (Exception) { /* still shown below */ }
            MessageBox.Show(report + "\n\nSaved to " + path, "Trackora screen-sharing self-test");
            Shutdown();
        }

        /// <summary>
        /// "Trackora.exe --recording-selftest": records this screen for 5 seconds, with the badge, to
        /// %LOCALAPPDATA%\Trackora\recording-selftest.mp4 and sends it nowhere. Use it to check the encoder on a new PC.
        /// </summary>
        private async Task RunRecordingSelfTestAsync()
        {
            var folder = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Trackora");
            var path = System.IO.Path.Combine(folder, "recording-selftest.mp4");
            string report;
            var indicator = new RecordingIndicator();
            try
            {
                var visible = indicator.Show();
                await Task.Delay(600);
                var options = new RecordingStatusDto(true, "OK", Guid.Empty, 300, 5, 300, 1280, DateTimeOffset.UtcNow);
                var segment = NewSegmentRecorder(null).Start(options, () => indicator.IsVisibleToEmployee)
                              ?? throw new InvalidOperationException("The screen could not be captured.");
                await Task.Delay(5000);
                var video = await segment.FinishAsync();
                if (video is null)
                    report = $"FAILED: no video (badge visible: {visible}, reason: {segment.EndedReason ?? "no frames"}).\n\n"
                             + await Task.Run(() => MediaFoundationVideoSink.Diagnose(1280, 720, 5, 300));
                else
                {
                    System.IO.Directory.CreateDirectory(folder);
                    await System.IO.File.WriteAllBytesAsync(path, video);
                    report = $"OK: {segment.Captured.TotalSeconds:F1} seconds, {video.Length / 1024} KB. Play this file to check it, then delete it:\n{path}";
                }
            }
            catch (Exception ex)
            {
                report = $"FAILED: {ex.Message}\n\n" + await Task.Run(() => MediaFoundationVideoSink.Diagnose(1280, 720, 5, 300));
            }
            indicator.Close();
            MessageBox.Show(report, "Trackora recording self-test");
            Shutdown();
        }

        protected override void OnExit(ExitEventArgs e)
        {
            if (!_exiting) _tray?.Dispose();
            base.OnExit(e);
        }
    }
}
