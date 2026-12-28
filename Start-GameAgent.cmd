@echo off
setlocal
cd /d "%~dp0"
set "PORT=8789"
set "AGENT_MODE="
if /i "%~1"=="--demo" (
  set "PORT=8790"
  set "AGENT_MODE=--demo"
)

rem Prefer a standard Node installation; Explorer may have an older PATH.
set "AGENT_NODE="
if exist "%ProgramFiles%\nodejs\node.exe" set "AGENT_NODE=%ProgramFiles%\nodejs\node.exe"
if not defined AGENT_NODE if exist "%ProgramW6432%\nodejs\node.exe" set "AGENT_NODE=%ProgramW6432%\nodejs\node.exe"
if not defined AGENT_NODE for /f "delims=" %%N in ('where.exe node.exe 2^>nul') do if not defined AGENT_NODE set "AGENT_NODE=%%N"
if not defined AGENT_NODE (
  echo Node.js 22.13 or later is required. Install it from https://nodejs.org/
  exit /b 1
)
"%AGENT_NODE%" -e "const [major,minor]=process.versions.node.split('.').map(Number); process.exit(Number(major === 22 ? minor < 13 : major < 22))" >nul 2>&1
if errorlevel 1 (
  echo Node.js 22.13 or later is required. Please update your Node.js installation.
  exit /b 1
)

curl.exe -fs --max-time 2 http://127.0.0.1:%PORT%/api/workspace | findstr /c:"workspace" >nul
if not errorlevel 1 (
  start "" "http://127.0.0.1:%PORT%/"
  exit /b 0
)
"%AGENT_NODE%" "%~dp0platform\server.mjs" %AGENT_MODE% --open
exit /b %ERRORLEVEL%
