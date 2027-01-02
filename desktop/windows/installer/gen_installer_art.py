#!/usr/bin/env python3
"""
Trackora installer wizard artwork.
Matches the amber / cream "Work . Track . Analyse" dashboard look:
  - warm cream background with soft gold vignette
  - glowing concentric golden ring (echo of the Working-Today timer),
    with a green progress arc
  - rounded-square golden "T" logo tile
  - TRACKORA wordmark + tagline

Outputs (Inno Setup):
  wizard-banner.png  328 x 628  (WizardImageFile, left panel)
  wizard-small.png   110 x 110  (WizardSmallImageFile, top-right)
  trackora.ico       multi-size app/installer icon
Everything is supersampled 3x then LANCZOS-downscaled for clean edges.
"""
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import math, os

OUT = os.path.dirname(os.path.abspath(__file__))
S = 3  # supersample factor

# ---- palette (from the dashboard render) --------------------------------
CREAM_TOP    = (247, 241, 227)
CREAM_BOT    = (242, 233, 213)
GOLD_LITE    = (253, 224, 71)   # #FDE047
GOLD         = (230, 168, 23)   # #E6A817
AMBER_DEEP   = (217, 119, 6)    # #D97706
GLYPH_DARK   = (26, 16, 6)      # #1A1006
TEXT_DARK    = (43, 29, 10)     # #2B1D0A
TEXT_MUTE    = (122, 96, 54)    # #7A6036
GREEN        = (139, 195, 74)   # #8BC34A progress arc


def _font(size, bold=True):
    names = (
        ["DejaVuSans-Bold.ttf", "DejaVuSans.ttf"] if bold
        else ["DejaVuSans.ttf"]
    )
    paths = [
        "/usr/share/fonts/truetype/dejavu/",
        "/usr/share/fonts/dejavu/",
    ]
    for n in names:
        for p in paths:
            fp = os.path.join(p, n)
            if os.path.exists(fp):
                return ImageFont.truetype(fp, size)
    return ImageFont.load_default()


def vgradient(w, h, top, bot):
    base = Image.new("RGB", (w, h), top)
    px = base.load()
    for y in range(h):
        t = y / max(1, h - 1)
        r = int(top[0] + (bot[0] - top[0]) * t)
        g = int(top[1] + (bot[1] - top[1]) * t)
        b = int(top[2] + (bot[2] - top[2]) * t)
        for x in range(w):
            px[x, y] = (r, g, b)
    return base


def radial_glow(w, h, cx, cy, radius, color, strength=255):
    """Soft radial bloom on its own RGBA layer."""
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    steps = 60
    for i in range(steps, 0, -1):
        rr = radius * i / steps
        a = int(strength * (1 - i / steps) ** 2 * 0.9)
        d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr],
                  fill=color + (a,))
    return layer.filter(ImageFilter.GaussianBlur(radius * 0.08))


def gold_tile(size):
    """Rounded-square golden T tile (RGBA)."""
    s = size
    tile = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(tile)
    # gold diagonal gradient via per-row blend on a mask
    grad = Image.new("RGB", (s, s))
    gp = grad.load()
    for y in range(s):
        for x in range(s):
            t = (x + y) / (2 * (s - 1))
            r = int(GOLD_LITE[0] + (AMBER_DEEP[0] - GOLD_LITE[0]) * t)
            g = int(GOLD_LITE[1] + (AMBER_DEEP[1] - GOLD_LITE[1]) * t)
            b = int(GOLD_LITE[2] + (AMBER_DEEP[2] - GOLD_LITE[2]) * t)
            gp[x, y] = (r, g, b)
    mask = Image.new("L", (s, s), 0)
    md = ImageDraw.Draw(mask)
    rad = int(s * 0.26)
    md.rounded_rectangle([0, 0, s - 1, s - 1], radius=rad, fill=255)
    tile.paste(grad, (0, 0), mask)
    # glyph "T" (serif-ish slab block)
    d = ImageDraw.Draw(tile)
    w = s
    # proportions from the brand path M6,8 H22 V12 H16.2 V22 H11.8 V12 H6 Z
    def X(u): return w * u / 28.0
    def Y(u): return w * u / 28.0
    pts = [(X(6), Y(8)), (X(22), Y(8)), (X(22), Y(12)),
           (X(16.2), Y(12)), (X(16.2), Y(22)), (X(11.8), Y(22)),
           (X(11.8), Y(12)), (X(6), Y(12))]
    d.polygon(pts, fill=GLYPH_DARK)
    return tile


