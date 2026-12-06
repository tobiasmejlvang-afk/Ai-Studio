@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if defined GLASSLINE_PYTHON (
  "%GLASSLINE_PYTHON%" -B "%~dp0local-model\install.py"
) else if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" (
  "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" -B "%~dp0local-model\install.py"
) else (
  python -B "%~dp0local-model\install.py"
)
if errorlevel 1 (
  echo.
  echo Installation fejlede. Kontroller internetforbindelsen og Python 3.12.
  pause
  exit /b 1
)
echo.
echo Genstart studiet, hvis den allerede er aaben.
pause
