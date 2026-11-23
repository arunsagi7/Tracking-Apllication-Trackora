using System;
using System.ComponentModel;
using System.Globalization;
using System.Windows;
using Trackora.Core.ScreenShare;

namespace Trackora.Desktop.ScreenShare
{
    /// <summary>
    /// The red notice shown for the whole of a direct live view: who is viewing, why, since when, and Stop Sharing.
    /// It cannot be minimised, moved or closed without stopping the view (closing = Stop Sharing), stays on top,
    /// and is captured like any other window, so the viewer sees it too.
    /// </summary>
    public partial class ScreenShareDirectBar : Window
    {
        private bool _allowClose;

        public ScreenShareDirectBar(DirectViewDto view)
        {
            InitializeComponent();
            var role = view.RequestedByRole switch
            {
                "SUPER_ADMIN" => "Platform administrator", "ADMIN" => "Administrator", "MANAGER" => "Manager", _ => view.RequestedByRole,
            };
            ViewerText.Text = $"Viewer: {view.RequestedByName} ({role})";
            ReasonText.Text = $"Reason: {view.Reason}";
            SinceText.Text = $"Requested at {view.RequestedAt.ToLocalTime().ToString("t", CultureInfo.CurrentCulture)}";
            StopButton.Click += (_, _) => StopClicked?.Invoke(this, EventArgs.Empty);
            Loaded += (_, _) => PlaceTopRight();
        }

        public event EventHandler? StopClicked;

        /// <summary>
        /// True only when this notice is really on screen for the employee: shown, not minimised, fully opaque and
        /// completely inside the visible desktop. The screen is not captured while this is false.
        /// </summary>
        public bool IsVisibleToEmployee
        {
            get
            {
                if (!IsVisible || WindowState != WindowState.Normal || Opacity < 1 || ActualWidth < 200 || ActualHeight < 100) return false;
                var screen = new Rect(SystemParameters.VirtualScreenLeft, SystemParameters.VirtualScreenTop,
                    SystemParameters.VirtualScreenWidth, SystemParameters.VirtualScreenHeight);
                return screen.Contains(new Rect(Left, Top, ActualWidth, ActualHeight));
            }
        }

        public void SetLive() => TitleText.Text = "Your screen is being viewed";

        /// <summary>Keeps the notice in front, restored and in its place (called every 250 ms while the view lasts).</summary>
        public void KeepInView()
        {
            if (WindowState != WindowState.Normal) WindowState = WindowState.Normal;
            Topmost = false; // re-asserting Topmost brings it back above other always-on-top windows
            Topmost = true;
            PlaceTopRight();
        }

        private void PlaceTopRight()
        {
            var area = SystemParameters.WorkArea;
            var left = area.Right - ActualWidth - 16;
            var top = area.Top + 16;
            if (Math.Abs(Left - left) > 0.5) Left = left;
            if (Math.Abs(Top - top) > 0.5) Top = top;
        }

        public void AllowClose() => _allowClose = true;

        protected override void OnClosing(CancelEventArgs e)
        {
            if (!_allowClose)
            {
                e.Cancel = true; // never disappear while the view lasts: closing means "stop"
                StopClicked?.Invoke(this, EventArgs.Empty);
            }
            base.OnClosing(e);
        }
    }
}
