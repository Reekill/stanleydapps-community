# Run in a fresh PowerShell session with JDK 17, SDK/NDK and Rust installed.
# Build an unsigned APK, replacing local compiler paths before linking.
param([switch]$AppBundle, [ValidateSet("aarch64","x86_64")][string[]]$Targets=@("aarch64","x86_64"))
$ErrorActionPreference="Stop"
if ($env:SDA_CHANNEL -eq "direct") {
  if ($AppBundle) { throw "Use store distribution for bundles" }
  if (!$env:SDA_COMMUNITY_UPDATE_KEY -or !$env:SDA_COMMUNITY_UPDATE_URL) {throw "Missing update config"}
}
$project=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path
$paths=@($env:USERPROFILE,$env:LOCALAPPDATA,$env:CARGO_HOME,$env:RUSTUP_HOME,$env:ANDROID_HOME,$env:NDK_HOME,$env:CARGO_TARGET_DIR,$project)
$paths+=Join-Path $env:USERPROFILE ".cargo"
$paths+=Join-Path $env:USERPROFILE ".rustup"
$files=New-Object -ComObject Scripting.FileSystemObject
$src=@($paths|Where-Object {$_ -and (Test-Path -LiteralPath $_ -PathType Container)}|ForEach-Object{
  $path=(Resolve-Path -LiteralPath $_).Path
  foreach($prefix in @($path,$files.GetFolder($path).ShortPath)){
    $prefix
    $prefix.Replace('\','/')
  }
}|Select-Object -Unique)
if ($env:RUSTFLAGS -or $env:CARGO_ENCODED_RUSTFLAGS){throw "Use a clean shell without preset Rust flags."}
$env:CARGO_ENCODED_RUSTFLAGS=($src|ForEach-Object{"--remap-path-prefix=$_=/build"}) -join [char]31
$cc=($src|Where-Object{$_ -notmatch ' '}|ForEach-Object{"-ffile-prefix-map=$_=/build"}) -join ' '
foreach($abi in 'aarch64','x86_64'){
  foreach($prefix in 'CFLAGS','CXXFLAGS'){
    $variable="$prefix"+'_'+$abi+'_linux_android'
    [Environment]::SetEnvironmentVariable($variable,([Environment]::GetEnvironmentVariable($variable)+" "+$cc).Trim(),'Process')
  }
}
Push-Location -LiteralPath $project
try {
  npm run native:check
  if($LASTEXITCODE){throw "TypeScript check failed"}
  if ($AppBundle) {
    npm run tauri -- android build --aab --target @Targets
    if ($LASTEXITCODE) {throw "AAB build failed"}
    return
  }
  npm run tauri -- android build --apk --target @Targets
  if($LASTEXITCODE){throw "Build failed"}
  $apk=Join-Path $project "src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk"
  python scripts/check-apk.py $apk
  if($LASTEXITCODE){throw "APK validation failed"}
} finally {
  Pop-Location
}
