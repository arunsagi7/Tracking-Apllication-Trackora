using System;
using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Threading;
using Trackora.Core.Recording;

namespace Trackora.Desktop.Recording
{
    /// <summary>
    /// The small red "Recording" badge that stays on screen for as long as the screen is recorded. It can be dragged out
    /// of the way but not closed, hidden or moved off the screen; if it is not visible, nothing is captured.
    /// </summary>
    public sealed class RecordingBadge : Window
    {
        private bool _allowClose;

        public RecordingBadge()
        {
            Title = "Trackora is recording your screen";
            WindowStyle = WindowStyle.None;
            ResizeMode = ResizeMode.NoResize;
            SizeToContent = SizeToContent.WidthAndHeight;
            ShowInTaskbar = false;
            ShowActivated = false;
            Topmost = true;
            Background = new SolidColorBrush(Color.FromRgb(0xB9, 0x1C, 0x1C));
            Cursor = Cursors.SizeAll;
            ToolTip = "Your screen is being recorded for your organization while you are clocked in. " +
                      "Recording stops when you take a break, clock out or sign out. Drag to move this badge.";
            var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(10, 5, 12, 5),
                HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            row.Children.Add(new Ellipse { Width = 9, Height = 9, Fill = Brushes.White, Margin = new Thickness(0, 0, 7, 0), VerticalAlignment = VerticalAlignment.Center });
            row.Children.Add(new TextBlock { Text = "Recording", Foreground = Brushes.White, FontSize = 12, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center });
            Content = row;
            MouseLeftButtonDown += (_, _) => DragMove();
            Loaded += (_, _) =>
            {
                var area = SystemParameters.WorkArea;
                Left = area.Right - ActualWidth - 16;
                Top = area.Bottom - ActualHeight - 16;
            };
        }

        private static Rect Desktop => new(SystemParameters.VirtualScreenLeft, SystemParameters.VirtualScreenTop,
            SystemParameters.VirtualScreenWidth, SystemParameters.VirtualScreenHeight);

        public bool IsVisibleToEmployee =>
            IsVisible && WindowState == WindowState.Normal && Opacity >= 1 && ActualWidth >= 60 && ActualHeight >= 15
            && Desktop.Contains(new Rect(Left, Top, ActualWidth, ActualHeight));

        /// <summary>Keeps the badge in front and inside the desktop (also after a monitor was unplugged).</summary>
        public void KeepInView()
        {
            if (WindowState != WindowState.Normal) WindowState = WindowState.Normal;
            if (Mouse.LeftButton != MouseButtonState.Pressed)   // not while it is being dragged
            {
                var d = Desktop;
                Left = Math.Max(d.Left, Math.Min(Left, d.Right - ActualWidth));
                Top = Math.Max(d.Top, Math.Min(Top, d.Bottom - ActualHeight));
            }
            Topmost = false; // re-asserting Topmost brings it back above other always-on-top windows
            Topmost = true;
        }

        public void CloseBadge() { _allowClose = true; Close(); }

        protected override void OnClosing(CancelEventArgs e)
        {
            if (!_allowClose) e.Cancel = true;
            base.OnClosing(e);
        }
    }

    /// <summary>Shows the badge and tells the capture thread whether it is really visible (refreshed on the UI thread).</summary>
    public sealed class RecordingIndicator : IRecordingIndicator
    {
        private readonly Dispatcher _ui = Dispatcher.CurrentDispatcher;
        private RecordingBadge? _badge;
        private DispatcherTimer? _timer;
        private volatile bool _visible;

        public bool IsVisibleToEmployee => _visible;

        public bool Show() => OnUi(() =>
        {
            if (_badge is null)
            {
                _badge = new RecordingBadge();
                _badge.Show();
                _timer = new DispatcherTimer(DispatcherPriority.Normal, _ui) { Interval = TimeSpan.FromMilliseconds(500) };
                _timer.Tick += (_, _) => Refresh();
                _timer.Start();
            }
            _badge.UpdateLayout();
            Refresh();
            return _visible;
        });

        public void Close() => OnUi(() =>
        {
            _visible = false;
            _timer?.Stop();
            _timer = null;
            _badge?.CloseBadge();
            _badge = null;
            return true;
        });

        private void Refresh()
        {
            if (_badge is null) { _visible = false; return; }
            _badge.KeepInView();
            _visible = _badge.IsVisibleToEmployee;
        }

        private T OnUi<T>(Func<T> action) => _ui.CheckAccess() ? action() : _ui.Invoke(action);
    }
}
