using System;
using System.ComponentModel;
using System.Windows;
using System.Windows.Input;
using Microsoft.Web.WebView2.Wpf;

namespace Trackora.Desktop.ScreenShare
{
    /// <summary>
    /// The always-visible indicator while the screen is shared: red border, who is viewing, a live preview of
    /// exactly what is sent, and the Stop Sharing button. Closing it (Alt+F4) also stops sharing.
    /// </summary>
    public partial class ScreenShareBar : Window
    {
        private bool _allowClose;

        public ScreenShareBar(string viewerName, bool selfTest = false)
        {
            InitializeComponent();
            ViewerText.Text = selfTest
                ? "Compatibility check: your screen is captured for 2 seconds and sent nowhere."
                : $"Requested by {viewerName}.";
            Header.MouseLeftButtonDown += (_, e) => { if (e.ButtonState == MouseButtonState.Pressed) DragMove(); };
            StopButton.Click += (_, _) => StopClicked?.Invoke(this, EventArgs.Empty);
            // Large and centred while the screen picker (drawn inside the page) is open; compact once sharing.
            Loaded += (_, _) =>
            {
                var area = SystemParameters.WorkArea;
                Left = area.Left + (area.Width - ActualWidth) / 2;
                Top = area.Top + Math.Max(16, (area.Height - ActualHeight) / 2);
            };
        }

        public WebView2 WebView => Web;

        /// <summary>
        /// True only when this indicator is really on screen for the employee: shown, not minimised, fully opaque
        /// and inside the visible desktop. Screen capture is refused while this is false.
        /// </summary>
        public bool IsVisibleToEmployee
        {
            get
            {
                if (!IsVisible || WindowState == WindowState.Minimized || Opacity < 1 || ActualWidth < 200 || ActualHeight < 100) return false;
                var screen = new Rect(SystemParameters.VirtualScreenLeft, SystemParameters.VirtualScreenTop,
                    SystemParameters.VirtualScreenWidth, SystemParameters.VirtualScreenHeight);
                return screen.IntersectsWith(new Rect(Left, Top, ActualWidth, ActualHeight));
            }
        }

        public event EventHandler? StopClicked;

        public void SetSharing()
        {
            TitleText.Text = "Your screen is being shared";
            Width = 360;
            WebFrame.Height = 180;
            UpdateLayout();
            var area = SystemParameters.WorkArea;
            Left = area.Right - Width - 16;
            Top = area.Top + 16;
        }

        public void AllowClose() => _allowClose = true;

        protected override void OnClosing(CancelEventArgs e)
        {
            if (!_allowClose)
            {
                e.Cancel = true; // never disappear silently while capturing: closing means "stop"
                StopClicked?.Invoke(this, EventArgs.Empty);
            }
            base.OnClosing(e);
        }
    }
}
