@echo off
title Buchhaltung beenden
cd /d "%~dp0"
node local\service.js stop
if errorlevel 1 (
  pause
  exit /b 1
)
echo Die Buchhaltung ist beendet.
timeout /t 3 >nul
exit /b 0
