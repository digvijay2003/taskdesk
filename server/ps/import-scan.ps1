# The scan: names and counts only (no key value leaves the PC here).
P host $env:COMPUTERNAME
$f = Join-Path $CD 'CLAUDE.md'
if (Test-Path -LiteralPath $f -PathType Leaf) { P claudemd (Get-Item -LiteralPath $f).Length }
# git's name and email: git itself, else its config files read here (git not on the PATH, e.g. only GitHub Desktop).
$gn = $null; $ge = $null
if (Get-Command git -ErrorAction SilentlyContinue) { $gn = git config --global user.name 2>$null; $ge = git config --global user.email 2>$null }
if (-not $gn -or -not $ge) {
  $files = @()
  if ($env:HOME) { $files += Join-Path $env:HOME '.gitconfig' }
  if ($env:HOMEDRIVE -and $env:HOMEPATH) { $files += Join-Path ($env:HOMEDRIVE + $env:HOMEPATH) '.gitconfig' }
  $files += Join-Path $UH '.gitconfig'
  $files += if ($env:XDG_CONFIG_HOME) { Join-Path $env:XDG_CONFIG_HOME 'git\config' } else { Join-Path $UH '.config\git\config' }
  foreach ($c in $files) {
    if (-not (Test-Path -LiteralPath $c -PathType Leaf)) { continue }
    $u = $false
    foreach ($l in [IO.File]::ReadAllLines($c)) {
      $t = $l.Trim()
      if ($t.StartsWith('[')) { $u = (($t -replace '\s', '').ToLower() -eq '[user]'); continue }
      if ($u -and $t -match '^(name|email)\s*=\s*(.*)$') {
        $v = $Matches[2].Trim().Trim('"')
        if ($Matches[1].ToLower() -eq 'name' -and -not $gn) { $gn = $v } elseif ($Matches[1].ToLower() -eq 'email' -and -not $ge) { $ge = $v }
      }
    }
    if ($gn -and $ge) { break }
  }
}
P gitname $gn
P gitemail $ge
if (Get-Command gh -ErrorAction SilentlyContinue) { P gh ((gh auth status --hostname github.com 2>&1) -join ' ') }
if (Get-Command claude -ErrorAction SilentlyContinue) { P claude ((claude auth status 2>$null) -join ' ') }
P pwlook 1
foreach ($d in 'Downloads', 'Desktop', 'Documents') { $p = Join-Path $UH $d; if (Test-Path $p) { P pwread $d; Get-ChildItem -LiteralPath $p -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt (Get-Date).AddDays(-120) -and $_.Name -match '__PW_FILE__' } | Select-Object -First 30 | ForEach-Object { Write-Output ('pwfile' + $TAB + $_.Length + $TAB + $_.FullName) } } }
# Connectors and memory: no Dreamshift command line here, so their names and counts in one line the server reads.
$sv = Servers $false
$notes = @(MemFiles | Where-Object { $_.f.Name -ne 'MEMORY.md' }).Count
$j = @{ v = 1; servers = $sv; notes = $notes } | ConvertTo-Json -Compress -Depth 8
# The answer keeps its last 20 KB: this line comes last (before `end`), and many servers send less (the import then
# refuses a local one whose arguments the scan did not show).
if ($j.Length -gt 12000) {
  $short = @{}
  foreach ($k in @($sv.Keys)) { $short[$k] = @{ type = $sv[$k]['type']; url = $sv[$k]['url']; command = $sv[$k]['command'] } }
  $j = @{ v = 1; servers = $short; notes = $notes; short = $true } | ConvertTo-Json -Compress -Depth 8
}
Write-Output ('winkit' + $TAB + $j)
P end 1
