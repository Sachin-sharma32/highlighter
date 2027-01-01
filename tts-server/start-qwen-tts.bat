@echo off
title Marginalia Qwen3-TTS (On-Demand Local Server)
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  echo Virtual environment not found. Run setup first!
  pause
  exit /b 1
)

echo.
echo ================================================================
echo  Marginalia Local Expressive Voice Server (Qwen3-TTS 1.7B)
echo  - Runs ONLY while this window is open (never runs at boot)
echo  - Auto-unloads GPU VRAM after 15 minutes of inactivity
echo  - Close this window or press Ctrl+C to stop completely
echo ================================================================
echo.

".venv\Scripts\python.exe" server.py
pause
