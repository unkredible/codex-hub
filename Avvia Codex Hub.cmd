@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -Command ^
  "$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source;" ^
  "$runtime = @(Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending);" ^
  "function RuntimeExecutable($relative) {" ^
  "  $runtime | ForEach-Object { Join-Path $_.InstallLocation $relative } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1" ^
  "};" ^
  "if (!$node) { $node = RuntimeExecutable 'dependencies\node\bin\node.exe' };" ^
  "if (!$node) { Write-Host 'Install Node.js 22 or later, then reopen Codex Hub.'; exit 1 };" ^
  "if (!(Get-Command git.exe -ErrorAction SilentlyContinue)) { $env:CODEX_HUB_GIT = RuntimeExecutable 'dependencies\native\git\cmd\git.exe' };" ^
  "& $node 'server.mjs' --open; exit $LASTEXITCODE"
if errorlevel 1 pause
