param(
    [Parameter(Mandatory=$true)][string]$LanIP,
    [Parameter(Mandatory=$true)][string]$Cert,
    [Parameter(Mandatory=$true)][string]$Key
)
$ErrorActionPreference = 'Stop'
$names = @('BISSE_LAN_IP','BISSE_CERT','BISSE_KEY','BISSE_LAN_PASSWORD')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name,'Process') }
$ptr = [IntPtr]::Zero
try {
    $env:BISSE_CERT = (Resolve-Path -LiteralPath $Cert).Path
    $env:BISSE_KEY = (Resolve-Path -LiteralPath $Key).Path
    $env:BISSE_LAN_IP = $LanIP
    $secure = Read-Host 'Adgangskode til bisse (mindst 20 tegn)' -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    $env:BISSE_LAN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    if ($env:BISSE_LAN_PASSWORD.Length -lt 20) { throw 'Adgangskoden er for kort.' }
    & (Join-Path $PSScriptRoot 'Start-Bisses-Ai-Studio.cmd') --lan
    if ($LASTEXITCODE -ne 0) { throw 'Serveren afsluttede med en fejl.' }
} finally {
    if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name,$previous[$name],'Process') }
}
