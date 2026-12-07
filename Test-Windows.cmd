@echo off
setlocal
cd /d "%~dp0"
set "STUDIO_NODE=node"
where node >nul 2>nul
if errorlevel 1 set "STUDIO_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
"%STUDIO_NODE%" tools/build-pwa.cjs --check
if errorlevel 1 goto fail
"%STUDIO_NODE%" --test tests/engine.test.cjs tests/studio-selection.test.cjs tests/studio-retouch.test.cjs tests/pwa-unit.test.cjs
if errorlevel 1 goto fail
"%STUDIO_NODE%" tests/pwa-integration.cjs .
if errorlevel 1 goto fail
echo Test gennemfoert.
pause
exit /b 0
:fail
echo Testen kunne ikke gennemfoeres. Se fejlen ovenfor.
pause
exit /b 1
