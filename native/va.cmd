@echo off
setlocal
set "ELECTRON_RUN_AS_NODE=1"
"%~dp0..\VA.exe" "%~dp0app.asar\bin\va.js" %*
exit /b %ERRORLEVEL%
