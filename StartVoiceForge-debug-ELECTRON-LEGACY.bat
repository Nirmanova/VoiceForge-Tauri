@echo off
title VoiceForge Launcher (Debug)
cd /d "%~dp0"

echo ============================================
echo   VoiceForge - Starting up...
echo ============================================
echo.

REM [1/6] Kill leftover electron
echo [1/6] Cleaning up old processes...
taskkill /F /IM electron.exe /T >nul 2>&1
timeout /t 1 /nobreak >nul

REM [2/6] Install Node dependencies if missing (first run)
echo [2/6] Checking Node dependencies...
IF NOT EXIST "%~dp0node_modules\" (
  echo First run: installing Node dependencies...
  call npm install
  if %errorlevel% neq 0 (
    echo ERROR: npm install failed. Ensure Node.js is installed.
    pause
    exit /b 1
  )
) ELSE (
  echo Node dependencies ready.
)

REM [3/6] Install Python backend dependencies if missing (first run)
echo [3/6] Checking Python dependencies...
IF NOT EXIST "backend\.pip_installed" (
  echo First run: installing Python dependencies...
  pip install -r backend\requirements.txt -q
  if %errorlevel% equ 0 echo.> backend\.pip_installed
  echo Python dependencies installed.
) ELSE (
  echo Python dependencies ready.
)

REM [4/6] Start Vite dev server in minimized window
echo [4/6] Starting Vite dev server...
start /min "VoiceForge-Vite" cmd /c "cd /d "%~dp0" && npm run dev:vite"

REM Wait for Vite to be ready (port 5000)
echo      Waiting for Vite to be ready...
:WAIT_VITE
timeout /t 2 /nobreak >nul
curl -s http://localhost:5000 >nul 2>&1
if %errorlevel% neq 0 goto WAIT_VITE

REM [5/6] Build Electron main process
echo [5/6] Building Electron...
call npm run build:electron
if %errorlevel% neq 0 (
  echo ERROR: Electron build failed. Check terminal for errors.
  pause
  exit /b 1
)

REM [6/6] Launch Electron (starts Python backend automatically)
echo [6/6] Launching VoiceForge...
echo.
npm run dev:electron

REM When Electron exits, clean up Vite
echo.
echo Shutting down background processes...
taskkill /F /FI "WINDOWTITLE eq VoiceForge-Vite" >nul 2>&1
echo Done.
exit
