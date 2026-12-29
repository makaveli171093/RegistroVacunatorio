@echo off
cd /d "%~dp0"
if exist "data\server.pid" (
  for /f "usebackq delims=" %%p in ("data\server.pid") do (
    taskkill /PID %%p /F >nul 2>&1
  )
)
echo Iniciando Registro de Vacunas...
start "" cmd /c "timeout /t 1 /nobreak >nul && start http://127.0.0.1:3456"
node server.js
pause
