@echo off
setlocal
cd /d "%~dp0"
title VRP Dashboard - Akses HP via Wi-Fi
echo.
echo Jalankan file ini di LAPTOP Windows. Buka link yang muncul di browser HP.
echo HP dan laptop harus terhubung ke Wi-Fi yang sama.
echo.
set "HP_BUILD_MODE="
if exist "vrp-claude\.next\BUILD_ID" set "HP_BUILD_MODE=--production"
call "%~dp0start_dashboard.cmd" --lan --no-reload %HP_BUILD_MODE% %*
set "HP_EXIT=%ERRORLEVEL%"
echo.
echo Sesi launcher selesai. Tekan tombol untuk menutup jendela.
pause >nul
exit /b %HP_EXIT%
