using System;
using System.Drawing;
using System.Windows.Forms;

namespace Trackora.Desktop.Services
{
    /// <summary>
    /// Notification-area icon. The icon shows a green dot only while a work session is active, so
    /// tracking is never hidden from the employee.
    /// </summary>
    public sealed class TrayService : IDisposable
    {
        private readonly NotifyIcon _icon;
        private readonly ToolStripMenuItem _statusItem;
        private readonly ToolStripMenuItem _logoutItem;
        private readonly Icon _idle;
        private readonly Icon _active;

        public TrayService()
        {
            _idle = BuildIcon(null);
            _active = BuildIcon(Color.FromArgb(34, 197, 94));

            _statusItem = new ToolStripMenuItem("Trackora – signed out") { Enabled = false };
            var open = new ToolStripMenuItem("Open Trackora");
            _logoutItem = new ToolStripMenuItem("Logout") { Enabled = false };
            var exit = new ToolStripMenuItem("Exit");
            open.Click += (_, _) => OpenRequested?.Invoke(this, EventArgs.Empty);
            _logoutItem.Click += (_, _) => LogoutRequested?.Invoke(this, EventArgs.Empty);
            exit.Click += (_, _) => ExitRequested?.Invoke(this, EventArgs.Empty);

            var menu = new ContextMenuStrip();
            menu.Items.Add(_statusItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(open);
            menu.Items.Add(_logoutItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(exit);

            _icon = new NotifyIcon { Icon = _idle, Text = "Trackora", ContextMenuStrip = menu, Visible = true };
            _icon.DoubleClick += (_, _) => OpenRequested?.Invoke(this, EventArgs.Empty);
        }

        public event EventHandler? OpenRequested;
        public event EventHandler? LogoutRequested;
        public event EventHandler? ExitRequested;

        public void Update(bool signedIn, bool tracking, string text)
        {
            _icon.Icon = tracking ? _active : _idle;
            _icon.Text = text.Length > 63 ? text.Substring(0, 63) : text; // NotifyIcon limit
            _statusItem.Text = text;
            _logoutItem.Enabled = signedIn;
        }

        public void Notify(string title, string message) =>
            _icon.ShowBalloonTip(3000, title, message, ToolTipIcon.Info);

        private static Icon BuildIcon(Color? dot)
        {
            using var bmp = new Bitmap(32, 32);
            using (var g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                using (var navy = new SolidBrush(Color.FromArgb(15, 31, 61))) g.FillEllipse(navy, 1, 1, 29, 29);
                using (var font = new Font("Segoe UI", 15, FontStyle.Bold, GraphicsUnit.Pixel))
                using (var white = new SolidBrush(Color.White))
                using (var fmt = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                    g.DrawString("T", font, white, new RectangleF(0, 0, 32, 32), fmt);
                if (dot is { } c)
                {
                    using var ring = new SolidBrush(Color.White);
                    using var fill = new SolidBrush(c);
                    g.FillEllipse(ring, 18, 18, 13, 13);
                    g.FillEllipse(fill, 20, 20, 9, 9);
                }
            }
            return Icon.FromHandle(bmp.GetHicon()); // two icons live for the whole process lifetime
        }

        public void Dispose()
        {
            _icon.Visible = false;
            _icon.Dispose();
        }
    }
}
