@echo off
title TvRemote
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [HATA] Node.js bulunamadi. https://nodejs.org adresinden kurun (v18+).
  pause
  exit /b 1
)
echo TvRemote baslatiliyor... Tarayicida http://localhost:7669 acilin
echo Kapatmak icin bu pencerede Ctrl+C yapin.
echo.
node server.js
pause
