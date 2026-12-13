$src = Join-Path $PSScriptRoot "..\djai.js"
$dst1 = Join-Path $env:APPDATA "Spotify\Apps\xpui\extensions\djai.js"
$dst2 = Join-Path $env:APPDATA "spicetify\Extensions\djai.js"
Copy-Item -Force $src $dst1
Copy-Item -Force $src $dst2
$a = (Get-FileHash $src -Algorithm SHA1).Hash
$b = (Get-FileHash $dst1 -Algorithm SHA1).Hash
$c = (Get-FileHash $dst2 -Algorithm SHA1).Hash
"src=$a"
"dst1=$b"
"dst2=$c"
"match=$($a -eq $b -and $a -eq $c)"
