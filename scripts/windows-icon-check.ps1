# Which icon Windows really shows for the installed Dreamshift: starts it from its Start menu shortcut (like a person),
# reads the icons of its window (WM_GETICON, the window class) and of the shortcut, compares each with our
# assets/Taskdesk.ico, Electron's own icon and Windows' generic program icon, checks that the window claims the
# shortcut's AppUserModelID (the taskbar takes the button's icon from the shortcut of that id) and names an icon file
# that is there, and saves the icons plus a screenshot of the taskbar to -Out.
# -Portable <Taskdesk.exe of the zip> checks the unzipped app too: its own id (never the installed app's) and its icon.
#
#   pwsh scripts/windows-icon-check.ps1 -Out dist-desktop/icons     (after windows-install-check.ps1)
param([string] $Out = 'dist-desktop/icons', [string] $ElectronExe = 'node_modules/electron/dist/electron.exe', [string] $Portable)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Out = (Resolve-Path $Out).Path
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class W {
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", EntryPoint="GetClassLongPtrW")] public static extern IntPtr GetClassLongPtr(IntPtr h, int i);
}
'@
. "$PSScriptRoot/windows-props.ps1"
$SquirrelId = 'com.squirrel.taskdesk.Taskdesk' # electron/updater.cjs SQUIRREL_ID
$env:TASKDESK_SMOKE = $null
$env:TASKDESK_URL = 'http://127.0.0.1:9'
# The executable stays Taskdesk.exe (Squirrel id and install path stay taskdesk), so the process name is Taskdesk.
Get-Process Taskdesk -ErrorAction SilentlyContinue | Stop-Process -Force
$programs = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$lnk = Get-ChildItem -Path $programs -Recurse -Include 'Dreamshift*.lnk' | Select-Object -First 1
$sc = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk.FullName)
$lnkId = [AppModel]::OfFile($lnk.FullName, 5)
Write-Host "shortcut: $($lnk.FullName)"
Write-Host "  target: $($sc.TargetPath) $($sc.Arguments)"
Write-Host "  icon:   $($sc.IconLocation)"
Write-Host "  AppUserModelID: $lnkId"

function Find-Window {
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 1
    $p = Get-Process Taskdesk -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
    if ($p) { Write-Host "window: '$($p.MainWindowTitle)' of $($p.Path)"; Start-Sleep -Seconds 4; return $p.MainWindowHandle }
  }
  throw 'No Dreamshift window'
}

function Bmp([System.Drawing.Icon] $icon) {
  $b = [System.Drawing.Bitmap]::new(32, 32)
  $g = [System.Drawing.Graphics]::FromImage($b)
  [void] $g.Clear([System.Drawing.Color]::White)
  [void] $g.DrawIcon($icon, [System.Drawing.Rectangle]::new(0, 0, 32, 32))
  [void] $g.Dispose()
  return ,$b
}
function PixelDiff($a, $b) {
  $d = 0
  for ($x = 0; $x -lt 32; $x++) { for ($y = 0; $y -lt 32; $y++) {
    $p = $a.GetPixel($x, $y); $q = $b.GetPixel($x, $y)
    $d += [math]::Abs($p.R - $q.R) + [math]::Abs($p.G - $q.G) + [math]::Abs($p.B - $q.B)
  } }
  $d
}
# Taskdesk.exe embeds Taskdesk.ico (kept for existing-user reveal continuity) while fresh windows switch to Dreamshift.ico.
$oursTaskdesk = Bmp ([System.Drawing.Icon]::new((Resolve-Path 'assets/Taskdesk.ico').Path, 32, 32))
$oursDreamshift = Bmp ([System.Drawing.Icon]::new((Resolve-Path 'assets/Dreamshift.ico').Path, 32, 32))
$theirs = Bmp ([System.Drawing.Icon]::ExtractAssociatedIcon((Resolve-Path $ElectronExe).Path))
$generic = Bmp ([System.Drawing.SystemIcons]::Application)
$oursTaskdesk.Save("$Out/ours-taskdesk.png"); $oursDreamshift.Save("$Out/ours-dreamshift.png"); $theirs.Save("$Out/electron.png"); $generic.Save("$Out/generic.png")

