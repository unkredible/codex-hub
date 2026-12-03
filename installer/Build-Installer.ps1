param(
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
    [Parameter(Mandatory)][string]$InnoCompiler,
    [Parameter(Mandatory)][string]$NodeArchive,
    [Parameter(Mandatory)][string]$WebViewPackage,
    [Parameter(Mandatory)][string]$OutputDirectory,
    [string]$SignTool,
    [ValidatePattern('^[0-9a-fA-F]{40}$')][string]$SigningCertificateThumbprint
)

$ErrorActionPreference = 'Stop'
if ([System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() -ne 'X64') {
    throw 'Build this Windows x64 installer on an x64 Windows machine.'
}
if ([bool]$SignTool -ne [bool]$SigningCertificateThumbprint) {
    throw 'Provide both SignTool and SigningCertificateThumbprint to sign the installer.'
}
if ($SignTool) { $SignTool = (Resolve-Path -LiteralPath $SignTool).Path }

$nodeHash = '7F8CB5585B380E593928948C25F94DEDEA987F5F5A8D51FBBF3B2A1511CC8772'
$webViewHash = '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4'
$NodeArchive = (Resolve-Path -LiteralPath $NodeArchive).Path
$WebViewPackage = (Resolve-Path -LiteralPath $WebViewPackage).Path
$InnoCompiler = (Resolve-Path -LiteralPath $InnoCompiler).Path
if ((Get-FileHash -LiteralPath $NodeArchive).Hash -ne $nodeHash) {
    throw 'The Node.js archive does not match the pinned Windows x64 release.'
}
if ((Get-FileHash -LiteralPath $WebViewPackage).Hash -ne $webViewHash) {
    throw 'The WebView2 SDK does not match the pinned package.'
}

$repo = Split-Path -Parent $PSScriptRoot
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$OutputDirectory = (Resolve-Path -LiteralPath $OutputDirectory).Path
$tempRoot = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path
$stage = Join-Path $tempRoot ('codex-hub-payload-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null

function Copy-ZipEntry($archive, [string]$name, [string]$destination) {
    $entry = $archive.GetEntry($name)
    if (!$entry) { throw "Missing dependency file: $name" }
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $destination, $true)
}

function Sign-Executable([string]$Executable) {
    & $SignTool sign /sha1 $SigningCertificateThumbprint /fd SHA256 /tr 'http://timestamp.digicert.com' /td SHA256 $Executable
    if ($LASTEXITCODE) { throw "Authenticode signing failed: $Executable" }
    & $SignTool verify /pa $Executable
    if ($LASTEXITCODE) { throw "Authenticode verification failed: $Executable" }
}

try {
    Copy-Item -LiteralPath (Join-Path $repo 'server.mjs'),(Join-Path $repo 'codex.mjs'),(Join-Path $repo 'updates.mjs'),(Join-Path $repo 'public') -Destination $stage -Recurse
    Copy-Item -LiteralPath (Join-Path $repo 'LICENSE') -Destination $stage
    Set-Content -LiteralPath (Join-Path $stage 'version.json') -Encoding ascii -Value (@{ version = $Version } | ConvertTo-Json -Compress)
    $runtime = Join-Path $stage 'runtime'
    $desktopRuntime = Join-Path $stage 'desktop\runtime'
    New-Item -ItemType Directory -Path $runtime | Out-Null
    & (Join-Path $repo 'desktop\Install-Window.ps1') -WebViewPackage $WebViewPackage -Destination $desktopRuntime

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $node = [IO.Compression.ZipFile]::OpenRead($NodeArchive)
    try {
        Copy-ZipEntry $node 'node-v24.23.0-win-x64/node.exe' (Join-Path $runtime 'node.exe')
        Copy-ZipEntry $node 'node-v24.23.0-win-x64/LICENSE' (Join-Path $runtime 'LICENSE-node.txt')
    } finally { $node.Dispose() }
    $webview = [IO.Compression.ZipFile]::OpenRead($WebViewPackage)
    try {
        Copy-ZipEntry $webview 'LICENSE.txt' (Join-Path $desktopRuntime 'LICENSE-webview2.txt')
        Copy-ZipEntry $webview 'NOTICE.txt' (Join-Path $desktopRuntime 'NOTICE-webview2.txt')
    } finally { $webview.Dispose() }

    $launcher = Join-Path $stage 'CodexHub.exe'
    $icon = Join-Path $repo 'desktop\icons\orange.ico'
    & $compiler /nologo /target:winexe /codepage:65001 "/out:$launcher" "/win32icon:$icon" `
        /reference:System.Windows.Forms.dll (Join-Path $PSScriptRoot 'Launch-CodexHub.cs')
    if ($LASTEXITCODE) { throw 'Launcher compilation failed.' }
    if ($SignTool) {
        Sign-Executable $launcher
        Sign-Executable (Join-Path $desktopRuntime 'CodexHubWindow.exe')
    }

    & $InnoCompiler "/DAppVersion=$Version" "/DPayload=$stage" "/O$OutputDirectory" (Join-Path $PSScriptRoot 'CodexHub.iss')
    if ($LASTEXITCODE) { throw 'Installer compilation failed.' }
    $installer = Join-Path $OutputDirectory "CodexHub-Setup-$Version-windows-x64.exe"
    if ($SignTool) { Sign-Executable $installer }
    $hash = (Get-FileHash -LiteralPath $installer).Hash.ToLowerInvariant()
    Set-Content -LiteralPath "$installer.sha256" -Encoding ascii -Value "$hash  $([IO.Path]::GetFileName($installer))"
    Get-Item -LiteralPath $installer, "$installer.sha256"
} finally {
    $resolved = (Resolve-Path -LiteralPath $stage).Path
    if ((Split-Path -Parent $resolved) -eq $tempRoot -and (Split-Path -Leaf $resolved) -match '^codex-hub-payload-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
