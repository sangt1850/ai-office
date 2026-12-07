# Creates desktop shortcuts: "AI Office (dev)" starts/restarts, "AI Office (stop)" stops.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\make-shortcut.ps1
$root = Split-Path -Parent $PSScriptRoot
$wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
$desktop = [Environment]::GetFolderPath('Desktop')
$shell = New-Object -ComObject WScript.Shell

function New-Link($name, $arguments, $icon) {
  $lnk = $shell.CreateShortcut((Join-Path $desktop "$name.lnk"))
  $lnk.TargetPath = $wscript
  $lnk.Arguments = $arguments
  $lnk.WorkingDirectory = $root
  $lnk.WindowStyle = 7
  $lnk.IconLocation = $icon
  $lnk.Save()
  Write-Host "created: $name"
}

New-Link 'AI Office (dev)'  "//B //Nologo `"$root\scripts\dev-bg.vbs`" start" "$env:SystemRoot\System32\shell32.dll,13"
New-Link 'AI Office (stop)' "//B //Nologo `"$root\scripts\dev-bg.vbs`" stop" "$env:SystemRoot\System32\shell32.dll,131"

