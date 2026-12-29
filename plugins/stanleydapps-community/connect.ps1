#Requires -Version 7.0
# Optional Windows setup. Never pass the key as an argument.
[CmdletBinding(DefaultParameterSetName='Desktop')]
param(
    [Parameter(Mandatory)][ValidateSet('codex','claude')][string]$Client,
    [Parameter(Mandatory,ParameterSetName='Server')][ValidateRange(1,65535)][int]$ServerPort,
    [Parameter(Mandatory,ParameterSetName='Forget')][switch]$Forget,
    [Parameter(Mandatory,ParameterSetName='Read')][switch]$ReadForPlugin
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Windows only. Use environment variables on other platforms.' }
$directory = Join-Path $env:LOCALAPPDATA 'StanleyDAppsCommunity\PluginKeys'
$file = Join-Path $directory ($Client.ToLowerInvariant() + '.dpapi')
if ($Forget) {
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    Write-Output 'Removed local key. Revoke the grant in Connections to invalidate all copies.'
    return
}
if ($ReadForPlugin) {
    if (![Console]::IsOutputRedirected) { throw 'Internal plugin operation only.' }
    $protected = Get-Content -LiteralPath $file -Raw | ConvertTo-SecureString
    try {
        $payload = [Net.NetworkCredential]::new('', $protected).Password
        if ($payload -cnotmatch '^(desktop|[1-9]\d{0,4}) [a-f0-9]{64}$') { throw 'Invalid settings.' }
        [Console]::Out.Write($payload)
    } finally { $protected.Dispose() }
    return
}
$target = 'desktop'
if ($ServerPort) {
    $target = $ServerPort.ToString()
} elseif (!(Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'StanleyDApps Community\stanleydapps-community.exe') -PathType Leaf)) {
    throw 'Install the Community MSI first, or use -ServerPort for your local Community server.'
}
$secret = Read-Host 'Community read-only key from Connections' -AsSecureString
try {
    $value = [Net.NetworkCredential]::new('', $secret).Password.Trim()
    if ($value -cnotmatch '^[a-f0-9]{64}$') { throw 'Invalid key format.' }
    $protected = ConvertTo-SecureString "$target $value" -AsPlainText -Force
    try {
        $null = New-Item -Path $directory -ItemType Directory -Force
        ConvertFrom-SecureString $protected | Set-Content -LiteralPath $file -Encoding ascii -NoNewline
    } finally { $protected.Dispose() }
} finally { $secret.Dispose() }
Write-Output 'Saved for the current Windows account. The grant still expires or can be revoked in Connections.'
