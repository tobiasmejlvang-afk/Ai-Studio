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
if exist "%~dp0Klargor-Microsoft-Runtime.cmd" (
  call "%~dp0Klargor-Microsoft-Runtime.cmd"
  if errorlevel 1 echo Browserens redigering og motivmodel kan stadig bruges.
)
"%STUDIO_NODE%" "%~dp0server.cjs" --open %*
set "BISSE_RESULT=%ERRORLEVEL%"
if not "%BISSE_RESULT%"=="0" pause
exit /b %BISSE_RESULT%
