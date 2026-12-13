@echo off
rem Launch the Skillio app in the Android emulator.
rem Boots the AVD, installs Desktop\Skillio.apk (building it first if missing), starts the app.
setlocal

set "SDK=%LOCALAPPDATA%\Android\Sdk"
set "ADB=%SDK%\platform-tools\adb.exe"
set "AVD=projects_api35"
set "APK=%USERPROFILE%\Desktop\Skillio.apk"

if not exist "%APK%" (
  echo No Skillio.apk on Desktop - building it first...
  call "%~dp0build-apk.bat" || exit /b 1
)

rem Start the backend if nothing listens on :8000 (emulator reaches it via 10.0.2.2).
netstat -ano | findstr "LISTENING" | findstr ":8000 " >nul
if errorlevel 1 (
  echo Starting backend on :8000...
  start "Skillio backend" cmd /c "cd /d C:\Projects\tutor\backend && .venv\Scripts\uvicorn app.main:app --host 0.0.0.0"
)

echo Booting emulator %AVD%...
start "" "%SDK%\emulator\emulator.exe" -avd %AVD% -netdelay none -netspeed full

"%ADB%" wait-for-device
"%ADB%" shell "while [ -z $(getprop sys.boot_completed) ]; do sleep 1; done"

echo Installing Skillio.apk...
"%ADB%" install -r "%APK%" || exit /b 1
"%ADB%" shell monkey -p by.skillio.app -c android.intent.category.LAUNCHER 1 >nul
echo Skillio is running in the emulator.
