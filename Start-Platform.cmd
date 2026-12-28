@echo off
setlocal
cd /d "%~dp0"
set "PORT=8789"
set "RUNTIME=C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt\dependencies\node\bin\node.exe"
if not exist "%RUNTIME%" for /f "delims=" %%N in ('powershell.exe -NoProfile -Command "$p=Get-AppxPackage -Name OpenAI.CodexPrimaryRuntime* ^| Sort-Object Version -Descending ^| Select-Object -First 1; if($p){Join-Path $p.InstallLocation 'dependencies/node/bin/node.exe'}"') do set "RUNTIME=%%N"
where node.exe >nul 2>&1 && set "RUNTIME=node.exe"
curl.exe -fs --max-time 2 http://127.0.0.1:8789/api/workspace | findstr /c:"workspace" >nul
if not errorlevel 1 (
  start "" "http://127.0.0.1:8789/"
  exit /b 0
)
"%RUNTIME%" "%~dp0platform\server.mjs" --open
pause


