using System;
using System.IO;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Logging;
using Microsoft.Web.WebView2.Core;
using Trackora.Core.ScreenShare;

namespace Trackora.Desktop.ScreenShare
{
    /// <summary>
    /// Publishes the screen with the LiveKit JS client inside WebView2 (Chromium's WebRTC and its screen picker).
    ///
    /// Safety:
    /// * the page is a local file served from a private virtual host; navigation anywhere else is blocked;
    /// * screen capture is allowed by the host ONLY while starting an approved share and only while the red indicator
    ///   window is visible on screen (ScreenCaptureStarting); Chromium's own screen picker is always shown, no
    ///   browser flags that pre-select a screen or skip the picker are used;
    /// * camera, microphone and other permissions are always denied; no audio is captured;
    /// * the token is handed to the page in memory and never logged; the LiveKit secret never reaches this app.
    /// The window that hosts WebView2 is the visible sharing indicator (<see cref="ScreenShareBar"/>).
    /// </summary>
    public sealed class WebViewScreenPublisher : IScreenPublisher
    {
        private const string VirtualHost = "trackora-screenshare.local";
        private static readonly string PageUrl = $"https://{VirtualHost}/screenshare.html";
        private static readonly TimeSpan PickerTimeout = TimeSpan.FromSeconds(110); // server allows 120 s to start

        private readonly ILogger<WebViewScreenPublisher> _log;
        private ScreenShareBar? _bar;
        private CoreWebView2? _core;
        private TaskCompletionSource<bool>? _ready;
        private TaskCompletionSource<string>? _start;
        private TaskCompletionSource<string>? _selfTest;
        private bool _captureAllowed;
        private bool _sharing;

        public WebViewScreenPublisher(ILogger<WebViewScreenPublisher> log) => _log = log;

        public event EventHandler<string>? Ended;

        /// <summary>The employee clicked Stop Sharing on the indicator (the coordinator decides what happens).</summary>
        public event EventHandler? StopRequested;

        /// <summary>Why the last start failed, in words the employee can understand.</summary>
        public string? LastError { get; private set; }

