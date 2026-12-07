@echo off
cd /d "%~dp0"

if not exist "backend\main.py" (
  echo [X] Files not found. Right-click the zip, choose Extract All, then run this from the extracted folder.
  pause
  exit /b 1
)
python --version >nul 2>nul || (
  echo [X] Python not found. Install Python 3.10 to 3.12 from python.org and tick "Add python.exe to PATH".
  pause
  exit /b 1
)
node -v >nul 2>nul || (
  echo [X] Node.js not found. Install the LTS version from nodejs.org, then run this again.
  pause
  exit /b 1
)
where ffmpeg >nul 2>nul || (
  echo [!] FFmpeg not found. The app opens but exports fail. Install it with: winget install Gyan.FFmpeg
)

start "ClipForge backend" cmd /k call "%~dp0backend\start_backend.bat"
start "ClipForge frontend" cmd /k call "%~dp0frontend\start_frontend.bat"
echo.
echo Two windows opened. Wait until the frontend window says "Local: http://127.0.0.1:5173".
echo If your browser does not open by itself, go to http://127.0.0.1:5173
pause
