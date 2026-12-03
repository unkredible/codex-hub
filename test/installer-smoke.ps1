param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version
)

$ErrorActionPreference = 'Stop'
$installerPath = (Resolve-Path -LiteralPath $Installer).Path
$installRoot = Join-Path $env:LOCALAPPDATA 'Programs\Codex Hub'
if (Test-Path -LiteralPath $installRoot) { throw 'The smoke test needs a fresh Codex Hub installation.' }
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('codex-hub-installer-test-' + [guid]::NewGuid().ToString('N'))
$library = Join-Path $testRoot 'projects'
$project = Join-Path $library 'sample-project'
New-Item -ItemType Directory -Path $project | Out-Null
$marker = Join-Path $project 'example.txt'
Set-Content -LiteralPath $marker -Value 'Smoke-test project'

$env:CODEX_HUB_STATE = Join-Path $testRoot 'catalog.json'
$env:CODEX_HUB_CODEX = Join-Path $testRoot 'no-codex.exe'
$hub = Join-Path $installRoot 'CodexHub.exe'
$native = Join-Path $installRoot 'desktop\runtime\CodexHubWindow.exe'
$runtime = Join-Path $installRoot 'runtime\node.exe'
$uninstaller = Join-Path $installRoot 'unins000.exe'
$silent = @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART')
$installed = Start-Process -FilePath $installerPath -ArgumentList $silent -WindowStyle Hidden -Wait -PassThru
if ($installed.ExitCode) { throw "Installer exit code: $($installed.ExitCode)." }
$launcher = $null

try {
    $versionPath = Join-Path $installRoot 'version.json'
    if ((Get-Content -Raw -LiteralPath $versionPath | ConvertFrom-Json).version -ne $Version) {
        throw 'Unexpected installed version.'
    }
    $launcher = Start-Process -FilePath $hub -WindowStyle Hidden -PassThru
    $instanceFile = "${env:CODEX_HUB_STATE}.instance"
    $origin = 'http://127.0.0.1:43168'
    $limit = (Get-Date).AddSeconds(30)
    $initial = $null
    do {
        if (Test-Path -LiteralPath $instanceFile) {
            try {
                $token = Get-Content -LiteralPath $instanceFile -Raw
                $headers = @{ Authorization = "Bearer $token" }
                $initial = Invoke-RestMethod "$origin/api/catalog" -Headers $headers -TimeoutSec 2
            } catch { Start-Sleep -Milliseconds 250; continue }
        }
        if (!$initial) { Start-Sleep -Milliseconds 250 }
    } while (!$initial -and (Get-Date) -lt $limit)
    if (!$initial.needsSetup -or $initial.root -or $initial.codexAvailable) {
        throw 'The first-run setup did not start with an empty library and Codex unavailable.'
    }
    if (!$launcher.WaitForExit(6000) -or $launcher.ExitCode) { throw 'The launcher failed to finish startup.' }
    $page = Invoke-WebRequest "$origin/" -TimeoutSec 5
    if ($page.Content -notmatch 'id="setup-dialog"') { throw 'The first-run setup interface is missing.' }
    $folders = Invoke-RestMethod "$origin/api/browse-folders" -Method Post -Headers $headers -ContentType 'application/json' `
        -Body (@{ path = $testRoot } | ConvertTo-Json -Compress) -TimeoutSec 5
    if (!$folders.folders -or $library -notin $folders.folders.path) { throw 'The projects folder is missing from the folder browser.' }
    $catalog = Invoke-RestMethod "$origin/api/settings" -Method Post -Headers $headers -ContentType 'application/json' `
        -Body (@{ root = $library } | ConvertTo-Json -Compress) -TimeoutSec 5
    if ($catalog.needsSetup -or $catalog.root -ne $library -or $catalog.projects[0].name -ne 'sample-project') {
        throw 'Selecting the projects folder did not load the sample project.'
    }
    Write-Output "Verified first run, folder browsing and selection for $Version."

    if ([version]$Version -ge [version]'0.1.4') {
        $fonts = Invoke-WebRequest "$origin/fonts/fonts.css" -TimeoutSec 5
        if ($fonts.StatusCode -ne 200 -or $fonts.Content -match 'https?://') { throw 'Local font stylesheet failed.' }
        $font = Invoke-WebRequest "$origin/fonts/geist-400-700-latin.woff2" -TimeoutSec 5
        if ($font.StatusCode -ne 200 -or $font.Headers['Content-Type'] -notcontains 'font/woff2') {
            throw 'The installer did not serve the packaged font.'
        }
        Write-Output 'Verified bundled fonts in the installed app.'
    }
} finally {
    if ($launcher -and !$launcher.WaitForExit(6000)) {
        Stop-Process -InputObject $launcher
        [void]$launcher.WaitForExit(5000)
    }
    $appProcesses = Get-Process -Name 'CodexHubWindow','node' -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -in $native,$runtime }
    foreach ($process in $appProcesses) {
        if (!$process.HasExited) { Stop-Process -InputObject $process -ErrorAction SilentlyContinue }
        if (!$process.WaitForExit(5000)) { throw "The test process is still running: $($process.ProcessName)." }
    }
    $removed = Start-Process -FilePath $uninstaller -ArgumentList $silent -WindowStyle Hidden -Wait -PassThru
    if ($removed.ExitCode) { throw "Uninstaller exit code: $($removed.ExitCode)." }
    if (Test-Path -LiteralPath $hub) { throw 'Uninstall left the Hub executable in place.' }
    if (!(Test-Path -LiteralPath $marker)) { throw 'Uninstall did not preserve the sample project.' }
    Write-Output 'Verified uninstall and project preservation.'
}
