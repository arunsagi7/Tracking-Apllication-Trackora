using System;
using System.ComponentModel;
using System.Windows;
using System.Windows.Input;
using Trackora.Desktop.ViewModels;

namespace Trackora.Desktop
{
    public partial class MainWindow : Window
    {
        private bool _allowClose;

        public MainWindow()
        {
            InitializeComponent();
            var area = SystemParameters.WorkArea;
            var dim = Math.Max(600, Math.Min(780, Math.Min(area.Width, area.Height) - 24));
            Width = dim;
            Height = dim;
        }

        /// <summary>Raised when the window disappears into the tray.</summary>
        public event EventHandler? HideRequested;

        public void AllowClose() => _allowClose = true;

        private bool CanHideOrMinimize => DataContext is MainViewModel { CanMinimizeOrClose: true };

        private void OnWindowDrag(object sender, MouseButtonEventArgs e)
        {
            if (e.ChangedButton == MouseButton.Left && e.ButtonState == MouseButtonState.Pressed)
                DragMove();
        }

        private void OnMinimizeClick(object sender, RoutedEventArgs e)
        {
            if (CanHideOrMinimize) WindowState = WindowState.Minimized;
        }

        private void OnCloseClick(object sender, RoutedEventArgs e)
        {
            if (CanHideOrMinimize) Close();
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
