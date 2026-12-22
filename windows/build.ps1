# Сборка установщика. Нужны только Windows и Node.js 24 (x64); из интернета ничего не скачивается.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$ver = (Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$fw = Split-Path $csc
$work = Join-Path ([IO.Path]::GetTempPath()) 'highway-build'
$dist = Join-Path $root 'dist'
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
$pay = Join-Path $work 'payload'
New-Item -ItemType Directory -Force "$pay\app", "$pay\runtime", $dist | Out-Null

$node = (Get-Command node.exe).Source
if ((Get-AuthenticodeSignature $node).Status -ne 'Valid') { throw 'node.exe: подпись не подтверждена' }
Copy-Item $node "$pay\runtime\node.exe"
Copy-Item "$root\package.json" "$pay\app"
Copy-Item "$root\server", "$root\web" "$pay\app" -Recurse
Copy-Item "$root\docs\Инструкция.html" $pay
Copy-Item "$root\docs\NODE-LICENSE.txt" "$pay\runtime"

[IO.File]::WriteAllText("$work\Version.cs", "[assembly: System.Reflection.AssemblyVersion(`"$ver.0`")]`n[assembly: System.Reflection.AssemblyFileVersion(`"$ver.0`")]`n[assembly: System.Reflection.AssemblyTitle(`"Highway`")]`n[assembly: System.Reflection.AssemblyProduct(`"Highway`")]")
function Build([string]$out, [string]$src, [string[]]$extra) {
  $a = @('/nologo', '/optimize+', '/platform:x64', '/target:winexe', '/codepage:65001', "/win32icon:$root\web\icons\icon.ico", "/out:$out", '/r:System.ServiceProcess.dll', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Core.dll', '/r:Microsoft.CSharp.dll', '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll') + $extra + @("$root\windows\$src", "$work\Version.cs")
  & $csc $a
  if ($LASTEXITCODE) { throw "Ошибка сборки: $src" }
}
Build "$pay\HighwayService.exe" 'HighwayService.cs' @()
Build "$pay\Highway.exe" 'Highway.cs' @("/win32manifest:$root\windows\user.manifest")
Build "$pay\Uninstall.exe" 'Setup.cs' @('/define:UNINSTALL', "/win32manifest:$root\windows\admin.manifest")
Add-Type -AssemblyName System.IO.Compression.FileSystem
# пути внутри архива — с прямой чертой, как требует формат
$zip = [IO.Compression.ZipFile]::Open("$work\payload.zip", 'Create')
Get-ChildItem $pay -Recurse -File | ForEach-Object { [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $_.FullName.Substring($pay.Length + 1).Replace('\', '/'), 'Optimal') }
$zip.Dispose()
Build "$dist\Highway-Setup.exe" 'Setup.cs' @("/resource:$work\payload.zip,payload.zip", "/win32manifest:$root\windows\admin.manifest")
Copy-Item "$root\docs\Инструкция.html" $dist
Get-Item "$dist\Highway-Setup.exe" | Select-Object Name, @{n='МБ';e={[math]::Round($_.Length/1MB,1)}}, LastWriteTime
