using System;
using System.Windows.Threading;
using Trackora.Core.ScreenShare;

namespace Trackora.Desktop.ScreenShare
{
    /// <summary>
    /// Shows <see cref="ScreenShareDirectBar"/> for a direct view and tells the capture thread whether it is really
    /// visible. The flag is refreshed on the UI thread every 250 ms; the capture thread only reads it.
    /// </summary>
    public sealed class ScreenShareDirectIndicator : IDirectViewIndicator
    {
        private readonly Dispatcher _ui;
        private ScreenShareDirectBar? _bar;
        private DispatcherTimer? _timer;
        private volatile bool _visible;

        public ScreenShareDirectIndicator()
        {
            _ui = Dispatcher.CurrentDispatcher;
        }

        /// <summary>The employee clicked Stop Sharing (or tried to close the notice).</summary>
        public event EventHandler? StopClicked;

        public bool IsVisibleToEmployee => _visible;

        public bool ShowFor(DirectViewDto view) => OnUi(() =>
        {
            CloseNow();
            _bar = new ScreenShareDirectBar(view);
            _bar.StopClicked += (_, _) => StopClicked?.Invoke(this, EventArgs.Empty);
            _bar.Show();
            _bar.Activate();
            _bar.UpdateLayout();
            _bar.KeepInView();
            _bar.UpdateLayout();
            _visible = _bar.IsVisibleToEmployee;
            _timer = new DispatcherTimer(DispatcherPriority.Send, _ui) { Interval = TimeSpan.FromMilliseconds(250) };
            _timer.Tick += (_, _) => Refresh();
            _timer.Start();
            return _visible;
        });

        public void SetLive() => OnUi(() => { _bar?.SetLive(); return true; });

        public void Close() => OnUi(() => { CloseNow(); return true; });

        private void Refresh()
        {
            if (_bar is null) { _visible = false; return; }
            _bar.KeepInView();
            _visible = _bar.IsVisibleToEmployee;
        }

        private void CloseNow()
        {
            _visible = false;
            _timer?.Stop();
            _timer = null;
            if (_bar is null) return;
            _bar.AllowClose();
            _bar.Close();
            _bar = null;
        }

        private T OnUi<T>(Func<T> action) => _ui.CheckAccess() ? action() : _ui.Invoke(action);
    }
}
