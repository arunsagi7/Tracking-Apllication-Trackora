using System;
using System.ComponentModel;
using System.Windows;
using System.Windows.Input;
using Trackora.Desktop.ViewModels;

namespace Trackora.Desktop
{
    public partial class MainWindow : Window
    {
        private const double DesignWidth = 960;
        private const double TallestDesign = 920; // the on-break screen
        private bool _allowClose;

        public MainWindow()
        {
            InitializeComponent();
            // Scale the 960-wide design down (never up) so the tallest screen fits the work area.
            var area = SystemParameters.WorkArea;
            var scale = Math.Min(1.0, Math.Min((area.Height - 24) / TallestDesign, (area.Width - 24) / DesignWidth));
            Scaler.Width = DesignWidth * scale;
        }

        /// <summary>Raised when the window disappears into the tray.</summary>
        public event EventHandler? HideRequested;

        public void AllowClose() => _allowClose = true;

        private bool CanHideOrMinimize => DataContext is MainViewModel { CanMinimizeOrClose: true };

        /// <summary>The minimise button on the home screen (only after attendance is entered).</summary>
        public void MinimizeIfAllowed()
        {
            if (CanHideOrMinimize) WindowState = WindowState.Minimized;
        }

        /// <summary>"Hide to tray" in the menu (only after attendance is entered).</summary>
        public void HideIfAllowed()
        {
            if (CanHideOrMinimize) Close();
        }

        private void OnWindowDrag(object sender, MouseButtonEventArgs e)
        {
            if (e.ChangedButton == MouseButton.Left && e.ButtonState == MouseButtonState.Pressed)
            {
                try { DragMove(); } catch (InvalidOperationException) { /* mouse released already */ }
            }
        }

        protected override void OnClosing(CancelEventArgs e)
        {
            if (!_allowClose)
            {
                e.Cancel = true; // Close hides to the tray only after attendance has been entered.
                if (CanHideOrMinimize) HideToTray();
            }
            base.OnClosing(e);
        }

        private void HideToTray()
        {
            Hide();
            HideRequested?.Invoke(this, EventArgs.Empty);
        }
    }
}
