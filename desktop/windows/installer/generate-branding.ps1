<#
  Generates Trackora's amber-themed Windows .ico and high-DPI Inno Setup wizard artwork
  procedurally with built-in .NET System.Drawing (no external source image).

  The look matches the desktop app's "Geometric Golden T" brand (see MainWindow.xaml):
    * rounded-square tile, gradient #FDE047 (top-left) -> #D97706 (bottom-right)
    * dark glyph #1A1006, path  M6,8 H22 V12 H16.2 V22 H11.8 V12 H6 Z  on a 28-unit grid
    * black field with a glowing amber neon ring, wordmark "TRACKORA", tagline "Work . Track . Analyse"
#>
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$here      = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot  = Resolve-Path (Join-Path $here "..\..\..")
$assetsDir = Join-Path $here "assets"
$icoOut    = Join-Path $repoRoot "desktop\windows\Trackora.Desktop\Resources\trackora.ico"

New-Item -ItemType Directory -Force -Path $assetsDir | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $icoOut) | Out-Null

# ---- brand palette ----
function C([int]$a,[int]$r,[int]$g,[int]$b){ [System.Drawing.Color]::FromArgb($a,$r,$g,$b) }
$GoldTop = C 255 253 224 71    # #FDE047
$GoldBot = C 255 217 119 6     # #D97706
$Glyph   = C 255 26 16 6       # #1A1006
$Amber   = C 255 245 158 11    # #F59E0B
$Orange  = C 255 234 88 12     # #EA580C
$Tan     = C 255 214 199 178   # #D6C7B2
$Muted   = C 255 150 132 105

function Set-HQ($g){
  $g.SmoothingMode     = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode   = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
}

function New-RoundedPath([float]$X,[float]$Y,[float]$W,[float]$H,[float]$R){
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $R * 2
  $p.AddArc($X,            $Y,            $d, $d, 180, 90)
  $p.AddArc($X + $W - $d,  $Y,            $d, $d, 270, 90)
  $p.AddArc($X + $W - $d,  $Y + $H - $d,  $d, $d, 0,   90)
  $p.AddArc($X,            $Y + $H - $d,  $d, $d, 90,  90)
  $p.CloseFigure()
  return $p
}

