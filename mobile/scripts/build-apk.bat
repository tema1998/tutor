@echo off
rem Build a release APK of the Skillio app and drop it on the Desktop as Skillio.apk.
rem Usage: build-apk.bat [API_URL] [WEB_URL]
rem   Defaults target the emulator (10.0.2.2 = this PC). For a real phone pass your LAN IP:
rem   build-apk.bat http://192.168.1.50:8000 http://192.168.1.50:5173
setlocal
cd /d "%~dp0\.."
rem project .gradle cache kept outside the repo: Defender/indexer locks break the build otherwise
node scripts\release.mjs build "%~1" "%~2"
exit /b %errorlevel%
