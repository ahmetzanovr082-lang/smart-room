@echo off
chcp 65001 > nul
cd /d "%~dp0"
title EnergoCampus - Web + SQLite + Telegram Bot + Gemini API

set "PY_CMD="
py -3 --version >nul 2>nul
if %errorlevel% equ 0 set "PY_CMD=py -3"

if "%PY_CMD%"=="" (
    python --version >nul 2>nul
    if %errorlevel% equ 0 set "PY_CMD=python"
)

if "%PY_CMD%"=="" (
    for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*") do (
        if exist "%%~fD\python.exe" set "PY_CMD="%%~fD\python.exe""
    )
)

if "%PY_CMD%"=="" (
    echo [ERROR] Python 3.10+ not found! Install Python from https://www.python.org/downloads/
    pause
    exit /b 1
)

%PY_CMD% -c "import aiogram, aiohttp, dotenv, sklearn; from google import genai" >nul 2>nul
if %errorlevel% neq 0 (
    echo [Setup] Installing libraries from requirements.txt ...
    %PY_CMD% -m pip install -r requirements.txt
)

%PY_CMD% run_system.py
pause
