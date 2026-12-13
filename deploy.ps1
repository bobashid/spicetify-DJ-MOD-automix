# Installs the standalone AI DJ (djai.js) into Spicetify's extensions folder, enables it, and
# re-applies (restarts Spotify).
#
# The standalone replaces the DJ Mix crossfade pair. Those extensions touched the player volume
# during a mix and could leave it stuck low, so djmix.js and djmix-ai.js are removed from the
# enabled list here even though their files stay on disk.
#
# Note: "spicetify config extensions X" only ever ADDS X to the list, so the list is rewritten in
# config-xpui.ini directly instead.
$spicetify = (Get-Command spicetify -ErrorAction SilentlyContinue).Source
if (-not $spicetify) {
  # The installer puts the CLI here; it's only on PATH in shells opened after installing.
  $fallback = Join-Path $env:LOCALAPPDATA "spicetify\spicetify.exe"
  if (Test-Path $fallback) { $spicetify = $fallback }
  else { Write-Error "Spicetify not found. Install it from https://spicetify.app/docs/getting-started"; exit 1 }
}

$dest = Join-Path $env:APPDATA "spicetify\Extensions"
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item -Force (Join-Path $PSScriptRoot "djai.js") $dest

$ours = @("djmix.js", "djmix-ai.js", "djai.js")
$cfg = Join-Path $env:APPDATA "spicetify\config-xpui.ini"
if (Test-Path $cfg) {
  $text = Get-Content -Raw $cfg
  $m = [regex]::Match($text, '(?m)^extensions\s*=\s*(.*)$')
  $current = @()
  if ($m.Success) { $current = @($m.Groups[1].Value -split '\|' | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
  # Keep any unrelated extensions, drop our old crossfade pair, enable the standalone.
  $keep = @($current | Where-Object { $ours -notcontains $_ })
  $next = (@("djai.js") + $keep) -join "|"
  $text = [regex]::Replace($text, '(?m)^extensions\s*=.*$', "extensions            = $next")
  Set-Content -Path $cfg -Value $text -NoNewline
  Write-Host "extensions -> $next"
} else {
  & $spicetify config extensions djai.js
}

& $spicetify apply