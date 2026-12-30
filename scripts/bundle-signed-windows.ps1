# Called after the native build and manifest validation. Tauri patches
# the installer marker in its EXE during bundle, before invoking signCommand.
param(
 [Parameter(Mandatory)][ValidatePattern('^[A-Fa-f0-9]{40}$')][string]$Thumbprint,
 [ValidateSet('internal','direct','store')][string]$Channel='internal',
 [switch]$AllowTestCertificate
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/..").Path
$target=if($env:CARGO_TARGET_DIR){$env:CARGO_TARGET_DIR}else{"$root/src-tauri/target"}
$cert=Get-Item -LiteralPath "Cert:\CurrentUser\My\$Thumbprint"
if(!$cert.HasPrivateKey -or $cert.NotAfter -lt (Get-Date)){throw 'Signing key unavailable or expired'}
$tool=(Get-Command signtool.exe -CommandType Application | Select-Object -First 1).Source
$dark=Get-Command dark.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$extractor=if($dark){$dark.Source}else{(Get-Item "$env:LOCALAPPDATA/tauri/WixTools-*/dark.exe" | Sort-Object FullName -Descending | Select-Object -First 1).FullName}
if(!$extractor){throw 'Install WiX 3 dark.exe for verification'}
function Test-CommunitySignature([string]$Path){
  $sig=Get-AuthenticodeSignature -LiteralPath $Path
  if($sig.SignerCertificate.Thumbprint -ne $Thumbprint){throw "Wrong signer on $Path"}
  if($sig.Status -eq 'Valid'){
    if(!$AllowTestCertificate -and !$sig.TimeStamperCertificate){throw "Missing trusted timestamp on $Path"}
    return
  }
  if(!$AllowTestCertificate -or $sig.Status -notin 'UnknownError','NotTrusted' -or $cert.Subject -ne $cert.Issuer){
    throw "Unverified Authenticode signature on $Path ($($sig.Status))"
  }
  $details=& $tool verify /pa /v $Path 2>&1 | Out-String
  if($LASTEXITCODE -and $details -notmatch 'root certificate|not trusted|0x800B0109|недоверен|корнев'){
    throw "Unexpected signature error on $Path"
  }
  Write-Warning "Local test certificate only on $(Split-Path $Path -Leaf). Do not distribute."
}
Push-Location $root
$temp=Join-Path ([IO.Path]::GetTempPath()) ("community-wix-"+[guid]::NewGuid())
try {
  $null=New-Item -ItemType Directory -Path $temp
  $signArgs=@('sign','/fd','SHA256','/s','My','/sha1',$Thumbprint)
  if(!$AllowTestCertificate){
    $tsa=$env:SDA_TIMESTAMP_URL -as [uri]
    if(!$tsa -or !$tsa.IsAbsoluteUri -or $tsa.Scheme -notin 'http','https' -or $tsa.UserInfo -or $tsa.Fragment){
      throw 'Set SDA_TIMESTAMP_URL to the RFC 3161 endpoint provided by your signing provider'
    }
    if($cert.Subject -eq $cert.Issuer){throw 'Self-signed certificates are only supported in test builds'}
    $signArgs+=@('/tr',$tsa.AbsoluteUri,'/td','SHA256')
  }
  $config=@{bundle=@{windows=@{signCommand=@{cmd=$tool;args=($signArgs+@('%1'))}}}}
  if($Channel -eq 'direct'){$config.plugins=(Get-Content src-tauri/direct.conf.json -Raw|ConvertFrom-Json).plugins}
  $config|ConvertTo-Json -Depth 12|Set-Content "$temp/sign.json" -Encoding utf8NoBOM
  $version=(Get-Content src-tauri/tauri.conf.json -Raw|ConvertFrom-Json).version
  $exe="$target/release/stanleydapps-community.exe"
  if((Get-AuthenticodeSignature -LiteralPath $exe).Status -ne 'NotSigned'){throw 'Rebuild the unsigned EXE before bundling'}
  npm run tauri -- bundle --ci --bundles msi --config "$temp/sign.json"
  if($LASTEXITCODE){throw 'MSI signing failed'}
  $msi=(Get-Item "$target/release/bundle/msi/StanleyDApps Community_$($version)_x64_en-US.msi").FullName
  Test-CommunitySignature $msi
  & $extractor -nologo -x "$temp/payload" $msi -o "$temp/package.wxs" *> "$temp/dark.log"
  if($LASTEXITCODE){throw 'Cannot inspect MSI payload'}
  $payload=@(Get-ChildItem "$temp/payload" -Recurse -File -Filter AppExe)
  if($payload.Count -ne 1){throw 'Unexpected Community MSI layout'}
  Copy-Item -LiteralPath $payload[0].FullName -Destination "$temp/installed.exe"
  Test-CommunitySignature "$temp/installed.exe"
  Write-Output "Verified MSI with embedded EXE SHA256 $((Get-FileHash "$temp/installed.exe").Hash)"
} finally {
  Pop-Location
  if((Test-Path -LiteralPath $temp) -and (Split-Path $temp -Leaf) -match '^community-wix-[0-9a-f-]{36}$' -and
     (Resolve-Path -LiteralPath $temp).Path -eq [IO.Path]::GetFullPath($temp)){
    Remove-Item -LiteralPath $temp -Recurse -Force
  }
}
