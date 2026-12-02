@echo off
rem As Water Arrives exhibition (Windows): opens the projector window(s), the story screen and the kiosk in Chrome, one per display.
rem PROJECTORS=2 opens a second projector window (project.html?out=2); choose "Two" on the Projection page as well.
rem Set SITE to the website's address and the X positions to where each display starts (Settings > Display).
rem LOCAL=1 runs the site from this computer (exhibition\ask_server.py, needs Python 3), which also answers typed and spoken questions.
rem Put the Anthropic API key in exhibition\anthropic_key.txt first. LOCAL=0 uses the public site (no "Ask the model").
set LOCAL=1
set SITE=https://raymondmcnally.github.io/As-Water-Arrives
set PROJECTORS=2
set KIOSK_X=0
set PROJECTOR_X=1920
set PROJECTOR2_X=3200
rem SCREEN=1 opens the story screen (screen.html) on the large monitor
set SCREEN=1
set SCREEN_X=4480
set CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe"
set PROFILE=%LOCALAPPDATA%\AsWaterArrives
if "%LOCAL%"=="1" (
  pushd "%~dp0.."
  start "As Water Arrives server" /min py -3 exhibition\ask_server.py
  popd
  set SITE=http://localhost:8000
  timeout /t 3 >nul
)
start "" %CHROME% --user-data-dir="%PROFILE%" --no-first-run --no-default-browser-check --disable-pinch --window-position=%PROJECTOR_X%,0 --window-size=1280,800 --start-fullscreen --app="%SITE%/project.html?out"
timeout /t 4 >nul
if "%PROJECTORS%"=="2" (
  start "" %CHROME% --user-data-dir="%PROFILE%" --window-position=%PROJECTOR2_X%,0 --window-size=1280,800 --start-fullscreen --app="%SITE%/project.html?out=2"
  timeout /t 2 >nul
)
if "%SCREEN%"=="1" (
  start "" %CHROME% --user-data-dir="%PROFILE%" --window-position=%SCREEN_X%,0 --window-size=1920,1080 --start-fullscreen --app="%SITE%/screen.html"
  timeout /t 2 >nul
)
start "" %CHROME% --user-data-dir="%PROFILE%" --window-position=%KIOSK_X%,0 --window-size=1920,1080 --start-fullscreen --app="%SITE%/kiosk.html"
