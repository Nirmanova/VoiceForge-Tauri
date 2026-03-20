@echo off
title VoiceForge Tauri Launcher (Debug)
cd /d "%~dp0"

echo ============================================
echo   VoiceForge (Tauri) - Starting up...
echo ============================================
echo.

REM [1/4] Kill leftover processes and free port 5000
echo [1/4] Cleaning up old processes...
taskkill /F /IM VoiceForge.exe /T >nul 2>&1
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":5000.*LISTENING"') do taskkill /PID %%a /F >nul 2>&1
timeout /t 1 /nobreak >nul

REM [2/4] Install Node dependencies if missing (first run)
echo [2/4] Checking Node dependencies...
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

REM [3/4] Install Python backend dependencies if missing (first run)
echo [3/4] Checking Python dependencies...
IF NOT EXIST "backend\.pip_installed" (
  echo First run: installing Python dependencies...
  pip install -r backend\requirements.txt -q
  if %errorlevel% equ 0 echo.> backend\.pip_installed
  echo Python dependencies installed.
) ELSE (
  echo Python dependencies ready.
)

REM [4/4] Launch Tauri dev (starts Vite + compiles Rust + launches app)
echo [4/4] Launching VoiceForge (Tauri)...
echo      First launch compiles Rust — this takes 2-3 minutes.
echo      Subsequent launches are fast.
echo.
npm run dev

echo.
echo VoiceForge exited.
pause
