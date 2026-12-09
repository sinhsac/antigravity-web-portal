@echo off
setlocal enabledelayedexpansion

echo === Cai dat MyAI PC Agent (Windows Systray + Background) ===
cd /d "%~dp0"

where python >nul 2>&1
if errorlevel 1 (
    echo [LOI] Khong tim thay Python 3. Vui long cai dat Python 3.10+ tu https://python.org
    pause
    exit /b 1
)

if not exist ".venv" (
    echo Dang tao moi truong ao .venv...
    python -m venv .venv
)

echo Dang cai dat thu vien (websockets, pystray, Pillow)...
".venv\Scripts\python.exe" -m pip install --upgrade pip -q
".venv\Scripts\pip.exe" install -r requirements.txt -q

set "VBS_PATH=%~dp0start-hidden.vbs"
set "PYW_PATH=%~dp0.venv\Scripts\pythonw.exe"
set "APP_PATH=%~dp0tray_app.py"

(
echo Set WshShell = CreateObject^("WScript.Shell"^)
echo WshShell.Run """%PYW_PATH%"" ""%APP_PATH%""", 0, False
) > "%VBS_PATH%"

set "STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
copy /Y "%VBS_PATH%" "%STARTUP_DIR%\MyAI-Agent.vbs" >nul

echo.
echo [OK] Da cai dat xong va tu dong khoi chay cung Windows!
echo Dang khoi chay MyAI Agent chay ngam trong System Tray...
wscript.exe "%VBS_PATH%"
echo Mo http://127.0.0.1:43120 hoac bam icon AGY o khay he thong de ghep noi!
pause
