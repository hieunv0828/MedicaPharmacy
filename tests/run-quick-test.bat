@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-full-test.ps1" -QuickOnly
exit /b %ERRORLEVEL%
