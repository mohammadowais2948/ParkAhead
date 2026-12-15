@echo off
rem Serves the site on http://localhost:8765 so the OpenStreetMap street map loads. Close this window to stop.
cd /d "%~dp0site"
start "" cmd /c "timeout /t 1 >nul & start http://localhost:8765/"
python -m http.server 8765 --bind 127.0.0.1
if errorlevel 1 (
  echo.
  echo Python was not found. Install Python 3 from python.org, or upload the site folder to GitHub Pages.
  pause
)
