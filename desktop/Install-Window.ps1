param(
    [Parameter(Mandatory)][string]$WebViewPackage,
    [string]$Destination = (Join-Path $env:LOCALAPPDATA 'Codex Hub\Desktop')
)

$ErrorActionPreference = 'Stop'
$architecture = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
$framework = if ($architecture -eq 'x86') { 'Framework' } else { 'Framework64' }
$compiler = Join-Path $env:SystemRoot "Microsoft.NET\$framework\v4.0.30319\csc.exe"
New-Item -ItemType Directory -Path $destination -Force | Out-Null

Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $WebViewPackage).Path)
try {
    foreach ($name in @('lib/net462/Microsoft.Web.WebView2.Core.dll',
                        'lib/net462/Microsoft.Web.WebView2.WinForms.dll',
                        "runtimes/win-$architecture/native/WebView2Loader.dll")) {
        $entry = $archive.GetEntry($name)
        if (!$entry) { throw "File mancante nel pacchetto WebView2 ($name)." }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $destination $entry.Name), $true)
    }
} finally {
    $archive.Dispose()
}

$program = Join-Path $destination 'CodexHubWindow.exe'
$core = Join-Path $destination 'Microsoft.Web.WebView2.Core.dll'
$forms = Join-Path $destination 'Microsoft.Web.WebView2.WinForms.dll'
$sourceIcons = Join-Path $PSScriptRoot 'icons'
$installedIcons = Join-Path $destination 'icons'
New-Item -ItemType Directory -Path $installedIcons -Force | Out-Null
Get-ChildItem -LiteralPath $sourceIcons -File -Filter '*.ico' | Copy-Item -Destination $installedIcons -Force
$icon = Join-Path $sourceIcons 'orange.ico'
& $compiler /nologo /target:winexe /codepage:65001 "/out:$program" "/win32icon:$icon" "/reference:$core" "/reference:$forms" `
    /reference:System.Windows.Forms.dll /reference:System.Drawing.dll (Join-Path $PSScriptRoot 'CodexHubWindow.cs')
if ($LASTEXITCODE) { throw 'Compilazione della finestra di Codex Hub non riuscita.' }
