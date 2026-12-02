@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -Command ^
  "$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source;" ^
  "$runtime = @(Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending);" ^
  "function RuntimeExecutable($relative) {" ^
  "  $runtime | ForEach-Object { Join-Path $_.InstallLocation $relative } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1" ^
  "};" ^
  "if (!$node) { $node = RuntimeExecutable 'dependencies\node\bin\node.exe' };" ^
  "if (!$node) { Write-Host 'Installa Node.js 22 o successivo e riapri Codex Hub.'; exit 1 };" ^
  "if (!(Get-Command codex.exe -ErrorAction SilentlyContinue)) {" ^
  "  $desktop = Get-AppxPackage -Name 'OpenAI.Codex' | Sort-Object Version -Descending | Select-Object -First 1;" ^
  "  if ($desktop) { $env:CODEX_HUB_CODEX = Join-Path $desktop.InstallLocation 'app\resources\codex.exe' }" ^
  "};" ^
  "if (!(Get-Command git.exe -ErrorAction SilentlyContinue)) { $env:CODEX_HUB_GIT = RuntimeExecutable 'dependencies\native\git\cmd\git.exe' };" ^
  "& $node 'server.mjs' --open; exit $LASTEXITCODE"
if errorlevel 1 pause
