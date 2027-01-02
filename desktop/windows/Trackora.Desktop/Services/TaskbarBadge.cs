using System;
using System.Globalization;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shell;

namespace Trackora.Desktop.Services
{
    /// <summary>The red unread-notification count drawn over the Trackora icon on the Windows taskbar.</summary>
    public static class TaskbarBadge
    {
        public static void Set(Window? window, int count)
        {
            if (window is null) return;
            window.TaskbarItemInfo ??= new TaskbarItemInfo();
            window.TaskbarItemInfo.Overlay = count > 0 ? Render(count) : null;
            window.TaskbarItemInfo.Description = count > 0 ? $"Trackora – {count} unread notification{(count == 1 ? "" : "s")}" : "Trackora";
        }

        /// <summary>A 32 × 32 red circle with the count in white ("9+" above nine).</summary>
        private static ImageSource Render(int count)
        {
            const int size = 32;
            var text = count > 9 ? "9+" : count.ToString(CultureInfo.InvariantCulture);
            var visual = new DrawingVisual();
            using (var dc = visual.RenderOpen())
            {
                dc.DrawEllipse(new SolidColorBrush(Color.FromRgb(0xE5, 0x1B, 0x23)), new Pen(Brushes.White, 2),
                    new Point(size / 2.0, size / 2.0), size / 2.0 - 1, size / 2.0 - 1);
                var ft = new FormattedText(text, CultureInfo.InvariantCulture, FlowDirection.LeftToRight,
                    new Typeface(new FontFamily("Segoe UI"), FontStyles.Normal, FontWeights.Bold, FontStretches.Normal),
                    text.Length > 1 ? 15 : 19, Brushes.White, 1.0);
                dc.DrawText(ft, new Point((size - ft.Width) / 2, (size - ft.Height) / 2));
            }
            var bmp = new RenderTargetBitmap(size, size, 96, 96, PixelFormats.Pbgra32);
            bmp.Render(visual);
            bmp.Freeze();
            return bmp;
        }
    }
}
