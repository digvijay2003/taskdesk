# The read for an import: the ticked parts (key values inside) as lines, gzip and base64 in parts of 180 KB in a
# folder of its own under %TEMP%, which the server reads with file.read and then deletes (the answer of a command has
# room for only 20 KB). Lines: servers<TAB>json, claudemd<TAB>base64, mem<TAB>dir<TAB>name<TAB>mtime<TAB>base64.
$want = '__PARTS__' -split ','
$dir = Join-Path ([IO.Path]::GetTempPath()) 'td-import-__TOKEN__'
# An earlier read that stopped halfway (a refused question, a restart) left its folder: never keys lying around.
Get-ChildItem -LiteralPath ([IO.Path]::GetTempPath()) -Directory -Filter 'td-import-*' -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
try {
$sb = New-Object System.Text.StringBuilder
if ($want -contains 'connectors') { [void]$sb.Append('servers' + $TAB + ((Servers $true) | ConvertTo-Json -Compress -Depth 8) + "`n") }
if ($want -contains 'claudeMd') {
  $f = Join-Path $CD 'CLAUDE.md'
  if ((Test-Path -LiteralPath $f -PathType Leaf) -and (Get-Item -LiteralPath $f).Length -le 190000) { [void]$sb.Append('claudemd' + $TAB + [Convert]::ToBase64String([IO.File]::ReadAllBytes($f)) + "`n") }
}
if ($want -contains 'memory') {
  $total = 0; $n = 0
  foreach ($m in @(MemFiles)) {
    $len = $m.f.Length
    if ($len -gt 65536 -or $n -ge 2000 -or ($total + $len) -gt 4194304) { continue }
    $total += $len; $n++
    $ms = [DateTimeOffset]::new($m.f.LastWriteTimeUtc).ToUnixTimeMilliseconds()
    [void]$sb.Append('mem' + $TAB + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($m.dir)) + $TAB + $m.f.Name + $TAB + $ms + $TAB + [Convert]::ToBase64String([IO.File]::ReadAllBytes($m.f.FullName)) + "`n")
  }
}
$bytes = [Text.Encoding]::UTF8.GetBytes($sb.ToString())
$buf = New-Object IO.MemoryStream
$gz = New-Object IO.Compression.GZipStream($buf, [IO.Compression.CompressionMode]::Compress)
$gz.Write($bytes, 0, $bytes.Length)
$gz.Close()
$b64 = [Convert]::ToBase64String($buf.ToArray())
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$size = 180000
$count = [Math]::Max(1, [Math]::Ceiling($b64.Length / $size))
for ($i = 0; $i -lt $count; $i++) {
  $s = $i * $size
  [IO.File]::WriteAllText((Join-Path $dir ('part' + $i + '.txt')), $b64.Substring($s, [Math]::Min($size, $b64.Length - $s)))
}
Write-Output ('chunks' + $TAB + $dir + $TAB + $count + $TAB + $b64.Length)
} catch {
  Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
  throw
}
