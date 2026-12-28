#!/bin/bash
# Installs what's needed, signs you in to Garmin once, and keeps the dashboard running in the background.
#   ./setup.sh         set up, or update after changing or moving this folder
#   ./setup.sh demo    try it with made-up data, no Garmin account needed
#   ./setup.sh login   sign in to Garmin again
#   ./setup.sh off     turn it off
cd "$(dirname "$0")" || exit 1
[ "$(uname)" = Darwin ] || { echo "This setup is for Mac. See 'Windows or Linux' in the README."; exit 1; }
LABEL=local.garmin-dashboard
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
PORT=8799
if [ "$1" = off ]; then launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null; rm -f "$PLIST"; echo "Dashboard turned off. Your data is still in this folder."; exit; fi

if ! ./.venv/bin/python -c "import garminconnect" 2>/dev/null; then
  PY=
  for p in python3 python3.15 python3.14 python3.13 python3.12 /opt/homebrew/bin/python3 /usr/local/bin/python3; do
    "$p" -c 'import sys; sys.exit(sys.version_info < (3, 12))' 2>/dev/null && { PY=$p; break; }
  done
  [ "$PY" ] || { echo "You need Python 3.12 or newer. Install it from https://www.python.org/downloads/ then run this again."; exit 1; }
  echo "Installing (about a minute)..."
  "$PY" -m venv --clear .venv && ./.venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt || { echo "Install failed."; exit 1; }
fi

if [ "$1" = demo ]; then echo "Opening made-up data. Press Control+C to stop."; (sleep 3; open http://localhost:8800) & exec ./.venv/bin/python server.py --demo; fi

# macOS doesn't let background programs read these folders
case "$PWD/" in "$HOME/Desktop/"*|"$HOME/Documents/"*|"$HOME/Downloads/"*)
  echo "Please move this folder out of Desktop, Documents or Downloads first (your home folder works), then run this again."; exit 1;; esac

if [ ! -e "$HOME/.garminconnect" ] || [ "$1" = login ]; then ./.venv/bin/python login.py || exit 1; fi
# Only stop the running copy once sign-in worked, so a wrong password never turns the dashboard off.
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
sleep 1
curl -s -o /dev/null "http://localhost:$PORT/" && { echo "Something else is already using port $PORT."; exit 1; }

mkdir -p "$HOME/Library/LaunchAgents"
./.venv/bin/python - "$PLIST" "$LABEL" <<'PY'
import os, plistlib, sys
here = os.getcwd()
log = os.path.expanduser("~/Library/Logs/garmin-dashboard.log")
with open(sys.argv[1], "wb") as f:
    plistlib.dump({"Label": sys.argv[2], "ProgramArguments": [here + "/.venv/bin/python", "-u", here + "/server.py"],
                   "WorkingDirectory": here, "RunAtLoad": True, "KeepAlive": True, "ThrottleInterval": 30,
                   "StandardOutPath": log, "StandardErrorPath": log}, f)
PY
launchctl bootstrap "gui/$(id -u)" "$PLIST" || exit 1
for _ in $(seq 20); do curl -s -o /dev/null "http://localhost:$PORT/" && break; sleep .5; done
curl -s -o /dev/null "http://localhost:$PORT/" || { echo "The dashboard didn't start. See ~/Library/Logs/garmin-dashboard.log"; exit 1; }

LINK="http://$(scutil --get LocalHostName).local:$PORT/?key=$(cat access-key.txt)"
printf %s "$LINK" | pbcopy
echo
echo "Running. On this Mac:  http://localhost:$PORT"
echo "On your iPhone (same Wi-Fi), open this in Safari, then Share > Add to Home Screen:"
echo "  $LINK"
echo "It's copied, so you can just paste it on your iPhone. Keep the link private: it opens your health data."
echo
./.venv/bin/python widget.py
open "http://localhost:$PORT"
