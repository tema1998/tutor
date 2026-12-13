@echo off
rem Build a release APK of the Skillio app and drop it on the Desktop as Skillio.apk.
rem Usage: build-apk.bat [API_URL] [WEB_URL]
rem   Defaults target the emulator (10.0.2.2 = this PC). For a real phone pass your LAN IP:
rem   build-apk.bat http://192.168.1.50:8000 http://192.168.1.50:5173
setlocal
cd /d %~dp0\..

set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
set "ANDROID_SDK_ROOT=%ANDROID_HOME%"
set "JAVA_HOME=%LOCALAPPDATA%\Programs\Microsoft\jdk-17.0.10.7-hotspot"
set "PATH=%JAVA_HOME%\bin;%ANDROID_HOME%\platform-tools;%PATH%"

set "EXPO_PUBLIC_API_URL=%~1"
if "%EXPO_PUBLIC_API_URL%"=="" set "EXPO_PUBLIC_API_URL=http://10.0.2.2:8000"
set "EXPO_PUBLIC_WEB_URL=%~2"
if "%EXPO_PUBLIC_WEB_URL%"=="" set "EXPO_PUBLIC_WEB_URL=http://10.0.2.2:5173"

for /f "delims=" %%i in ('powershell -NoProfile -Command "[DateTime]::UtcNow.ToString('yyyy-MM-dd HH:mm') + ' UTC'"') do set "EXPO_PUBLIC_BUILD_TIME=%%i"

echo === Skillio APK build ===
echo API: %EXPO_PUBLIC_API_URL%
echo Web: %EXPO_PUBLIC_WEB_URL%

if not exist android (
  echo Generating android/ project first run only...
  call npx expo prebuild -p android || exit /b 1
)

cd android || exit /b 1
rem project .gradle cache kept outside the repo: Defender/indexer locks break the build otherwise
call gradlew.bat assembleRelease --project-cache-dir "%USERPROFILE%\.skillio-gradle" || exit /b 1

set "APK=app\build\outputs\apk\release\app-release.apk"
if not exist "%APK%" (
  echo APK not found at %APK%
  exit /b 1
)
copy /y "%APK%" "%USERPROFILE%\Desktop\Skillio.apk" >nul
echo.
echo Done: %USERPROFILE%\Desktop\Skillio.apk
