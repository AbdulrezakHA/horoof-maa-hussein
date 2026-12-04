# Draws the game icon (hexagon + the Arabic letter Hah) into desktop\horoof.ico and public\favicon.ico.
# Run once after changing the design; the .ico files are committed. ASCII only on purpose.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot

function New-IconImage([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.TextRenderingHint = 'AntiAliasGridFit'
  $c = $size / 2.0
  $r = $size * 0.48
  $pts = foreach ($i in 0..5) {
    $a = [Math]::PI / 180 * (60 * $i - 90)
    New-Object System.Drawing.PointF([float]($c + $r * [Math]::Cos($a)), [float]($c + $r * [Math]::Sin($a)))
  }
  $fill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 255, 183, 27))
  $ink = [System.Drawing.Color]::FromArgb(255, 33, 22, 58)
  $pen = New-Object System.Drawing.Pen($ink, [float]([Math]::Max(1, $size * 0.045)))
  $pen.LineJoin = 'Round'
  $g.FillPolygon($fill, [System.Drawing.PointF[]]$pts)
  $g.DrawPolygon($pen, [System.Drawing.PointF[]]$pts)
  # the letter is drawn as a path so it can be centred by its real shape
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $family = New-Object System.Drawing.FontFamily('Segoe UI')
  $path.AddString([string][char]0x062D, $family, [int][System.Drawing.FontStyle]::Bold, [float]$size, (New-Object System.Drawing.PointF(0, 0)), [System.Drawing.StringFormat]::GenericTypographic)
  $box = $path.GetBounds()
  $scale = [float](($size * 0.5) / [Math]::Max($box.Width, $box.Height))
  $m = New-Object System.Drawing.Drawing2D.Matrix
  $m.Translate([float]$c, [float]$c)
  $m.Scale($scale, $scale)
  $m.Translate([float](-($box.X + $box.Width / 2)), [float](-($box.Y + $box.Height / 2)))
  $path.Transform($m)
  $g.FillPath((New-Object System.Drawing.SolidBrush($ink)), $path)
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  , $ms.ToArray()
}

$sizes = 16, 24, 32, 48, 64, 128, 256
$images = foreach ($s in $sizes) { , (New-IconImage $s) }

$out = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter($out)
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $dim = [byte]($sizes[$i] % 256)
  $w.Write($dim); $w.Write($dim); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([uint16]1); $w.Write([uint16]32)
  $w.Write([uint32]$images[$i].Length); $w.Write([uint32]$offset)
  $offset += $images[$i].Length
}
foreach ($img in $images) { $w.Write([byte[]]$img) }
$w.Flush()
foreach ($file in 'desktop\horoof.ico', 'public\favicon.ico') {
  [System.IO.File]::WriteAllBytes((Join-Path $root $file), $out.ToArray())
}
[System.IO.File]::WriteAllBytes((Join-Path $env:TEMP 'horoof-icon-preview.png'), [byte[]]$images[$sizes.Count - 1])
Write-Host 'icon written'
