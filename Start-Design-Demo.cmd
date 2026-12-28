@echo off
setlocal
cd /d "%~dp0"
set "PORT=8790"
where node.exe >nul 2>&1 && set "AGENT_NODE=node.exe"
if not defined AGENT_NODE for /f "delims=" %%N in ('powershell.exe -NoProfile -Command "$p=Get-AppxPackage -Name OpenAI.CodexPrimaryRuntime* ^| Sort-Object Version -Descending ^| Select-Object -First 1; if($p){Join-Path $p.InstallLocation 'dependencies/node/bin/node.exe'}"') do set "AGENT_NODE=%%N"
if not defined AGENT_NODE (
  echo Node.js 22.13 or later is required.
  pause
  exit /b 1
)
curl.exe -fs --max-time 2 http://127.0.0.1:8790/api/workspace | findstr /c:"demo" | findstr /c:"true}" >nul
if not errorlevel 1 (
  start "" "http://127.0.0.1:8790/#lobby"
  exit /b 0
)
"%AGENT_NODE%" "%~dp0platform\server.mjs" --demo --open
pause
