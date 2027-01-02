using System.Windows;
using System.Windows.Controls;
using Trackora.Core.Activity;
using Trackora.Desktop.Services;
using Trackora.Desktop.Notifications;
using Trackora.Desktop.ViewModels;

namespace Trackora.Desktop.Views
{
    public partial class DashboardView : UserControl
    {
        private DashboardViewModel? _vm;
        private bool _traySubscribed;

        public DashboardView()
        {
            InitializeComponent();
            Loaded += (_, _) =>
            {
                if (Window.GetWindow(this) is { } w) TopmostBox.IsChecked = w.Topmost;
                TaskbarBadge.Set(Window.GetWindow(this), _vm?.UnreadCount ?? 0);
            };
            if (!_traySubscribed && TrayService.Current is { } tray)
            {
                _traySubscribed = true;
                tray.NotificationClicked += (_, _) => _vm?.ShowNotifications(); // clicking a Windows notification
            }
            // Signing out removes this view: clear the count from the taskbar icon.
            Unloaded += (_, _) => TaskbarBadge.Set(Window.GetWindow(this) ?? Application.Current?.MainWindow, 0);
            DataContextChanged += (_, e) =>
            {
                if (_vm is not null)
                {
                    _vm.NotificationArrived -= OnNotification;
                    _vm.PropertyChanged -= OnVmPropertyChanged;
                }
                _vm = e.NewValue as DashboardViewModel;
                if (_vm is not null)
                {
                    _vm.NotificationArrived += OnNotification;
                    _vm.PropertyChanged += OnVmPropertyChanged;
                }
                TaskbarBadge.Set(Window.GetWindow(this), _vm?.UnreadCount ?? 0);
            };
        }

        /// <summary>
        /// Something happened on the admin side (task assigned, idle time approved or rejected, rework, comment …):
        /// show a Windows notification from the Trackora tray icon, even when this window is hidden. Clicking it
        /// opens Trackora. If the tray icon is not available, a Trackora pop-up is shown instead.
        /// </summary>
        private void OnNotification(object? sender, NotificationDto n)
        {
            if (TrayService.Current is { } tray)
            {
                tray.Notify(n.Title, n.Message);
                return;
            }
            TaskToastWindow.Show(n.Title, n.Message, () =>
            {
                if (Window.GetWindow(this) is { } w)
                {
                    w.Show();
                    if (w.WindowState == WindowState.Minimized) w.WindowState = WindowState.Normal;
                    w.Activate();
                }
                if (n.EventType.StartsWith("TASK", System.StringComparison.Ordinal)) _vm?.SelectTasksCommand.Execute(null);
            });
        }

        private void OnVmPropertyChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
        {
            if (e.PropertyName == nameof(DashboardViewModel.UnreadCount))
                TaskbarBadge.Set(Window.GetWindow(this), _vm?.UnreadCount ?? 0);
        }

        private void OnMinimize(object sender, RoutedEventArgs e) => (Window.GetWindow(this) as MainWindow)?.MinimizeIfAllowed();

        private void OnHideToTray(object sender, RoutedEventArgs e) => (Window.GetWindow(this) as MainWindow)?.HideIfAllowed();

        private void OnTopmostChanged(object sender, RoutedEventArgs e)
        {
            // The menu lives in a popup, so the window is found from this view, not from the checkbox.
            if (Window.GetWindow(this) is { } w) w.Topmost = TopmostBox.IsChecked == true;
        }
    }
}
