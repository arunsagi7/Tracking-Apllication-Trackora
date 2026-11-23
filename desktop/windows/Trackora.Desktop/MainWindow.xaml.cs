using System;
using System.ComponentModel;
using System.Windows;

namespace Trackora.Desktop
{
    public partial class MainWindow : Window
    {
        private bool _allowClose;

        public MainWindow()
        {
            InitializeComponent();
            // Minimize keeps the window in the taskbar like any normal app. Only the close button hides to the tray.
        }

        /// <summary>Raised when the window disappears into the tray.</summary>
        public event EventHandler? HideRequested;

        public void AllowClose() => _allowClose = true;

        protected override void OnClosing(CancelEventArgs e)
        {
            if (!_allowClose)
            {
                e.Cancel = true; // the close button hides to the tray; "Exit" in the tray menu quits
                HideToTray();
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
