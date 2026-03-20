@echo off
REM Launch VoiceForge (Tauri) — one click, everything starts automatically.
REM For debugging with visible console output, use StartVoiceForge-Tauri-debug.bat instead.
cd /d "%~dp0"

REM Kill leftover VoiceForge processes and free port 5000
taskkill /F /IM VoiceForge.exe /T >nul 2>&1
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":5000.*LISTENING"') do taskkill /PID %%a /F >nul 2>&1
timeout /t 1 /nobreak >nul

REM First run: install Node dependencies if missing
IF NOT EXIST "%~dp0node_modules\" (
  echo First run: installing Node dependencies...
  call npm install
  if %errorlevel% neq 0 (
    echo ERROR: npm install failed. Ensure Node.js is installed.
    pause
    exit /b 1
  )
)

REM First run: install Python backend dependencies if missing
IF NOT EXIST "%~dp0backend\.pip_installed" (
  echo First run: installing Python dependencies...
  pip install -r backend\requirements.txt -q
  if %errorlevel% equ 0 echo.> backend\.pip_installed
)

REM Start hidden via VBS (Tauri handles Vite + Rust + Python backend)
start "" wscript.exe "%~dp0StartVoiceForge-Tauri.vbs"
exit
