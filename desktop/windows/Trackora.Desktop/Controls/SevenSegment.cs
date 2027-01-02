using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Media;

namespace Trackora.Desktop.Controls
{
    /// <summary>
    /// Digital clock digits drawn as seven-segment shapes (cut-corner segments and square colon dots), matching the
    /// Trackora design exactly at any size. Text is digits and ':' (e.g. "06:49:20" or "04:20").
    /// Geometry is defined for a 46 × 92 digit and scaled to <see cref="DigitHeight"/>.
    /// </summary>
    public sealed class SevenSegment : FrameworkElement
    {
        private const double W = 46, H = 92;
        private const double Pitch = 82;     // left edge of a digit to the next digit
        private const double ColonGap = 54;  // digit edge to colon, colon to next digit
        private const double Dot = 11;       // colon square

        public static readonly DependencyProperty TextProperty = DependencyProperty.Register(
            nameof(Text), typeof(string), typeof(SevenSegment),
            new FrameworkPropertyMetadata("00:00:00", FrameworkPropertyMetadataOptions.AffectsMeasure | FrameworkPropertyMetadataOptions.AffectsRender));

        public static readonly DependencyProperty DigitHeightProperty = DependencyProperty.Register(
            nameof(DigitHeight), typeof(double), typeof(SevenSegment),
            new FrameworkPropertyMetadata(92.0, FrameworkPropertyMetadataOptions.AffectsMeasure | FrameworkPropertyMetadataOptions.AffectsRender));

        public static readonly DependencyProperty FillProperty = DependencyProperty.Register(
            nameof(Fill), typeof(Brush), typeof(SevenSegment),
            new FrameworkPropertyMetadata(Brushes.White, FrameworkPropertyMetadataOptions.AffectsRender));

        public string Text { get => (string)GetValue(TextProperty); set => SetValue(TextProperty, value); }
        public double DigitHeight { get => (double)GetValue(DigitHeightProperty); set => SetValue(DigitHeightProperty, value); }
        public Brush Fill { get => (Brush)GetValue(FillProperty); set => SetValue(FillProperty, value); }

        // Segment polygons in the 46 × 92 box: a top, b upper right, c lower right, d bottom, e lower left, f upper left, g middle.
        private static readonly Dictionary<char, Point[]> Segments = new()
        {
            ['a'] = P(1, 0, 45, 0, 36, 7, 10, 7),
            ['b'] = P(46, 3, 46, 44, 38, 40, 37, 12),
            ['c'] = P(46, 48, 46, 89, 37, 80, 38, 52),
            ['d'] = P(1, 92, 45, 92, 36, 85, 10, 85),
            ['e'] = P(0, 48, 0, 89, 9, 80, 8, 52),
            ['f'] = P(0, 3, 0, 44, 8, 40, 9, 12),
            ['g'] = P(4, 46, 10, 42.5, 36, 42.5, 42, 46, 36, 49.5, 10, 49.5),
        };

        private static readonly Dictionary<char, string> Glyphs = new()
        {
            ['0'] = "abcdef", ['1'] = "bc", ['2'] = "abged", ['3'] = "abgcd", ['4'] = "fgbc",
            ['5'] = "afgcd", ['6'] = "afgedc", ['7'] = "abc", ['8'] = "abcdefg", ['9'] = "abcfg", ['-'] = "g",
        };

        private static Point[] P(params double[] xy)
        {
            var pts = new Point[xy.Length / 2];
            for (var i = 0; i < pts.Length; i++) pts[i] = new Point(xy[2 * i], xy[2 * i + 1]);
            return pts;
        }

        private double Scale => DigitHeight / H;

        private double UnscaledWidth()
        {
            double x = 0, right = 0;
            char? prev = null;
            foreach (var ch in Text ?? string.Empty)
            {
                if (ch == ':')
                {
                    x = (prev is null ? 0 : x - Pitch + W + ColonGap);
                    right = x + Dot;
                    x += Dot + ColonGap;
                }
                else
                {
                    right = x + W;
                    x += Pitch;
                }
                prev = ch;
            }
            return right;
        }

        protected override Size MeasureOverride(Size availableSize) => new(UnscaledWidth() * Scale, DigitHeight);

        protected override void OnRender(DrawingContext dc)
        {
            var s = Scale;
            double x = 0;
            char? prev = null;
            foreach (var ch in Text ?? string.Empty)
            {
                if (ch == ':')
                {
                    x = prev is null ? 0 : x - Pitch + W + ColonGap;
                    dc.DrawRectangle(Fill, null, new Rect(x * s, 20 * s, Dot * s, Dot * s));
                    dc.DrawRectangle(Fill, null, new Rect(x * s, 48 * s, Dot * s, Dot * s));
                    x += Dot + ColonGap;
                }
                else
                {
                    if (Glyphs.TryGetValue(ch, out var segs))
                        foreach (var seg in segs) dc.DrawGeometry(Fill, null, Polygon(Segments[seg], x, s));
                    x += Pitch;
                }
                prev = ch;
            }
        }

        private static Geometry Polygon(Point[] pts, double dx, double s)
        {
            var g = new StreamGeometry();
            using (var c = g.Open())
            {
                c.BeginFigure(new Point((pts[0].X + dx) * s, pts[0].Y * s), true, true);
                for (var i = 1; i < pts.Length; i++) c.LineTo(new Point((pts[i].X + dx) * s, pts[i].Y * s), true, false);
            }
            g.Freeze();
            return g;
        }
    }
}
