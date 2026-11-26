using System;
using System.ComponentModel;
using System.Windows;
using System.Windows.Threading;

namespace Trackora.Desktop.Activity
{
    /// <summary>
    /// A non-focus-stealing countdown shown after the inactivity warning threshold. It only displays the
    /// countdown; the ActivityTracker decides whether input resumed (cancel) or the countdown elapsed (idle),
    /// and the view-model closes this window accordingly.
    /// </summary>
    public partial class IdleCountdownWindow : Window
    {
        private readonly DispatcherTimer _timer;
        private int _remaining;

        public IdleCountdownWindow(TimeSpan countdown)
        {
            InitializeComponent();
            _remaining = Math.Max(1, (int)Math.Round(countdown.TotalSeconds));
            Render();
            _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
            _timer.Tick += (_, _) =>
            {
                if (_remaining > 0) _remaining--;
                Render();
            };
            _timer.Start();
        }

        private void Render()
        {
            MessageText.Text = _remaining > 0
                ? $"Your system appears inactive. Tracking will pause in {_remaining} second{(_remaining == 1 ? "" : "s")}."
                : "Tracking paused. Move your mouse or press a key to resume.";
            CountdownText.Text = _remaining > 0 ? _remaining.ToString() : "0";
        }

        /// <summary>Close without side effects (the view-model decides cancel vs. confirm).</summary>
        public void CloseQuietly()
        {
            _timer.Stop();
            Close();
        }

        protected override void OnClosing(CancelEventArgs e)
        {
            _timer.Stop();
            base.OnClosing(e);
        }
    }
}
