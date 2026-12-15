@echo off
setlocal
title Buchhaltung
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [FEHLER] Node.js wurde nicht gefunden. Bitte von https://nodejs.org installieren.
  goto :fail
)

echo Installiere Pakete ...
call npm install --no-fund --no-audit
if errorlevel 1 goto :fail

if not exist ".env" (
  node -e "const fs=require('fs'),c=require('crypto');fs.writeFileSync('.env',fs.readFileSync('.env.example','utf8').replace('change-me',c.randomBytes(12).toString('base64url')))"
  if errorlevel 1 goto :fail
  echo.
  echo Neue Zugangsdaten wurden erzeugt. Sie stehen in der Datei .env in diesem Ordner.
  pause
)

echo Baue die Oberflaeche ...
call npm run build
if errorlevel 1 goto :fail

echo Starte die App ...
node local\service.js start
if errorlevel 1 goto :fail
if not "%~1"=="nobrowser" start "" "http://localhost:3100"
exit /b 0

:fail
echo.
echo Es ist ein Fehler aufgetreten. Siehe Ausgabe oben.
pause
exit /b 1
