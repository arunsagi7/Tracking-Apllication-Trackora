using System;
using System.ComponentModel;
using System.Windows;

namespace Trackora.Desktop.Activity
{
    /// <summary>
    /// Shown when the employee returns after an idle period. Keep as idle is the default (closing the window,
    /// or pressing Esc, keeps it idle). Reclassify as work records their choice via the backend.
    /// </summary>
    public partial class IdleReturnWindow : Window
    {
        private bool _answered;

        public IdleReturnWindow(TimeSpan idleDuration)
        {
            InitializeComponent();
            var minutes = (int)Math.Round(idleDuration.TotalMinutes);
            SummaryText.Text = minutes >= 1
                ? $"You were away for about {minutes} minute{(minutes == 1 ? "" : "s")}. That time is currently counted as idle."
                : $"You were away for {Math.Max(1, (int)idleDuration.TotalSeconds)} seconds. That time is currently counted as idle.";
            KeepButton.Click += (_, _) => Answer(false);
            ReclassifyButton.Click += (_, _) => Answer(true);
        }

        /// <summary>True = reclassify the idle time as work; false = keep it as idle (the default).</summary>
        public event EventHandler<bool>? Answered;

        public void CloseQuietly()
        {
            _answered = true;
            Close();
        }

        private void Answer(bool reclassify)
        {
            if (_answered) return;
            _answered = true;
            KeepButton.IsEnabled = ReclassifyButton.IsEnabled = false;
            Answered?.Invoke(this, reclassify);
            Close();
        }

        protected override void OnClosing(CancelEventArgs e)
        {
            if (!_answered) { _answered = true; Answered?.Invoke(this, false); } // closing keeps it idle
            base.OnClosing(e);
        }
    }
}
