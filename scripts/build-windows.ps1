param([ValidateSet('internal','direct','store')][string]$Channel='internal')
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location -LiteralPath $root
try {
  $env:SDA_CHANNEL=$Channel
  $env:RUSTFLAGS="--remap-path-prefix=$env:USERPROFILE=/build --remap-path-prefix=$root=/src"
  if ($root.Contains(' ') -or $env:USERPROFILE.Contains(' ')) {throw 'Use a build path without spaces or use CARGO_ENCODED_RUSTFLAGS.'}
  $env:CFLAGS="-ffile-prefix-map=$env:USERPROFILE=/build -ffile-prefix-map=$root=/src"
  $env:CXXFLAGS=$env:CFLAGS
  if ($Channel -eq 'direct') {
    if (!$env:SDA_COMMUNITY_UPDATE_KEY -or $env:SDA_COMMUNITY_UPDATE_URL -notmatch '^https://[^/@?#]+/([^?#]+/)?community/stable/latest\.json$') {throw 'Set the edition public update key and HTTPS feed.'}
  }
  npm run native:check
  if ($LASTEXITCODE) {throw 'TypeScript failed'}
  npm run native:build
  if ($LASTEXITCODE) {throw 'Frontend failed'}
  cargo test --release --locked --manifest-path src-tauri/Cargo.toml --lib
  if ($LASTEXITCODE) {throw 'Rust tests failed'}
  if ($Channel -eq "direct") { npm run tauri -- build --ci --bundles msi --config src-tauri/direct.conf.json } else { npm run tauri -- build --ci --bundles msi }
  if ($LASTEXITCODE) {throw 'Packaging failed'}
  Write-Host 'Local MSI only. Check Authenticode, installer identity and upgrade path before signing any update.'
} finally {Pop-Location}
