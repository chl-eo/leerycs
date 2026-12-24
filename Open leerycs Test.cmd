@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if not exist "dist\index.html" (
  echo In PowerShell, run npm.cmd run build once in this folder.
  pause
  exit /b 1
)
node server/start.ts --trial --open
if errorlevel 1 pause