def ring(diam, thickness, progress=0.74):
    """Glowing gold ring with cream center + green progress arc (RGBA)."""
    layer = Image.new("RGBA", (diam, diam), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    pad = thickness // 2 + 2
    box = [pad, pad, diam - pad, diam - pad]
    # full gold track
    d.ellipse(box, outline=None)
    d.arc(box, 0, 360, fill=GOLD + (120,), width=thickness)
    # inner cream disk
    inset = thickness + int(diam * 0.015)
    d.ellipse([inset, inset, diam - inset, diam - inset],
              fill=CREAM_TOP + (255,))
    # soft gold inner rim
    d.arc(box, 0, 360, fill=GOLD_LITE + (180,), width=max(2, thickness // 3))
    # green progress arc, starting at top (-90)
    start = -90
    end = start + int(360 * progress)
    d.arc(box, start, end, fill=GREEN + (255,), width=thickness)
    # rounded cap highlight at arc end
    return layer


def build_banner():
    W, H = 328 * S, 628 * S
    img = vgradient(W, H, CREAM_TOP, CREAM_BOT).convert("RGBA")

    # soft amber vignette glow, upper area behind the ring
    cx, cy = W // 2, int(H * 0.32)
    glow = radial_glow(W, H, cx, cy, int(W * 0.95),
                       GOLD, strength=70)
    img = Image.alpha_composite(img, glow)
    # warm bloom near the bottom
    glow2 = radial_glow(W, H, cx, int(H * 0.9), int(W * 0.9),
                        AMBER_DEEP, strength=40)
    img = Image.alpha_composite(img, glow2)

    # ---- glowing ring -------------------------------------------------
    rd = int(W * 0.62)
    rthick = int(rd * 0.085)
    r = ring(rd, rthick, progress=0.74)
    # bloom behind ring
    rbloom = radial_glow(W, H, cx, cy, int(rd * 0.78),
                         GOLD_LITE, strength=90)
    img = Image.alpha_composite(img, rbloom)
    img.alpha_composite(r, (cx - rd // 2, cy - rd // 2))

    draw = ImageDraw.Draw(img)
    # laptop-ish mark + "WORKING" echo inside ring (minimal)
    f_small = _font(int(W * 0.045), bold=True)
    # small monitor glyph
    mw, mh = int(rd * 0.20), int(rd * 0.135)
    mx, my = cx - mw // 2, cy - int(rd * 0.11)
    draw.rounded_rectangle([mx, my, mx + mw, my + mh],
                           radius=int(mw * 0.08),
                           outline=TEXT_DARK, width=max(2, S * 2))
    draw.line([mx - mw * 0.12, my + mh + S * 3,
               mx + mw + mw * 0.12, my + mh + S * 3],
              fill=TEXT_DARK, width=max(2, S * 2))
    lbl = "TRACKING"
    bb = draw.textbbox((0, 0), lbl, font=f_small)
    draw.text((cx - (bb[2] - bb[0]) // 2, cy + int(rd * 0.085)),
              lbl, font=f_small, fill=TEXT_MUTE)

    # ---- logo tile ----------------------------------------------------
    ts = int(W * 0.175)
    tile = gold_tile(ts)
    tbloom = radial_glow(W, H, cx, int(H * 0.60), int(ts * 1.3),
                         GOLD_LITE, strength=70)
    img = Image.alpha_composite(img, tbloom)
    img.alpha_composite(tile, (cx - ts // 2, int(H * 0.60) - ts // 2))

    draw = ImageDraw.Draw(img)
    # ---- wordmark -----------------------------------------------------
    f_word = _font(int(W * 0.125), bold=True)
    word = "TRACKORA"
    bb = draw.textbbox((0, 0), word, font=f_word)
    wy = int(H * 0.69)
    draw.text((cx - (bb[2] - bb[0]) // 2, wy), word,
              font=f_word, fill=TEXT_DARK)

    # ---- tagline ------------------------------------------------------
    f_tag = _font(int(W * 0.052), bold=True)
    tag = "Work  ·  Track  ·  Analyse"
    bb = draw.textbbox((0, 0), tag, font=f_tag)
    draw.text((cx - (bb[2] - bb[0]) // 2, wy + int(W * 0.16)),
              tag, font=f_tag, fill=AMBER_DEEP)

    # ---- divider + sub ------------------------------------------------
    ly = wy + int(W * 0.28)
    draw.line([int(W * 0.30), ly, int(W * 0.70), ly],
              fill=GOLD + (255,), width=max(2, S))
    f_sub = _font(int(W * 0.040), bold=False)
    sub = "Workforce Time & Productivity"
    bb = draw.textbbox((0, 0), sub, font=f_sub)
    draw.text((cx - (bb[2] - bb[0]) // 2, ly + int(W * 0.03)),
              sub, font=f_sub, fill=TEXT_MUTE)

    out = img.convert("RGB").resize((328, 628), Image.LANCZOS)
    out.save(os.path.join(OUT, "wizard-banner.png"))
    return out


def build_small():
    s = 110 * S
    # white background so it blends into the wizard's white header
    img = Image.new("RGBA", (s, s), (255, 255, 255, 255))
    glow = radial_glow(s, s, s // 2, s // 2, int(s * 0.62),
                       GOLD_LITE, strength=70)
    img = Image.alpha_composite(img, glow)
    ts = int(s * 0.70)
    tile = gold_tile(ts)
    img.alpha_composite(tile, ((s - ts) // 2, (s - ts) // 2))
    out = img.convert("RGB").resize((110, 110), Image.LANCZOS)
    out.save(os.path.join(OUT, "wizard-small.png"))
    return out


def build_ico():
    base = 256
    img = Image.new("RGBA", (base, base), (0, 0, 0, 0))
    glow = radial_glow(base, base, base // 2, base // 2,
                       int(base * 0.6), GOLD_LITE, strength=110)
    img = Image.alpha_composite(img, glow)
    ts = int(base * 0.82)
    tile = gold_tile(ts)
    img.alpha_composite(tile, ((base - ts) // 2, (base - ts) // 2))
    sizes = [(16, 16), (24, 24), (32, 32), (48, 48),
             (64, 64), (128, 128), (256, 256)]
    img.save(os.path.join(OUT, "trackora.ico"),
             sizes=sizes)


if __name__ == "__main__":
    build_banner()
    build_small()
    build_ico()
    print("done:", os.listdir(OUT))
