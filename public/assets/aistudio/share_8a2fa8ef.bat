@echo off
rem Builds the app, serves it from ONE port, and opens a public https link via Cloudflare Tunnel.
rem One-time: winget install Cloudflare.cloudflared   (then reopen this window)
cd /d %~dp0
set CLIPFORGE_PASSWORD=%1
if "%CLIPFORGE_PASSWORD%"=="" set /p CLIPFORGE_PASSWORD=Choose a password for your public link: 

pushd frontend
call npm install && call npm run build
popd

start "ClipForge server" cmd /k call "%~dp0backend\start_backend.bat" 0.0.0.0
echo Waiting for the server to start...
timeout /t 12 >nul
echo.
echo Same Wi-Fi:  http://YOUR-PC-IP:8000     Anywhere: the https://....trycloudflare.com link below
echo Log in with any username and the password you chose.
cloudflared tunnel --url http://localhost:8000
