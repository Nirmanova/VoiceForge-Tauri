@echo off
REM Launch VoiceForge — one click, everything starts automatically.
REM For debugging with visible console output, use StartVoiceForge-debug.bat instead.
cd /d "%~dp0"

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

REM Start hidden via VBS (Vite, build, Electron — Python backend starts automatically)
start "" wscript.exe "%~dp0StartVoiceForge.vbs"
exit
