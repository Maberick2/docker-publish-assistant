@echo off
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Instala Node.js 22 o superior para abrir el asistente.
  pause
  exit /b 1
)
node src\cli.js
set "assistant_exit=%errorlevel%"
echo.
pause
exit /b %assistant_exit%
