param([ValidateSet('internal','direct','store')][string]$Channel='internal',
      [ValidatePattern('^[A-Fa-f0-9]{40}$')][string]$SigningThumbprint,
      [switch]$AllowTestCertificate)
if($AllowTestCertificate -and !$SigningThumbprint){throw 'Specify the test signing certificate thumbprint'}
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
  $argsTauri=@()
  if ($Channel -eq 'direct') { $argsTauri=@('--config','src-tauri/direct.conf.json') }
  npm run tauri -- build --ci --no-bundle @argsTauri
  if ($LASTEXITCODE) {throw 'Build failed'}
  $target=if($env:CARGO_TARGET_DIR){$env:CARGO_TARGET_DIR}else{"$root/src-tauri/target"}
  $version=(Get-Content "$root/src-tauri/tauri.conf.json" -Raw | ConvertFrom-Json).version
  $exe=Join-Path $target 'release/stanleydapps-community.exe'
  if (!(Get-Command mt.exe -ErrorAction SilentlyContinue)) {
    $sdkRoot=[Environment]::GetFolderPath('ProgramFilesX86')
    $tool=Get-ChildItem "$sdkRoot/Windows Kits/10/bin/*/x64/mt.exe" | Sort-Object FullName -Descending | Select-Object -First 1
    if (!$tool) {throw 'Windows SDK manifest tool required'}
    $env:Path="$($tool.DirectoryName);$env:Path"
  }
  python scripts/windows-manifest.py $exe $version
  if ($LASTEXITCODE) {throw 'Manifest validation failed'}
  if ($SigningThumbprint) {
    & "$PSScriptRoot/bundle-signed-windows.ps1" -Channel $Channel -Thumbprint $SigningThumbprint -AllowTestCertificate:$AllowTestCertificate
    return
  }
  npm run tauri -- bundle --ci --bundles msi @argsTauri
  if ($LASTEXITCODE) {throw 'Packaging failed'}
  Write-Host 'Local MSI only. Check Authenticode, installer identity and upgrade path before signing any update.'
} finally {Pop-Location}
