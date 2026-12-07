#Requires -Version 5.1
[CmdletBinding()]
param(
    [string] $Installationsmappe = (Get-Location).Path,

    [ValidatePattern('^[0-9a-fA-F]{64}$')]
    [string] $Sha256 = '7125bc4fb099e5f41fce07cf336601f3d1152b13ce3770a43d62669138e94fa6',

    [string] $LokalZip,

    [ValidateRange(1, 65535)]
    [int] $Port = 47612
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$releaseUrl = 'https://github.com/tobiasmejlvang-afk/Ai-Studio/releases/download/v1.7/Bisse-Ai-Studio-1.7-Windows.zip'
$releaseRoot = 'Bisse-Ai-Studio-1.7'
$maxArchive = 256MB
$maxEntry = 160MB
$maxExpanded = 600MB
$maxEntries = 6000
$required = @('server.cjs', 'Start-Windows.cmd', 'Start-Bisses-Ai-Studio.cmd', 'index.html', 'sw.js', 'pwa-release.json')

if (!$LokalZip -and $PSBoundParameters.ContainsKey('Sha256')) {
    throw 'Ved download fra GitHub bruges den faste kontrolsum. En særskilt kontrolsum kræver -LokalZip.'
}

function Get-IoPath([string] $Path) {
    $windowsPath = $Path.Replace('/', '\')
    if ($windowsPath.StartsWith('\\')) { return '\\?\UNC\' + $windowsPath.Substring(2) }
    return '\\?\' + $windowsPath
}

function Get-AttributesIfPresent([string] $Path) {
    try { [IO.File]::GetAttributes((Get-IoPath $Path)) }
    catch [IO.FileNotFoundException] { $null }
    catch [IO.DirectoryNotFoundException] { $null }
}

function Assert-SafePath([string] $Path, [switch] $File) {
    $current = $Path
    while ($current) {
        $attributes = Get-AttributesIfPresent $current
        if ($null -ne $attributes) {
            if ($attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Der er et symbolsk link eller et samlingspunkt ved '$current'. Vælg en almindelig installationsmappe."
            }
            $isDirectory = ($attributes -band [IO.FileAttributes]::Directory) -ne 0
            if ($isDirectory -eq ($File -and $current -eq $Path)) {
                throw "Stien '$current' har en anden type end den, pakken indeholder."
            }
        }
        $current = [IO.Path]::GetDirectoryName($current)
    }
}

function Assert-ServerStopped {
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if ($listeners.Where({ $_.Port -eq $Port }, 'First').Count) {
        throw "Port $Port er i brug. Gem en .bisse-kopi, luk alle studiets faner og appvinduer, og stop serveren i dens kommandovindue med Ctrl+C. Kør opdateringen igen."
    }
}

function Copy-Bounded([IO.Stream] $From, [IO.Stream] $To, [long] $Limit, [long] $Expected = -1) {
    $buffer = [byte[]]::new(65536)
    $total = 0L
    while (($count = $From.Read($buffer, 0, $buffer.Length)) -gt 0) {
        $total += $count
        if ($total -gt $Limit -or ($Expected -ge 0 -and $total -gt $Expected)) {
            throw 'En fil overstiger udgivelsens tilladte størrelse.'
        }
        $To.Write($buffer, 0, $count)
    }
    if ($Expected -ge 0 -and $total -ne $Expected) {
        throw 'En fil har en anden størrelse end den deklarerede.'
    }
}

function Save-Archive([string] $Destination) {
    $destinationStream = [IO.File]::Open((Get-IoPath $Destination), 'CreateNew', 'Write', 'None')
    try {
        if ($LokalZip) {
            $source = [IO.File]::Open((Get-IoPath (Get-Item -LiteralPath $LokalZip).FullName), 'Open', 'Read', 'Read')
            try { Copy-Bounded $source $destinationStream $maxArchive $source.Length }
            finally { $source.Dispose() }
            return
        }
        Add-Type -AssemblyName System.Net.Http
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $client = [Net.Http.HttpClient]::new()
        try {
            $response = $client.GetAsync($releaseUrl, [Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
            try {
                $null = $response.EnsureSuccessStatusCode()
                if ($response.RequestMessage.RequestUri.Scheme -ne 'https') {
                    throw 'GitHub tilbød en forbindelse uden HTTPS.'
                }
                $length = $response.Content.Headers.ContentLength
                if ($null -ne $length -and ($length -lt 1 -or $length -gt $maxArchive)) {
                    throw 'GitHub tilbød en fil med ugyldig størrelse.'
                }
                $download = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
                try {
                    $expected = if ($null -eq $length) { -1 } else { $length }
                    Copy-Bounded $download $destinationStream $maxArchive $expected
                } finally { $download.Dispose() }
            } finally { $response.Dispose() }
        } finally { $client.Dispose() }
    } finally { $destinationStream.Dispose() }
}

function Expand-VerifiedArchive([string] $ArchivePath, [string] $Folder) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead((Get-IoPath $ArchivePath))
    try {
        if ($zip.Entries.Count -lt $required.Count -or $zip.Entries.Count -gt $maxEntries) {
            throw 'ZIP-pakken har et ugyldigt antal poster.'
        }
        $paths = [Collections.Generic.Dictionary[string, bool]]::new([StringComparer]::OrdinalIgnoreCase)
        $files = [Collections.Generic.List[string]]::new()
        $total = 0L
        foreach ($entry in $zip.Entries) {
            $name = $entry.FullName
            if (!$name.StartsWith("$releaseRoot/", [StringComparison]::Ordinal)) {
                throw "ZIP-pakken har en post uden for versionsmappen '$releaseRoot'."
            }
            $mode = ($entry.ExternalAttributes -shr 16) -band 61440
            if ($mode -notin @(0, 16384, 32768) -or ($entry.ExternalAttributes -band 1024)) {
                throw 'ZIP-pakken har en linkpost eller en post af en ukendt type.'
            }
            $directory = $name.EndsWith('/')
            if (($mode -eq 16384 -and !$directory) -or ($mode -eq 32768 -and $directory) -or ($directory -and $entry.Length)) {
                throw 'ZIP-pakkens fil- og mappemarkeringer stemmer ikke overens.'
            }
            $relative = $name.Substring($releaseRoot.Length + 1)
            if (!$relative) { continue }
            if ($directory) { $relative = $relative.Substring(0, $relative.Length - 1) }
            if ($relative -eq '.bisse-opdateringslaas') { throw 'ZIP-pakken bruger opdateringens interne låsesti.' }
            $parts = $relative.Split('/')
            foreach ($part in $parts) {
                if (!$part -or $part.EndsWith('.') -or $part.EndsWith(' ') -or
                    $part.IndexOfAny([IO.Path]::GetInvalidFileNameChars()) -ge 0 -or
                    $part -match '^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]|CONIN\$|CONOUT\$)(\.|$)') {
                    throw 'ZIP-pakken indeholder et ugyldigt Windows-filnavn.'
                }
            }
            if ($paths.ContainsKey($relative)) { throw "ZIP-pakken indeholder den samme sti flere gange: '$relative'." }
            $paths.Add($relative, $directory)
            if ($directory) { continue }
            $total += $entry.Length
            if ($entry.Length -gt $maxEntry -or $total -gt $maxExpanded) {
                throw 'De udpakkede filer overstiger udgivelsens tilladte størrelse.'
            }
            $files.Add($relative)
        }
        foreach ($relative in $paths.Keys) {
            $parentPath = [IO.Path]::GetDirectoryName($relative.Replace('/', '\'))
            while ($parentPath) {
                $rooted = $parentPath.Replace('\', '/')
                if ($paths.ContainsKey($rooted) -and !$paths[$rooted]) {
                    throw 'ZIP-pakken bruger samme sti som både fil og mappe.'
                }
                $parentPath = [IO.Path]::GetDirectoryName($parentPath)
            }
        }
        foreach ($name in $required) {
            if (!$paths.ContainsKey($name) -or $paths[$name]) { throw "ZIP-pakken mangler '$name'." }
        }
        foreach ($relative in $files) {
            $entry = $zip.GetEntry("$releaseRoot/$relative")
            $destination = Join-Path $Folder $relative
            $null = [IO.Directory]::CreateDirectory((Get-IoPath ([IO.Path]::GetDirectoryName($destination))))
            $source = $entry.Open()
            try {
                $target = [IO.File]::Open((Get-IoPath $destination), 'CreateNew', 'Write', 'None')
                try { Copy-Bounded $source $target $maxEntry $entry.Length }
                finally { $target.Dispose() }
            } finally { $source.Dispose() }
        }
        $manifest = [IO.File]::ReadAllText((Get-IoPath (Join-Path $Folder 'pwa-release.json'))) | ConvertFrom-Json
        if ($manifest.version -ne '1.7-pwa') { throw 'ZIP-pakken indeholder ikke Bisse’’s Ai Studio 1.7.' }
        return $files
    } finally { $zip.Dispose() }
}

$item = Get-Item -LiteralPath $Installationsmappe
if (!$item.PSIsContainer -or $item.PSProvider.Name -ne 'FileSystem') {
    throw 'Vælg en installationsmappe i Windows-filsystemet.'
}
$root = $item.FullName
$parent = [IO.Path]::GetDirectoryName($root)
if (!$parent) { throw 'Vælg studiets mappe frem for et helt drev.' }
Assert-SafePath $root
foreach ($name in @('server.cjs', 'Start-Bisses-Ai-Studio.cmd')) {
    $path = Join-Path $root $name
    Assert-SafePath $path -File
    if (![IO.File]::Exists((Get-IoPath $path))) { throw "Installationsmappen mangler '$name'." }
}
if (!(Select-String -LiteralPath (Join-Path $root 'server.cjs') -SimpleMatch '47612' -Quiet) -or
    !(Select-String -LiteralPath (Join-Path $root 'Start-Bisses-Ai-Studio.cmd') -SimpleMatch 'server.cjs' -Quiet)) {
    throw 'Mappen ligner ikke en kendt Bisse’’s Ai Studio-installation.'
}
Assert-ServerStopped

$id = [Guid]::NewGuid().ToString('N')
$stage = Join-Path $parent ".bisse-opdatering-$id"
$backup = Join-Path $parent ("Bisse-backup-{0}-{1}" -f (Get-Date -Format 'yyyyMMdd-HHmmss'), $id.Substring(0, 8))
$stagePrefix = $parent.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
$lockPath = Join-Path $root '.bisse-opdateringslaas'
$lock = [IO.File]::Open((Get-IoPath $lockPath), 'CreateNew', 'Write', 'None')
$changed = [Collections.Generic.List[object]]::new()
$createdFolders = [Collections.Generic.List[string]]::new()
$stageOwned = $false
try {
    if (Get-AttributesIfPresent $stage) { throw 'Den midlertidige arbejdsmappe findes allerede.' }
    $null = [IO.Directory]::CreateDirectory((Get-IoPath $stage))
    $stageOwned = $true
    $archive = Join-Path $stage 'udgivelse.zip'
    $payload = Join-Path $stage 'filer'
    Write-Host 'Henter og kontrollerer Windows-pakken …'
    Save-Archive $archive
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $archiveStream = [IO.File]::OpenRead((Get-IoPath $archive))
        try { $expectedHash = [BitConverter]::ToString($sha.ComputeHash($archiveStream)).Replace('-', '') }
        finally { $archiveStream.Dispose() }
    } finally { $sha.Dispose() }
    if ($expectedHash -ne $Sha256) { throw 'SHA-256 stemmer ikke med udgivelsens kontrolsum. Ingen programfiler er udskiftet.' }
    $files = @(Expand-VerifiedArchive $archive $payload)
    foreach ($relative in $files) { Assert-SafePath (Join-Path $root $relative) -File }
    Assert-ServerStopped

    if (Get-AttributesIfPresent $backup) { throw 'Sikkerhedskopiens mappe findes allerede.' }
    $null = [IO.Directory]::CreateDirectory((Get-IoPath $backup))
    $originals = Join-Path $backup 'programfiler'
    $plan = foreach ($relative in $files) {
        $destination = Join-Path $root $relative
        $previous = [IO.File]::Exists((Get-IoPath $destination))
        if ($previous) {
            $saved = Join-Path $originals $relative
            $null = [IO.Directory]::CreateDirectory((Get-IoPath ([IO.Path]::GetDirectoryName($saved))))
            [IO.File]::Copy((Get-IoPath $destination), (Get-IoPath $saved), $false)
        }
        [pscustomobject]@{ Relative = $relative; Previous = $previous }
    }
    $backupManifest = [pscustomobject]@{ Installation = $root; Release = '1.7'; Sha256 = $expectedHash; Files = $plan }
    [IO.File]::WriteAllText((Get-IoPath (Join-Path $backup 'opdatering.json')), ($backupManifest | ConvertTo-Json -Depth 4))

    Assert-ServerStopped
    Write-Host 'Opdaterer programfiler. Billedprojekter og browserlager berøres ikke.'
    foreach ($row in $plan) {
        $destination = Join-Path $root $row.Relative
        $newFile = Join-Path $payload $row.Relative
        $directory = [IO.Path]::GetDirectoryName($destination)
        $missing = [Collections.Generic.Stack[string]]::new()
        while (![IO.Directory]::Exists((Get-IoPath $directory))) {
            $missing.Push($directory)
            $directory = [IO.Path]::GetDirectoryName($directory)
        }
        foreach ($folder in $missing) {
            $null = [IO.Directory]::CreateDirectory((Get-IoPath $folder))
            $createdFolders.Add($folder)
        }
        if ($row.Previous) {
            [IO.File]::Replace((Get-IoPath $newFile), (Get-IoPath $destination), [NullString]::Value, $true)
        } else {
            [IO.File]::Move((Get-IoPath $newFile), (Get-IoPath $destination))
        }
        $changed.Add($row)
    }
    Write-Host "Bisse’s Ai Studio 1.7 er installeret. Start med Start-Windows.cmd på samme adresse og i samme browserprofil."
    Write-Host "Sikkerhedskopien af de udskiftede programfiler ligger i $backup."
} catch {
    $failure = $_
    $rollbackErrors = [Collections.Generic.List[string]]::new()
    for ($index = $changed.Count - 1; $index -ge 0; $index--) {
        $row = $changed[$index]
        $destination = Join-Path $root $row.Relative
        try {
            if ($row.Previous) { [IO.File]::Copy((Get-IoPath (Join-Path $originals $row.Relative)), (Get-IoPath $destination), $true) }
            else { [IO.File]::Delete((Get-IoPath $destination)) }
        } catch { $rollbackErrors.Add($row.Relative) }
    }
    for ($index = $createdFolders.Count - 1; $index -ge 0; $index--) {
        try { [IO.Directory]::Delete((Get-IoPath $createdFolders[$index]), $false) }
        catch [IO.IOException] { }
    }
    if ($rollbackErrors.Count) {
        throw "Opdateringen blev afbrudt. Gendan følgende filer fra $backup - $($rollbackErrors -join ', '). Oprindelig fejl - $($failure.Exception.Message)"
    }
    throw $failure
} finally {
    $lock.Dispose()
    [IO.File]::Delete((Get-IoPath $lockPath))
    $stagePath = [IO.Path]::GetFullPath($stage)
    if ($stageOwned -and $stagePath.StartsWith($stagePrefix, [StringComparison]::OrdinalIgnoreCase) -and
        [IO.Path]::GetFileName($stagePath) -eq ".bisse-opdatering-$id") {
        [IO.Directory]::Delete((Get-IoPath $stagePath), $true)
    }
}
