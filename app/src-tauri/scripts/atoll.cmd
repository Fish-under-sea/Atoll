@echo off
rem atoll for cmd: runs atoll.ps1 (PowerShell 7 if it is there).
where pwsh >nul 2>nul
if %errorlevel%==0 (
  pwsh -NoProfile -File "%~dp0atoll.ps1" %*
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0atoll.ps1" %*
)
exit /b %errorlevel%
