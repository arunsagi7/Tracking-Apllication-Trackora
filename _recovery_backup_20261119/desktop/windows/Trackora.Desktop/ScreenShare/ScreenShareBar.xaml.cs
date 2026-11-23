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
        private readonly bool _silent;

        public ScreenShareBar(string viewerName, bool selfTest = false, bool silent = false)
        {
            InitializeComponent();
            _silent = silent;
            ViewerText.Text = selfTest
                ? "Compatibility check: your screen is captured for 2 seconds and sent nowhere."
                : $"Requested by {viewerName}.";
            Header.MouseLeftButtonDown += (_, e) => { if (e.ButtonState == MouseButtonState.Pressed) DragMove(); };
            StopButton.Click += (_, _) => StopClicked?.Invoke(this, EventArgs.Empty);
            Loaded += (_, _) =>
            {
                if (!_silent)
                {
                    var area = SystemParameters.WorkArea;
                    Left = area.Left + (area.Width - ActualWidth) / 2;
                    Top = area.Top + (area.Height - ActualHeight) / 2;
                }
            };
        }

        public WebView2 WebView => Web;

        public event EventHandler? StopClicked;

        public void SetSharing()
        {
            if (_silent) return;
            TitleText.Text = "Your screen is being shared";
            WebBorder.Height = 220;
            Width = 440;
            var area = SystemParameters.WorkArea;
            Left = area.Right - ActualWidth - 16;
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
