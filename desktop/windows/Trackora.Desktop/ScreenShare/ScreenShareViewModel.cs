using System;
using System.Threading.Tasks;
using System.Windows.Threading;
using Trackora.Core.Activity;
using Trackora.Core.ScreenShare;

namespace Trackora.Desktop.ScreenShare
{
    /// <summary>
    /// Drives polling and heartbeats, shows the approval prompt (consent requests), relays Stop Sharing from the red
    /// notice of a direct view, and reports state to the tray.
    /// </summary>
    public sealed class ScreenShareViewModel
    {
        private readonly ScreenShareCoordinator _coordinator;
        private readonly WebViewScreenPublisher _publisher;
        private readonly ITimeSource _time;
        private readonly Dispatcher _ui;
        private DispatcherTimer? _timer;
        private DateTime _lastPoll = DateTime.MinValue, _lastBeat = DateTime.MinValue;
        private ShareRequestWindow? _prompt;
        private string? _lastMessage;
        private Guid? _announcedDirect;

        public ScreenShareViewModel(ScreenShareCoordinator coordinator, WebViewScreenPublisher publisher, ITimeSource time,
            ScreenShareDirectIndicator directIndicator)
        {
            _coordinator = coordinator; _publisher = publisher; _time = time;
            _ui = Dispatcher.CurrentDispatcher;
            _coordinator.Changed += (_, _) => OnUi(Render);
            _publisher.StopRequested += (_, _) => _ = _coordinator.StopAsync();
            directIndicator.StopClicked += (_, _) => _ = _coordinator.StopAsync("You stopped the live view of your screen.");
        }

        /// <summary>Raised when the sharing state changes (the tray listens).</summary>
        public event EventHandler? StateChanged;
        /// <summary>Something the employee should be told (tray balloon).</summary>
        public event EventHandler<string>? Notice;

        public bool IsSharing => _coordinator.State == ShareState.Sharing;
        public string? TrayText => _coordinator.State switch
        {
            ShareState.Sharing when _coordinator.Direct is not null => "Screen being viewed",
            ShareState.Starting when _coordinator.Direct is not null => "Live view starting",
            ShareState.Sharing => "Sharing screen",
            ShareState.AwaitingAnswer => "Screen-sharing request",
            _ => null,
        };

        public void Start()
        {
            if (_timer is not null) return;
            _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
            _timer.Tick += (_, _) => OnTick();
            _timer.Start();
        }

        public void Stop()
        {
            _timer?.Stop();
            _timer = null;
        }

        /// <summary>Ends any share or open prompt (sign-out, exit).</summary>
        public Task StopAllAsync(string message) => _coordinator.StopAsync(message);

        private void OnTick()
        {
            var now = DateTime.UtcNow;
            _coordinator.ExpirePromptIfDue(_time.UtcNow);
            if (_coordinator.State == ShareState.Sharing)
            {
                if (now - _lastBeat >= ScreenShareCoordinator.HeartbeatEvery) { _lastBeat = now; _ = _coordinator.HeartbeatAsync(); }
            }
            else if (now - _lastPoll >= ScreenShareCoordinator.PollEvery) { _lastPoll = now; _ = _coordinator.PollAsync(); }
        }

        private void Render()
        {
            if (_coordinator.State == ShareState.AwaitingAnswer && _coordinator.Pending is { } pending)
            {
                if (_prompt is null || _prompt.RequestId != pending.Id)
                {
                    _prompt?.CloseQuietly();
                    _prompt = new ShareRequestWindow(pending, _time);
                    _prompt.Answered += async (_, allow) =>
                    {
                        if (allow)
                        {
                            var ok = await _coordinator.ApproveAsync(pending.Id); // the ONLY approval path: the employee's Allow click
                            if (!ok && _publisher.LastError is { } why) Notice?.Invoke(this, why);
                        }
                        else await _coordinator.RejectAsync();
                    };
                    _prompt.Show();
                    _prompt.Activate();
                    Notice?.Invoke(this, $"{pending.RequestedByName} is asking to see your screen. Nothing is shared unless you allow it.");
                }
            }
            else if (_prompt is not null)
            {
                _prompt.CloseQuietly(); // answered, withdrawn or expired (closed before the screen picker opens)
                _prompt = null;
            }

            if (_coordinator.Direct is { } direct && direct.Id != _announcedDirect)
            {
                _announcedDirect = direct.Id;
                Notice?.Invoke(this, $"{direct.RequestedByName} is viewing your screen. Reason: {direct.Reason}. Click Stop Sharing to end it.");
            }

            if (_coordinator.Message is { } msg && msg != _lastMessage && _coordinator.State == ShareState.Idle)
                Notice?.Invoke(this, _coordinator.LastStartError is { } why ? $"{msg} {why}" : msg);
            _lastMessage = _coordinator.Message;
            StateChanged?.Invoke(this, EventArgs.Empty);
        }

        private void OnUi(Action a)
        {
            if (_ui.CheckAccess()) a(); else _ui.BeginInvoke(a);
        }
    }
}
