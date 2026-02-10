@echo off
chcp 65001 >nul 2>&1
cls
echo ========================================
echo Bookcheck AI System - Quick Start
echo ========================================
echo.

REM Set UTF-8 encoding environment variables
set NODE_ENV=production
set PYTHONIOENCODING=utf-8
set LANG=en_US.UTF-8

REM Check if .env exists
if not exist .env (
    echo [WARNING] .env file not found
    echo.
    echo Please follow these steps:
    echo 1. Copy .env.example to .env
    echo 2. Fill in your MaxKB API Key in .env
    echo 3. Get API Key from: your MaxKB console
    echo.
    pause
    exit /b 1
)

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
