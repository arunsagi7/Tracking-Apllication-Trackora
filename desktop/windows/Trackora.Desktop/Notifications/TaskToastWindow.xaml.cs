using System;
using System.Collections.Generic;
using System.Media;
using System.Windows;
using System.Windows.Threading;

namespace Trackora.Desktop.Notifications
{
    /// <summary>
    /// A small pop-up in the bottom-right corner for task news ("New task assigned", "Task sent back for rework").
    /// Several stack upwards. It does not take focus, plays the Windows notification sound and closes after 12 s.
    /// </summary>
    public partial class TaskToastWindow : Window
    {
        private static readonly List<TaskToastWindow> Open = new();
        private readonly DispatcherTimer _timer = new() { Interval = TimeSpan.FromSeconds(12) };

        private TaskToastWindow(string title, string message, Action onOpen)
        {
            InitializeComponent();
            TitleText.Text = title;
            MessageText.Text = message;
            OpenButton.Click += (_, _) => { onOpen(); Close(); };
            DismissButton.Click += (_, _) => Close();
            _timer.Tick += (_, _) => Close();
            Loaded += (_, _) => { Place(); _timer.Start(); };
            Closed += (_, _) => { _timer.Stop(); Open.Remove(this); Restack(); };
        }

        public static void Show(string title, string message, Action onOpen)
        {
            var toast = new TaskToastWindow(title, message, onOpen);
            Open.Add(toast);
            toast.Show();
            try { SystemSounds.Asterisk.Play(); } catch (Exception) { /* sound is optional */ }
        }

        private void Place()
        {
            var area = SystemParameters.WorkArea;
            Left = area.Right - ActualWidth - 8;
            Restack();
        }

        private static void Restack()
        {
            var area = SystemParameters.WorkArea;
            var bottom = area.Bottom - 8;
            for (var i = Open.Count - 1; i >= 0; i--)
            {
                var w = Open[i];
                if (!w.IsLoaded) continue;
                w.Top = bottom - w.ActualHeight;
                bottom = w.Top;
            }
        }
    }
}
