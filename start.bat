@echo off
title Rift Asset Studio (Local Server)
cd /d "%~dp0backend"
echo ============================================
echo   RIFT ASSET STUDIO - http://127.0.0.1:8765
echo ============================================
echo Dang khoi dong server FastAPI local...
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:8765"
python -m uvicorn main:app --host 127.0.0.1 --port 8765
pause
