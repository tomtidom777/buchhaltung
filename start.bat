@echo off
setlocal
title Buchhaltung
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [FEHLER] Node.js wurde nicht gefunden. Bitte von https://nodejs.org installieren.
  goto :fail
)

:check
node server\check-running.js 3100
if errorlevel 1 (
  echo.
  echo Die Buchhaltung laeuft schon in einem anderen Fenster.
  echo Bitte schliesse das alte schwarze Fenster "Buchhaltung".
  echo Druecke danach hier eine Taste, dann startet die neue Version.
  pause >nul
  goto :check
)

echo Installiere Pakete ...
call npm install --no-fund --no-audit
if errorlevel 1 goto :fail

if not exist ".env" (
  node -e "const fs=require('fs'),c=require('crypto');fs.writeFileSync('.env',fs.readFileSync('.env.example','utf8').replace('change-me',c.randomBytes(12).toString('base64url')))"
  if errorlevel 1 goto :fail
  echo.
  echo Neue Zugangsdaten wurden erzeugt. Sie stehen in der Datei .env in diesem Ordner.
)

echo Baue die Oberflaeche ...
call npm run build
if errorlevel 1 goto :fail

echo.
echo ============================================================
echo  Buchhaltung: http://localhost:3100
echo  Benutzername und Passwort stehen in der Datei .env
echo  Fenster offen lassen, mit Strg+C beenden
echo ============================================================
echo.
if not "%~1"=="nobrowser" start "" "http://localhost:3100"
node --watch-path=server --watch-preserve-output server/index.js
if errorlevel 1 goto :fail
goto :eof

:fail
echo.
echo Es ist ein Fehler aufgetreten. Siehe Ausgabe oben.
pause
exit /b 1
