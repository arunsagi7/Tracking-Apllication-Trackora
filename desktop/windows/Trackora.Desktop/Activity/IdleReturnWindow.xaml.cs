using System;
using System.ComponentModel;
using System.Windows;
using Trackora.Core.Activity;

namespace Trackora.Desktop.Activity
{
    /// <summary>
    /// Shown when the employee returns after an idle period (3 min without input + the 30 s countdown).
    /// Step 1 asks whether they were working. "No" (or closing the window) keeps the time idle.
    /// Step 2 asks for a reason; it is sent to an admin/manager, who approves it (counted as work) or
    /// rejects it (stays idle). Nothing is ever counted as work automatically.
    /// </summary>
    public partial class IdleReturnWindow : Window
    {
        private bool _answered;

        public IdleReturnWindow(TimeSpan idleDuration)
        {
            InitializeComponent();
            var minutes = (int)Math.Round(idleDuration.TotalMinutes);
            SummaryText.Text = minutes >= 1
                ? $"There was no keyboard or mouse use for about {minutes} minute{(minutes == 1 ? "" : "s")}. That time is counted as idle."
                : $"There was no keyboard or mouse use for {Math.Max(1, (int)idleDuration.TotalSeconds)} seconds. That time is counted as idle.";
            PresetBox.ItemsSource = IdleReasons.Presets;
            PresetBox.SelectedIndex = 0;
            KeepButton.Click += (_, _) => Answer(null);
            YesButton.Click += (_, _) => ShowReason(true);
            BackButton.Click += (_, _) => ShowReason(false);
            SendButton.Click += (_, _) => Send();
        }

        /// <summary>The reason to send for approval, or null to keep the time idle (the default).</summary>
        public event EventHandler<string?>? Answered;

        public void CloseQuietly()
        {
            _answered = true;
            Close();
        }

        private void ShowReason(bool show)
        {
            ConfirmPanel.Visibility = show ? Visibility.Collapsed : Visibility.Visible;
            ReasonPanel.Visibility = show ? Visibility.Visible : Visibility.Collapsed;
            ErrorText.Visibility = Visibility.Collapsed;
            SendButton.IsDefault = show;
            YesButton.IsDefault = !show;
            if (show) DetailsBox.Focus();
        }

        private void Send()
        {
            var reason = IdleReasons.Compose(PresetBox.SelectedItem as string, DetailsBox.Text);
            if (reason is null)
            {
                ErrorText.Text = "Please describe what you were doing (at least a few words).";
                ErrorText.Visibility = Visibility.Visible;
                DetailsBox.Focus();
                return;
            }
            Answer(reason);
        }

        private void Answer(string? reason)
        {
            if (_answered) return;
            _answered = true;
            KeepButton.IsEnabled = YesButton.IsEnabled = SendButton.IsEnabled = BackButton.IsEnabled = false;
            Answered?.Invoke(this, reason);
            Close();
        }

        protected override void OnClosing(CancelEventArgs e)
        {
            if (!_answered) { _answered = true; Answered?.Invoke(this, null); } // closing keeps it idle
            base.OnClosing(e);
        }
    }
}
