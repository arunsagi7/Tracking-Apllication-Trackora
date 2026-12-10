using System;
using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using Microsoft.Web.WebView2.Wpf;

namespace Trackora.Desktop.ScreenShare
{
    /// <summary>
    /// The always-visible indicator while the screen is shared: red border, who is viewing, and Stop Sharing.
    /// Closing it (Alt+F4) also stops sharing.
    ///
    /// While the employee is choosing what to share it is large and centred, because Chromium draws its
    /// "Entire screen / Window" picker inside the WebView. Once sharing it becomes a slim bar in the top-right
    /// corner, and the employee can shrink it further to a small red strip ("–"). It is never hidden, minimised to
    /// the taskbar or moved off-screen: the employee can always see that the screen is shared and stop it.
    /// </summary>
    public partial class ScreenShareBar : Window
    {
        private const double PickingWidth = 720;
        private const double SharingWidth = 320;
        private const double CompactWidth = 270;

        private bool _allowClose;
        private bool _sharing;
        private bool _compact;
        private readonly FrameworkElement _compactStrip;

        public ScreenShareBar(string viewerName, bool selfTest = false)
        {
            InitializeComponent();
            ViewerText.Text = selfTest
                ? "Compatibility check: your screen is captured for 2 seconds and sent nowhere."
                : $"Requested by {viewerName}.";
            Header.MouseLeftButtonDown += (_, e) => { if (e.ButtonState == MouseButtonState.Pressed) DragMove(); };
            StopButton.Click += (_, _) => StopClicked?.Invoke(this, EventArgs.Empty);
            CompactButton.Click += (_, _) => SetCompact(true);
            _compactStrip = BuildCompactStrip(viewerName);
            Loaded += (_, _) => PlaceCentred();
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
                // The compact strip is deliberately small, but it is still on screen, red and says the screen is shared.
                var minHeight = _compact ? 36 : 100;
                if (!IsVisible || WindowState == WindowState.Minimized || Opacity < 1 || ActualWidth < 200 || ActualHeight < minHeight) return false;
                var screen = new Rect(SystemParameters.VirtualScreenLeft, SystemParameters.VirtualScreenTop,
                    SystemParameters.VirtualScreenWidth, SystemParameters.VirtualScreenHeight);
                return screen.IntersectsWith(new Rect(Left, Top, ActualWidth, ActualHeight));
            }
        }

        public event EventHandler? StopClicked;

        /// <summary>The picker closed and sharing is live: become the slim corner bar and allow shrinking.</summary>
        public void SetSharing()
        {
            _sharing = true;
            TitleText.Text = "Your screen is being shared";
            HintText.Text = "Press – to make this smaller. Sharing continues.";
            WebFrame.BorderThickness = new Thickness(0);
            WebFrame.Margin = new Thickness(0);
            WebFrame.Height = 1;
            CompactButton.IsEnabled = true;
            Width = SharingWidth;
            UpdateLayout();
            PlaceTopRight();
        }

        /// <summary>Switch between the slim bar and the small red strip. Only possible once sharing is live.</summary>
        public void SetCompact(bool compact)
        {
            if (!_sharing || compact == _compact) return;
            _compact = compact;
            if (compact)
            {
                Body.Content = _compactStrip;
                Footer.Content = null;
                Root.Margin = new Thickness(10, 6, 6, 6);
                Width = CompactWidth;
            }
            else
            {
                Body.Content = FullHeader;
                Footer.Content = FullFooter;
                Root.Margin = new Thickness(14, 12, 14, 12);
                Width = SharingWidth;
            }
            UpdateLayout();
            PlaceTopRight();
        }

        /// <summary>The small strip: red dot, "Sharing your screen", expand, Stop. Built once, swapped in and out.</summary>
        private FrameworkElement BuildCompactStrip(string viewerName)
        {
            var danger = (Brush)FindResource("DangerBrush");
            var strip = new DockPanel { Background = Brushes.Transparent, Cursor = Cursors.SizeAll, LastChildFill = true };
            strip.MouseLeftButtonDown += (_, e) => { if (e.ButtonState == MouseButtonState.Pressed) DragMove(); };
            strip.ToolTip = $"Your screen is being shared with {viewerName}.";

            var stop = new Button
            {
                Content = "Stop", Style = (Style)FindResource("DangerButton"), Padding = new Thickness(10, 3, 10, 3),
                Margin = new Thickness(6, 0, 0, 0), FontSize = 12, Cursor = Cursors.Hand,
            };
            stop.Click += (_, _) => StopClicked?.Invoke(this, EventArgs.Empty);
            DockPanel.SetDock(stop, Dock.Right);

            var expand = new Button
            {
                Content = "□", ToolTip = "Show the full sharing bar", Width = 28, Height = 26, Padding = new Thickness(0),
                Margin = new Thickness(4, 0, 0, 0), FontSize = 13, Background = Brushes.Transparent,
                BorderThickness = new Thickness(0), Foreground = danger, Cursor = Cursors.Hand,
            };
            expand.Click += (_, _) => SetCompact(false);
            DockPanel.SetDock(expand, Dock.Right);

            var dot = new Ellipse { Width = 10, Height = 10, Fill = danger, Margin = new Thickness(0, 0, 8, 0), VerticalAlignment = VerticalAlignment.Center };
            var text = new TextBlock
            {
                Text = "Sharing your screen", FontWeight = FontWeights.Bold, FontSize = 13, Foreground = danger,
                VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis,
            };

            strip.Children.Add(stop);
            strip.Children.Add(expand);
            strip.Children.Add(dot);
            strip.Children.Add(text);
            return strip;
        }

        private void PlaceCentred()
        {
            if (_sharing) { PlaceTopRight(); return; }
            Width = PickingWidth;
            UpdateLayout();
            var area = SystemParameters.WorkArea;
            Left = area.Left + Math.Max(0, (area.Width - ActualWidth) / 2);
            Top = area.Top + Math.Max(16, (area.Height - ActualHeight) / 2);
        }

        private void PlaceTopRight()
        {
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