        public async Task<bool> StartAsync(PublisherTokenDto token, string viewerName, CancellationToken ct = default)
        {
            await StopAsync();
            LastError = null;
            try
            {
                var core = await OpenAsync(viewerName, selfTest: false);
                if (_bar is not { IsVisibleToEmployee: true })
                    throw new InvalidOperationException("The screen-sharing indicator is not visible; refusing to capture.");
                _start = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
                _captureAllowed = true;
                core.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "start", url = token.Url, token = token.Token }));
                using var reg = ct.Register(() => _start.TrySetResult("cancelled"));
                var finished = await Task.WhenAny(_start.Task, Task.Delay(PickerTimeout));
                _captureAllowed = false;
                var result = finished == _start.Task ? _start.Task.Result : "timeout";
                if (result == "started")
                {
                    _sharing = true;
                    _bar?.SetSharing();
                    _log.LogInformation("Screen sharing started");
                    return true;
                }
                LastError = result switch
                {
                    "cancelled" => "You did not choose a screen, so nothing was shared.",
                    "timeout" => "No screen was chosen in time, so nothing was shared.",
                    _ => "Screen sharing could not start: " + result,
                };
                _log.LogWarning("Screen sharing did not start: {Result}", result.Split(':')[0]);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                LastError = "Screen sharing needs the Microsoft Edge WebView2 Runtime, which is not installed on this PC.";
                _log.LogWarning("WebView2 runtime not found");
            }
            catch (Exception ex)
            {
                LastError = "Screen sharing could not start on this PC.";
                _log.LogError(ex, "Screen sharing start failed");
            }
            await StopAsync();
            return false;
        }

        public Task StopAsync()
        {
            _captureAllowed = false;
            var wasSharing = _sharing;
            _sharing = false;
            try { _core?.PostWebMessageAsJson("{\"type\":\"stop\"}"); } catch (Exception) { /* already closed */ }
            _core = null;
            var bar = _bar;
            _bar = null;
            if (bar is not null)
            {
                bar.AllowClose();
                bar.Close();
                bar.WebView.Dispose(); // ends the browser process: capture cannot outlive this
            }
            if (wasSharing) _log.LogInformation("Screen sharing stopped");
            return Task.CompletedTask;
        }

        /// <summary>
        /// Compatibility check run with "Trackora.exe --screen-share-selftest": loads WebView2 and the LiveKit client,
        /// captures the screen for two seconds and connects nowhere. Returns a JSON report.
        /// </summary>
        public async Task<string> SelfTestAsync()
        {
            string runtime;
            try { runtime = CoreWebView2Environment.GetAvailableBrowserVersionString(); }
            catch (WebView2RuntimeNotFoundException) { return "{\"webview2Runtime\":null,\"error\":\"WebView2 Runtime is not installed\"}"; }
            try
            {
                var core = await OpenAsync("self-test", selfTest: true);
                _selfTest = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
                _captureAllowed = true;
                core.PostWebMessageAsJson("{\"type\":\"selftest\"}");
                var finished = await Task.WhenAny(_selfTest.Task, Task.Delay(PickerTimeout));
                var report = finished == _selfTest.Task ? _selfTest.Task.Result : "{\"error\":\"timed out waiting for the picker\"}";
                return $"{{\"webview2Runtime\":{JsonSerializer.Serialize(runtime)},\"page\":{report}}}";
            }
            finally { await StopAsync(); }
        }

        private async Task<CoreWebView2> OpenAsync(string viewerName, bool selfTest)
        {
            var bar = new ScreenShareBar(viewerName, selfTest);
            bar.StopClicked += (_, _) =>
            {
                if (selfTest) { _selfTest?.TrySetResult("{\"error\":\"stopped by user\"}"); return; }
                StopRequested?.Invoke(this, EventArgs.Empty);
            };
            _bar = bar;
            bar.Show();

            var dataFolder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Trackora", "WebView2");
            var env = await CoreWebView2Environment.CreateAsync(null, dataFolder);
            await bar.WebView.EnsureCoreWebView2Async(env);
            var core = bar.WebView.CoreWebView2;
            _core = core;

            var s = core.Settings;
            s.AreDevToolsEnabled = false;
            s.AreDefaultContextMenusEnabled = false;
            s.AreBrowserAcceleratorKeysEnabled = false;
            s.IsStatusBarEnabled = false;
            s.IsZoomControlEnabled = false;
            s.AreHostObjectsAllowed = false;
            s.IsGeneralAutofillEnabled = false;
            s.IsPasswordAutosaveEnabled = false;

            var folder = Path.Combine(AppContext.BaseDirectory, "wwwroot");
            core.SetVirtualHostNameToFolderMapping(VirtualHost, folder, CoreWebView2HostResourceAccessKind.DenyCors);
            core.NavigationStarting += (_, e) =>
            {
                if (!e.Uri.StartsWith($"https://{VirtualHost}/", StringComparison.OrdinalIgnoreCase)) e.Cancel = true;
            };
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.PermissionRequested += (_, e) =>
            {
                // Never camera, microphone, location, clipboard, notifications ...
                if (e.PermissionKind != CoreWebView2PermissionKind.UnknownPermission) e.State = CoreWebView2PermissionState.Deny;
            };
            // Capture only while an approved share (or the self-test) is starting AND the red indicator is on screen.
            // Anything else is refused, so capture can never happen behind a hidden or off-screen window.
            core.ScreenCaptureStarting += (_, e) => { if (!_captureAllowed || _bar is not { IsVisibleToEmployee: true }) e.Cancel = true; };
            core.WebMessageReceived += OnMessage;
            core.ProcessFailed += (_, _) => OnPageEnded("disconnected");

            _ready = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            core.Navigate(PageUrl);
            if (await Task.WhenAny(_ready.Task, Task.Delay(TimeSpan.FromSeconds(20))) != _ready.Task)
                throw new InvalidOperationException("The screen-sharing page did not load.");
            return core;
        }

        private void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string type, detail = "";
            JsonElement root;
            try
            {
                using var doc = JsonDocument.Parse(e.WebMessageAsJson);
                root = doc.RootElement.Clone();
                type = root.GetProperty("type").GetString() ?? "";
                if (root.TryGetProperty("message", out var m)) detail = m.GetString() ?? "";
                else if (root.TryGetProperty("reason", out var r)) detail = r.GetString() ?? "";
            }
            catch (Exception) { return; }

            switch (type)
            {
                case "ready": _ready?.TrySetResult(true); break;
                case "started": _start?.TrySetResult("started"); break;
                case "cancelled": _start?.TrySetResult("cancelled"); break;
                case "error":
                    if (_start is { Task.IsCompleted: false }) _start.TrySetResult(detail.Length > 0 ? detail : "error");
                    else OnPageEnded("error");
                    break;
                case "ended":
                    if (_start is { Task.IsCompleted: false }) _start.TrySetResult("ended: " + detail);
                    else OnPageEnded(detail);
                    break;
                case "selftest": _selfTest?.TrySetResult(root.GetRawText()); break;
            }
        }

        private void OnPageEnded(string reason)
        {
            if (!_sharing) return;
            _ = StopAsync();
            Ended?.Invoke(this, reason);
        }
    }
}
