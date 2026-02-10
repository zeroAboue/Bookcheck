@echo off
chcp 65001 >nul 2>&1
cls
echo ========================================
echo Bookcheck AI System - Restart
echo ========================================
echo.

echo [INFO] Stopping existing server on port 3001...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :3001 ^| findstr LISTENING') do (
    echo [INFO] Killing process %%a
    taskkill /F /PID %%a >nul 2>&1
)

echo [INFO] Waiting for port to be released...
timeout /t 2 /nobreak >nul

echo [INFO] Starting server...
echo.
echo Server is running at http://localhost:3001
echo Press Ctrl+C to stop the server
echo.

REM Start the server and keep window open
node server.js

REM If server stops, pause to see error messages
echo.
echo [INFO] Server stopped.
pause
