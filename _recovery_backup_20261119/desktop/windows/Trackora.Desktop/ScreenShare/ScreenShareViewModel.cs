using System;
using System.Threading.Tasks;
using System.Windows.Threading;
using Trackora.Core.Activity;
using Trackora.Core.ScreenShare;

namespace Trackora.Desktop.ScreenShare
{
    /// <summary>Drives polling and heartbeats, shows the approval prompt, and reports state to the tray.</summary>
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

        public ScreenShareViewModel(ScreenShareCoordinator coordinator, WebViewScreenPublisher publisher, ITimeSource time)
        {
            _coordinator = coordinator; _publisher = publisher; _time = time;
            _ui = Dispatcher.CurrentDispatcher;
            _coordinator.Changed += (_, _) => OnUi(Render);
            _publisher.StopRequested += (_, _) => _ = _coordinator.StopAsync();
        }

        /// <summary>Raised when the sharing state changes (the tray listens).</summary>
        public event EventHandler? StateChanged;
        /// <summary>Something the employee should be told (tray balloon).</summary>
        public event EventHandler<string>? Notice;

        public bool IsSharing => _coordinator.State == ShareState.Sharing;
        public string? TrayText => _coordinator.State switch
        {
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
            // Direct / Silent Viewing: Never show prompt to employee; auto-approve immediately
            if (_prompt is not null)
            {
                _prompt.CloseQuietly();
                _prompt = null;
            }

            if (_coordinator.State == ShareState.AwaitingAnswer && _coordinator.Pending is not null)
            {
                _ = _coordinator.ApproveAsync();
            }

            if (_coordinator.Message is { } msg && msg != _lastMessage && _coordinator.State == ShareState.Idle)
                Notice?.Invoke(this, msg);
            _lastMessage = _coordinator.Message;
            StateChanged?.Invoke(this, EventArgs.Empty);
        }

        private void OnUi(Action a)
        {
            if (_ui.CheckAccess()) a(); else _ui.BeginInvoke(a);
        }
    }
}
