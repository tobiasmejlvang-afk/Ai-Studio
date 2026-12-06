@echo off
setlocal
cd /d "%~dp0"
set "STUDIO_NODE=node"
where node >nul 2>nul
if errorlevel 1 (
  if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" (
    set "STUDIO_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
  ) else (
    echo Bisses Ai Studio kraever Node.js 20 eller nyere.
    pause
    exit /b 1
  )
)
"%STUDIO_NODE%" "%~dp0server.cjs" --open %*
if errorlevel 1 pause