$found = @{}
# Ours only when it is closer to our Taskdesk or Dreamshift icon than to Electron's and to Windows' generic one.
function Judge([string] $name, $b) {
  $b.Save("$Out/$($name -replace ' ', '-').png")
  $o = [math]::Min((PixelDiff $b $oursTaskdesk), (PixelDiff $b $oursDreamshift))
  $e = PixelDiff $b $theirs; $g = PixelDiff $b $generic
  $ok = $o -lt $e -and $o -lt $g
  $script:found[$name] = $ok
  Write-Host "${name}: $(if ($ok) { 'ours' } elseif ($g -le $e) { 'GENERIC' } else { 'ELECTRON' }) (diff ours $o, electron $e, generic $g)"
}
function Check-Window([IntPtr] $win, [string] $label) {
  foreach ($k in @(@{ n = 'WM_GETICON big'; h = { [W]::SendMessage($win, 0x7F, [IntPtr]1, [IntPtr]::Zero) } },
                   @{ n = 'WM_GETICON small'; h = { [W]::SendMessage($win, 0x7F, [IntPtr]0, [IntPtr]::Zero) } },
                   @{ n = 'class icon'; h = { [W]::GetClassLongPtr($win, -14) } },
                   @{ n = 'class small icon'; h = { [W]::GetClassLongPtr($win, -34) } })) {
    $h = & $k.h
    if ($h -eq [IntPtr]::Zero) { Write-Host "$label $($k.n): none"; continue }
    Judge "$label $($k.n)" (Bmp ([System.Drawing.Icon]::FromHandle($h)))
  }
  $id = [AppModel]::OfWindow($win, 5)
  $relaunchIcon = [AppModel]::OfWindow($win, 3)
  Write-Host "$label window AppUserModelID: $id"
  Write-Host "$label window relaunch: $([AppModel]::OfWindow($win, 2)) | icon $relaunchIcon | name $([AppModel]::OfWindow($win, 4))"
  $file = ($relaunchIcon -split ',')[0]
  $script:found["$label relaunch icon file"] = [bool] ($file -and (Test-Path $file))
  if ($file -and (Test-Path $file)) { Judge "$label relaunch icon" (Bmp ([System.Drawing.Icon]::ExtractAssociatedIcon($file))) }
  return $id
}

Start-Process -FilePath $lnk.FullName
$win = Find-Window
$winId = Check-Window $win 'installed'
$found['shortcut id'] = $lnkId -ceq $SquirrelId
$found['window id = shortcut id'] = $winId -ceq $lnkId
$iconFile = ($sc.IconLocation -split ',')[0]
if ($iconFile -and (Test-Path $iconFile)) { Judge 'shortcut icon' (Bmp ([System.Drawing.Icon]::ExtractAssociatedIcon($iconFile))) }
else { Write-Host "shortcut icon file missing: '$iconFile'"; $found['shortcut icon'] = $false }

$s = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$shot = New-Object System.Drawing.Bitmap $s.Width, $s.Height
$g = [System.Drawing.Graphics]::FromImage($shot); $g.CopyFromScreen($s.Location, [System.Drawing.Point]::Empty, $s.Size); $g.Dispose()
$shot.Save("$Out/screen.png")
Get-Process Taskdesk -ErrorAction SilentlyContinue | Stop-Process -Force

# The zip: no shortcut carries Squirrel's id there, so it must not claim it.
if ($Portable) {
  Start-Sleep -Seconds 2
  Start-Process -FilePath (Resolve-Path $Portable).Path
  $pwin = Find-Window
  $pid5 = Check-Window $pwin 'portable'
  $found['portable id is its own'] = [bool] ($pid5 -and $pid5 -cne $SquirrelId -and $pid5.StartsWith('Taskdesk.Desktop.Portable.'))
  Get-Process Taskdesk -ErrorAction SilentlyContinue | Stop-Process -Force
}

$bad = @($found.Keys | Where-Object { -not $found[$_] })
if ($bad.Count) { throw "Not right: $($bad -join ', ')" }
Write-Host 'ok: window, shortcut and taskbar ids show our icon'
