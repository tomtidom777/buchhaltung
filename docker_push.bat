@echo off
rem Baut das Docker-Image und schiebt es in die Registry auf dem Server.
rem Aufruf: docker_push.bat [registry-host:port]
setlocal
cd /d "%~dp0"
set "REGISTRY=%~1"
if "%REGISTRY%"=="" set "REGISTRY=100.68.13.43:5000"

docker info >nul 2>nul
if errorlevel 1 (
  echo [FEHLER] Docker laeuft nicht. Bitte Docker Desktop starten.
  goto :fail
)
for /f "delims=" %%V in ('node -p "require('./package.json').version"') do set "VER=%%V"
if "%VER%"=="" goto :fail

set "IMG=%REGISTRY%/krause-buchhaltung"
docker build -t "%IMG%:%VER%" -t "%IMG%:latest" .
if errorlevel 1 goto :fail
docker push "%IMG%:%VER%"
if errorlevel 1 goto :fail
docker push "%IMG%:latest"
if errorlevel 1 goto :fail

echo.
echo Fertig: %IMG%:%VER%
echo Auf dem Server: docker compose pull, danach docker compose up -d
pause
exit /b 0

:fail
echo.
echo [FEHLER] Abgebrochen. Ist Tailscale aktiv und die Registry in Docker Desktop als insecure-registry eingetragen?
pause
exit /b 1