# golden rounded-square tile with the dark T glyph; transparent corners
function New-TMark([int]$size){
  $bmp = New-Object System.Drawing.Bitmap($size,$size,[System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g   = [System.Drawing.Graphics]::FromImage($bmp); Set-HQ $g
  $g.Clear([System.Drawing.Color]::Transparent)
  $r    = [float]($size * 0.285)
  $path = New-RoundedPath 0 0 ([float]$size) ([float]$size) $r
  $rect = New-Object System.Drawing.RectangleF(0,0,$size,$size)
  $grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect,$GoldTop,$GoldBot,45.0)
  $g.FillPath($grad,$path); $grad.Dispose()
  $k = $size / 28.0
  $pts = @(
    (New-Object System.Drawing.PointF(6*$k,8*$k)),
    (New-Object System.Drawing.PointF(22*$k,8*$k)),
    (New-Object System.Drawing.PointF(22*$k,12*$k)),
    (New-Object System.Drawing.PointF(16.2*$k,12*$k)),
    (New-Object System.Drawing.PointF(16.2*$k,22*$k)),
    (New-Object System.Drawing.PointF(11.8*$k,22*$k)),
    (New-Object System.Drawing.PointF(11.8*$k,12*$k)),
    (New-Object System.Drawing.PointF(6*$k,12*$k))
  )
  $gb = New-Object System.Drawing.SolidBrush($Glyph)
  $g.FillPolygon($gb,$pts); $gb.Dispose()
  $path.Dispose(); $g.Dispose()
  return $bmp
}

# layered concentric strokes emulate a neon bloom (GDI+ has no gaussian blur)
function Draw-NeonRing($g,[float]$cx,[float]$cy,[float]$radius){
  $layers = @(
    @{w=30; a=26;  col=$Orange},
    @{w=24; a=34;  col=$Orange},
    @{w=18; a=48;  col=$Orange},
    @{w=13; a=70;  col=$Amber},
    @{w=9;  a=110; col=$Amber},
    @{w=6;  a=170; col=$GoldTop},
    @{w=3;  a=255; col=$GoldTop},
    @{w=1;  a=255; col=(C 255 255 248 214)}
  )
  foreach($L in $layers){
    $c  = $L.col
    $pc = [System.Drawing.Color]::FromArgb($L.a,$c.R,$c.G,$c.B)
    $pen = New-Object System.Drawing.Pen($pc,[float]$L.w)
    $g.DrawEllipse($pen,$cx-$radius,$cy-$radius,$radius*2,$radius*2)
    $pen.Dispose()
  }
}

# centre a string with manual letter-spacing (tight typographic measurement)
function Draw-CenteredTracked($g,[string]$text,$font,$brush,[float]$centerX,[float]$y,[float]$spacing){
  $sf = [System.Drawing.StringFormat]::GenericTypographic
  $widths = @(); $total = 0.0
  foreach($ch in $text.ToCharArray()){
    $w = $g.MeasureString([string]$ch,$font,2147483647,$sf).Width
    $widths += $w; $total += $w
  }
  $total += $spacing * ($text.Length - 1)
  $x = $centerX - ($total / 2)
  for($i=0; $i -lt $text.Length; $i++){
    $g.DrawString([string]$text[$i],$font,$brush,$x,$y,$sf)
    $x += $widths[$i] + $spacing
  }
}

# ===================== 1. WIZARD BANNER (328 x 628) =====================
$W = 328; $H = 628
$banner = New-Object System.Drawing.Bitmap($W,$H,[System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$bg = [System.Drawing.Graphics]::FromImage($banner); Set-HQ $bg

$rectF = New-Object System.Drawing.RectangleF(0,0,$W,$H)
$grad  = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rectF,(C 255 0 0 0),(C 255 10 7 4),90.0)
$bg.FillRectangle($grad,0,0,$W,$H); $grad.Dispose()

$cx = 164.0; $cy = 208.0; $R = 106.0

# warm radial glow behind the ring
$glowPath = New-Object System.Drawing.Drawing2D.GraphicsPath
$glowPath.AddEllipse($cx-160,$cy-160,320,320)
$pgb = New-Object System.Drawing.Drawing2D.PathGradientBrush($glowPath)
$pgb.CenterColor = (C 110 234 120 20)
$pgb.SurroundColors = @((C 0 234 120 20))
$bg.FillPath($pgb,$glowPath); $pgb.Dispose(); $glowPath.Dispose()

Draw-NeonRing $bg $cx $cy $R

$tm = New-TMark 92
$bg.DrawImage($tm,[int]($cx-46),[int]($cy-46),92,92); $tm.Dispose()

$sf = New-Object System.Drawing.StringFormat
$sf.Alignment = [System.Drawing.StringAlignment]::Center

$white  = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
$tanB   = New-Object System.Drawing.SolidBrush($Tan)
$amberB = New-Object System.Drawing.SolidBrush((C 255 232 185 106))
$mutedB = New-Object System.Drawing.SolidBrush($Muted)

$fTitle = New-Object System.Drawing.Font("Segoe UI",26,[System.Drawing.FontStyle]::Bold)
Draw-CenteredTracked $bg "TRACKORA" $fTitle $white ($W/2.0) 350 6

$fTag = New-Object System.Drawing.Font("Segoe UI",11.5)
$bg.DrawString("Work     .     Track     .     Analyse",$fTag,$tanB,(New-Object System.Drawing.RectangleF(0,392,$W,22)),$sf)

$amberPill = New-Object System.Drawing.SolidBrush($Amber)
$pill = New-RoundedPath (($W-48)/2.0) 424 48 4 2
$bg.FillPath($amberPill,$pill); $amberPill.Dispose(); $pill.Dispose()

$fSub = New-Object System.Drawing.Font("Segoe UI",10.5)
$bg.DrawString("Workforce & Virtual Office",$fSub,$amberB,(New-Object System.Drawing.RectangleF(0,444,$W,18)),$sf)
$bg.DrawString("Desktop Companion",$fSub,$amberB,(New-Object System.Drawing.RectangleF(0,462,$W,18)),$sf)

$fFoot = New-Object System.Drawing.Font("Segoe UI",9.5)
$bg.DrawString("Attendance     .     Activity     .     Rooms",$fFoot,$mutedB,(New-Object System.Drawing.RectangleF(0,580,$W,18)),$sf)

$accent = New-Object System.Drawing.Pen((C 90 234 88 12),2)
$bg.DrawLine($accent,$W-1,0,$W-1,$H); $accent.Dispose()

$white.Dispose();$tanB.Dispose();$amberB.Dispose();$mutedB.Dispose()
$fTitle.Dispose();$fTag.Dispose();$fSub.Dispose();$fFoot.Dispose();$sf.Dispose();$bg.Dispose()
$banner.Save((Join-Path $assetsDir "wizard-banner.png"),[System.Drawing.Imaging.ImageFormat]::Png)
$banner.Dispose()

# ===================== 2. WIZARD SMALL (110 x 110) =====================
$S = 110
$small = New-Object System.Drawing.Bitmap($S,$S,[System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$sg = [System.Drawing.Graphics]::FromImage($small); Set-HQ $sg
$sg.Clear([System.Drawing.Color]::Transparent)
$gp = New-Object System.Drawing.Drawing2D.GraphicsPath
$gp.AddEllipse(6,6,98,98)
$gpb = New-Object System.Drawing.Drawing2D.PathGradientBrush($gp)
$gpb.CenterColor = (C 140 234 120 20)
$gpb.SurroundColors = @((C 0 234 120 20))
$sg.FillPath($gpb,$gp); $gpb.Dispose(); $gp.Dispose()
$tile = New-TMark 84
$sg.DrawImage($tile,13,13,84,84); $tile.Dispose()
$sg.Dispose()
$small.Save((Join-Path $assetsDir "wizard-small.png"),[System.Drawing.Imaging.ImageFormat]::Png)
$small.Dispose()

# ===================== 3. MULTI-SIZE .ICO =====================
$sizes = @(16,32,48,64,128,256)
$entries = New-Object System.Collections.Generic.List[object]
foreach($sz in $sizes){
  $bmp = New-TMark $sz
  $ms  = New-Object System.IO.MemoryStream
  $bmp.Save($ms,[System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  $entries.Add(@{ Size=$sz; Bytes=$ms.ToArray() }); $ms.Dispose()
}
$fs = [System.IO.File]::Open($icoOut,[System.IO.FileMode]::Create,[System.IO.FileAccess]::Write)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$entries.Count)
$offset = 6 + (16 * $entries.Count)
foreach($e in $entries){
  $dim = if($e.Size -ge 256){ [byte]0 } else { [byte]$e.Size }
  $bw.Write($dim); $bw.Write($dim); $bw.Write([byte]0); $bw.Write([byte]0)
  $bw.Write([uint16]1); $bw.Write([uint16]32)
  $bw.Write([uint32]$e.Bytes.Length); $bw.Write([uint32]$offset)
  $offset += $e.Bytes.Length
}
foreach($e in $entries){ $bw.Write($e.Bytes) }
$bw.Dispose(); $fs.Dispose()

Write-Output "Generated amber brand assets:"
Write-Output "  $icoOut"
Write-Output "  $(Join-Path $assetsDir 'wizard-banner.png')"
Write-Output "  $(Join-Path $assetsDir 'wizard-small.png')"
