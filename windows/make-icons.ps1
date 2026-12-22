# Рисует значки программы (PNG и ICO).
param([Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
function New-Png([int]$s) {
  $b = New-Object Drawing.Bitmap $s, $s
  $g = [Drawing.Graphics]::FromImage($b); $g.SmoothingMode = 'AntiAlias'; $g.Clear([Drawing.Color]::Transparent)
  $k = $s / 100.0; $r = 36 * $k
  $p = New-Object Drawing.Drawing2D.GraphicsPath
  $e = $s - $r
  $p.AddArc(0, 0, $r, $r, 180, 90); $p.AddArc($e, 0, $r, $r, 270, 90); $p.AddArc($e, $e, $r, $r, 0, 90); $p.AddArc(0, $e, $r, $r, 90, 90); $p.CloseFigure()
  $g.FillPath((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(29, 95, 166))), $p)
  $pt = { param($x, $y) New-Object Drawing.PointF ($x * $k), ($y * $k) }
  $g.FillPolygon([Drawing.Brushes]::White, [Drawing.PointF[]]@((& $pt 38 16), (& $pt 62 16), (& $pt 86 86), (& $pt 14 86)))
  $a = New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(240, 160, 32))
  $g.FillRectangle($a, 47 * $k, 21 * $k, 6 * $k, 13 * $k); $g.FillRectangle($a, 46.5 * $k, 42 * $k, 7 * $k, 16 * $k); $g.FillRectangle($a, 46 * $k, 66 * $k, 8 * $k, 20 * $k)
  $g.Dispose(); $m = New-Object IO.MemoryStream; $b.Save($m, [Drawing.Imaging.ImageFormat]::Png); $b.Dispose()
  , $m.ToArray()
}
New-Item -ItemType Directory -Force $Out | Out-Null
foreach ($s in 192, 512) { [IO.File]::WriteAllBytes((Join-Path $Out "icon-$s.png"), (New-Png $s)) }
$sizes = 16, 24, 32, 48, 64, 256
$png = @{}; foreach ($s in $sizes) { $png[$s] = New-Png $s }
$ms = New-Object IO.MemoryStream; $w = New-Object IO.BinaryWriter $ms
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count)
$off = 6 + 16 * $sizes.Count
foreach ($s in $sizes) { $d = [byte]($s % 256); $w.Write($d); $w.Write($d); $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$png[$s].Length); $w.Write([uint32]$off); $off += $png[$s].Length }
foreach ($s in $sizes) { $w.Write([byte[]]$png[$s]) }
[IO.File]::WriteAllBytes((Join-Path $Out 'icon.ico'), $ms.ToArray())
