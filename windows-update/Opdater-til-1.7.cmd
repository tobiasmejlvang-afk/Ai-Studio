@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "BISSE_NODE=node.exe"
where node.exe >nul 2>nul
if errorlevel 1 set "BISSE_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
"%BISSE_NODE%" --version >nul 2>nul
if errorlevel 1 (
  echo Bisses Ai Studio kraever Node.js 20 eller nyere.
  pause
  exit /b 1
)
set "BISSE_CA_MODE="
"%BISSE_NODE%" --use-system-ca --version >nul 2>nul
if not errorlevel 1 set "BISSE_CA_MODE=--use-system-ca"
"%BISSE_NODE%" %BISSE_CA_MODE% "%~dp0Opdater-Bisses-Ai-Studio.cjs"
set "BISSE_UPDATE_EXIT=%ERRORLEVEL%"
pause
exit /b %BISSE_UPDATE_EXIT%
