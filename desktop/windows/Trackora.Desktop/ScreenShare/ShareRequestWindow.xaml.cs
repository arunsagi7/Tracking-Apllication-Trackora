using System;
using System.ComponentModel;
using System.Windows;
using System.Windows.Threading;
using Trackora.Core.Activity;
using Trackora.Core.ScreenShare;

namespace Trackora.Desktop.ScreenShare
{
    /// <summary>Asks the employee to approve ONE request. Closing the window declines it.</summary>
    public partial class ShareRequestWindow : Window
    {
        private readonly PendingRequestDto _request;
        private readonly ITimeSource _time;
        private readonly DispatcherTimer _timer;
        private bool _answered;

        public ShareRequestWindow(PendingRequestDto request, ITimeSource time)
        {
            InitializeComponent();
            _request = request;
            _time = time;
            var role = request.RequestedByRole switch
            {
                "MANAGER" => "your manager",
                "SUPER_ADMIN" or "ADMIN" => "an administrator",
                _ => "someone in your organization",
            };
            WhoText.Text = $"{request.RequestedByName} ({role}) is asking to see your screen live.";
            AllowButton.Click += (_, _) => Answer(true);
            DeclineButton.Click += (_, _) => Answer(false);
            _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
            _timer.Tick += (_, _) => UpdateCountdown();
            UpdateCountdown();
            _timer.Start();
        }

        /// <summary>True = Allow, false = Decline.</summary>
        public event EventHandler<bool>? Answered;

        public Guid RequestId => _request.Id;

        public void ShowError(string message)
        {
            ErrorText.Text = message;
            ErrorText.Visibility = Visibility.Visible;
        }

        /// <summary>Close without answering (the request was withdrawn, expired or answered elsewhere).</summary>
        public void CloseQuietly()
        {
            _answered = true;
            _timer.Stop();
            Close();
        }

        private void Answer(bool allow)
        {
            if (_answered) return;
            _answered = true;
            _timer.Stop();
            AllowButton.IsEnabled = DeclineButton.IsEnabled = false;
            Answered?.Invoke(this, allow);
        }

        private void UpdateCountdown()
        {
            var left = _request.ExpiresAt - _time.UtcNow;
            if (left < TimeSpan.Zero) left = TimeSpan.Zero;
            CountdownText.Text = $"This request expires in {(int)left.TotalMinutes}:{left.Seconds:00}. Not answering declines it.";
        }

        protected override void OnClosing(CancelEventArgs e)
        {
            if (!_answered) Answer(false); // closing the window is a "no"
            _timer.Stop();
            base.OnClosing(e);
        }
    }
}
