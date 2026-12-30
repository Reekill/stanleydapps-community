# Verify a final Windows package before signing a public update manifest.
# Run in PowerShell 7 on a clean Windows worker with default trust settings.
param(
  [Parameter(Mandatory)][string]$Package,
  [Parameter(Mandatory)][ValidatePattern('^[A-Fa-f0-9]{40}$')][string]$Thumbprint
)
$ErrorActionPreference='Stop'
$packagePath=(Resolve-Path -LiteralPath $Package).Path
if([IO.Path]::GetExtension($packagePath) -ne '.msi'){throw 'Expected an MSI file'}
function Assert-ReleaseSignature([string]$Path){
  $signature=Get-AuthenticodeSignature -LiteralPath $Path
  $publisher=$signature.SignerCertificate
  if(!$publisher -or $signature.Status -ne 'Valid' -or $publisher.Subject -eq $publisher.Issuer){
    throw "Trusted Authenticode publisher required for $(Split-Path $Path -Leaf)"
  }
  if($publisher.Thumbprint -ne $Thumbprint){throw 'Unexpected signing identity'}
  if(!$signature.TimeStamperCertificate){throw 'Missing timestamp'}
  & signtool.exe verify /pa /all /tw $Path
  if($LASTEXITCODE){throw 'Authenticode validation failed'}
}
$hash=(Get-FileHash -LiteralPath $packagePath).Hash
Assert-ReleaseSignature $packagePath
$dark=Get-Command dark.exe -CommandType Application -ErrorAction SilentlyContinue|Select-Object -First 1
$tool=if($dark){$dark.Source}else{(Get-Item "$env:LOCALAPPDATA/tauri/WixTools-*/dark.exe"|Sort-Object FullName -Descending|Select-Object -First 1).FullName}
if(!$tool){throw 'WiX 3 dark.exe required'}
$dir=Join-Path ([IO.Path]::GetTempPath()) ("msi-review-"+[guid]::NewGuid())
$null=New-Item -ItemType Directory -Path $dir
try{
  & $tool -nologo -x "$dir/payload" $packagePath -o "$dir/package.wxs"
  if($LASTEXITCODE){throw 'MSI inspection failed'}
  $payload=@(Get-ChildItem "$dir/payload" -Recurse -File -Filter AppExe)
  if($payload.Count -ne 1){throw 'Unexpected MSI contents'}
  Copy-Item -LiteralPath $payload[0].FullName -Destination "$dir/client.exe"
  Assert-ReleaseSignature "$dir/client.exe"
  if((Get-FileHash -LiteralPath $packagePath).Hash -ne $hash){throw 'MSI changed during verification'}
  Write-Output "Verified MSI SHA256 $hash"
}finally{
  if((Split-Path $dir -Leaf) -match '^msi-review-[0-9a-f-]{36}$' -and
     (Resolve-Path -LiteralPath $dir).Path -eq [IO.Path]::GetFullPath($dir)){
    Remove-Item -LiteralPath $dir -Recurse -Force
  }
}
