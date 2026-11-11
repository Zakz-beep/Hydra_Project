@echo off
setlocal
cd /d "%~dp0desktop"
if not exist "node_modules\electron\dist\electron.exe" (
  echo Electron belum terpasang. Jalankan npm install di folder desktop.
  pause
  exit /b 1
)
start "" "node_modules\electron\dist\electron.exe" .
