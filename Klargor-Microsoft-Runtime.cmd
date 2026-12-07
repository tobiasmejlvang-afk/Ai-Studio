@echo off
setlocal
set "BISSE_VC_SYSTEM=%SystemRoot%\System32"
if exist "%SystemRoot%\Sysnative\msvcp140.dll" set "BISSE_VC_SYSTEM=%SystemRoot%\Sysnative"
if not exist "%BISSE_VC_SYSTEM%\msvcp140.dll" goto missing
if not exist "%BISSE_VC_SYSTEM%\vcomp140.dll" goto missing
if not exist "%~dp0native-packages\numpy.libs\msvcp140-a4c2229bdc2a2a630acdc095b4d86008.dll" copy "%BISSE_VC_SYSTEM%\msvcp140.dll" "%~dp0native-packages\numpy.libs\msvcp140-a4c2229bdc2a2a630acdc095b4d86008.dll" >nul
if not exist "%~dp0native-packages\numpy.libs\msvcp140-a4c2229bdc2a2a630acdc095b4d86008.dll" goto missing
if not exist "%~dp0local-model\runtime\numpy.libs\msvcp140-263139962577ecda4cd9469ca360a746.dll" copy "%BISSE_VC_SYSTEM%\msvcp140.dll" "%~dp0local-model\runtime\numpy.libs\msvcp140-263139962577ecda4cd9469ca360a746.dll" >nul
if not exist "%~dp0local-model\runtime\numpy.libs\msvcp140-263139962577ecda4cd9469ca360a746.dll" goto missing
if not exist "%~dp0native-packages\rawpy\vcomp140.dll" copy "%BISSE_VC_SYSTEM%\vcomp140.dll" "%~dp0native-packages\rawpy\vcomp140.dll" >nul
if not exist "%~dp0native-packages\rawpy\vcomp140.dll" goto missing
exit /b 0
:missing
echo RAW, HEIF og lokal AI kraever Microsoft Visual C++ Redistributable x64.
echo Installer pakken fra https://aka.ms/vc14/vc_redist.x64.exe og aabn studiet igen.
exit /b 1
