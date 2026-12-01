#!/bin/bash
# As Water Arrives exhibition (Mac): opens the projector window(s), the story screen and the kiosk in Chrome, one per display.
# PROJECTORS=2 opens a second projector window (project.html?out=2); choose "Two" on the Projection page as well.
# Set SITE to the website's address and the X positions to where each display starts (System Settings > Displays > Arrange).
# The first time, right-click this file and choose Open. If a window lands on the wrong display, drag it across and press F.

# LOCAL=1 runs the site from this computer (exhibition/ask_server.py), which also answers typed and spoken questions.
# Put the Anthropic API key in exhibition/anthropic_key.txt first. LOCAL=0 uses the public site (no "Ask the model").
LOCAL=1
SITE="https://raymondmcnally.github.io/As-Water-Arrives"
PROJECTORS=2
KIOSK_X=0
PROJECTOR_X=1920
PROJECTOR2_X=3200
SCREEN=1          # 1 opens the story screen (screen.html) on the large monitor
SCREEN_X=4480

CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PROFILE="$HOME/Library/Application Support/AsWaterArrives"   # calibrate the projector in this profile (kiosk staff panel > Calibrate)

if [ "$LOCAL" = "1" ]; then
  cd "$(dirname "$0")/.."
  pkill -f "exhibition/ask_server.py" 2>/dev/null
  python3 exhibition/ask_server.py > "$HOME/Library/Logs/as-water-arrives-server.log" 2>&1 &
  SITE="http://localhost:8000"
  sleep 2
fi

"$CHROME" --user-data-dir="$PROFILE" --no-first-run --no-default-browser-check --disable-pinch \
  --window-position=$PROJECTOR_X,0 --window-size=1280,800 --start-fullscreen --app="$SITE/project.html?out" >/dev/null 2>&1 &
sleep 4
if [ "$PROJECTORS" = "2" ]; then
  "$CHROME" --user-data-dir="$PROFILE" --window-position=$PROJECTOR2_X,0 --window-size=1280,800 --start-fullscreen \
    --app="$SITE/project.html?out=2" >/dev/null 2>&1 &
  sleep 2
fi
if [ "$SCREEN" = "1" ]; then
  "$CHROME" --user-data-dir="$PROFILE" --window-position=$SCREEN_X,0 --window-size=1920,1080 --start-fullscreen \
    --app="$SITE/screen.html" >/dev/null 2>&1 &
  sleep 2
fi
"$CHROME" --user-data-dir="$PROFILE" --window-position=$KIOSK_X,0 --window-size=1920,1080 --start-fullscreen \
  --app="$SITE/kiosk.html" >/dev/null 2>&1 &
