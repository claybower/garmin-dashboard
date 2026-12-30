"""Garmin dashboard server. Port 8799 on this Mac, reachable from the home Wi-Fi.

  ./.venv/bin/python server.py          real Garmin data
  ./.venv/bin/python server.py --demo   made-up data, port 8800

Other devices need the private key in the link (created on first run, in access-key.txt).
"""
import hmac
import json
import secrets
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import friends
import store as st
import widget

DEMO = "--demo" in sys.argv
PORT = 8800 if DEMO else 8799
SYNC_EVERY = 20 * 60
WEB = st.HERE / "web"
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".png": "image/png"}

db = st.Store(st.HERE / ("demo.db" if DEMO else "garmin.db"))
wake = threading.Event()
state = {"phase": "idle", "text": "", "login": False, "error": None}


def access_key():
    f = st.HERE / "access-key.txt"
    if not f.exists():
        f.touch(mode=0o600)
        f.write_text(secrets.token_urlsafe(18))
    return f.read_text().strip()


KEY = access_key()


def sync_loop():
    from garminconnect.exceptions import GarminConnectAuthenticationError, GarminConnectTooManyRequestsError

    while True:
        wait = SYNC_EVERY
        state.update(phase="syncing", text="Connecting to Garmin", error=None)
        try:
            failed = st.sync(db, st.connect(), lambda text: state.update(text=text))
            db.meta("last_sync", time.time())
            db.meta("failed", failed)
            state.update(login=False)
            try:
                friends.push(db, st.payload(db))
            except Exception as e:    # the dashboard must not depend on the friends group
                print("friends update failed:", type(e).__name__, flush=True)
            if failed:
                print("sources that failed:", failed, flush=True)
        except (st.NeedsLogin, GarminConnectAuthenticationError) as e:
            state.update(login=True, error=str(e))
            wait = 30 if not st.TOKENS.exists() else 10 * 60
        except GarminConnectTooManyRequestsError:
            state.update(error="Garmin asked us to slow down. Trying again in an hour.")
            wait = 3600
        except Exception as e:
            print("sync failed:", repr(e), flush=True)
            state.update(error="Couldn't reach Garmin. Showing the last data saved.")
            wait = 5 * 60
        state.update(phase="idle", text="")
        wake.clear()
        wake.wait(wait)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass    # request lines would put the access key in the log

    def allowed(self):
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        if self.client_address[0] == "127.0.0.1" and host in ("localhost", "127.0.0.1"):
            return True
        given = self.headers.get("X-Key") or parse_qs(urlsplit(self.path).query).get("key", [""])[0]
        return hmac.compare_digest(given.encode(), KEY.encode())

    def reply(self, code, body, ctype="application/json"):
        body = body if isinstance(body, bytes) else body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urlsplit(self.path).path
        name = "index.html" if path == "/" else path.lstrip("/")
        # css, js and icons hold nothing private; the page and the data need the key
        if name in ("style.css", "app.js", "icon.png"):
            return self.reply(200, (WEB / name).read_bytes(), TYPES[(WEB / name).suffix])
        if not self.allowed():
            return self.reply(403, "This dashboard is private. Open it with the full link.", "text/plain")
        if name == "index.html":
            return self.reply(200, (WEB / name).read_bytes(), TYPES[".html"])
        if path == "/api/data":
            data = st.payload(db)
            data["status"] = {**state, "demo": DEMO, "lastSync": db.meta("last_sync"),
                              "failed": sorted(db.meta("failed") or {})}
            return self.reply(200, json.dumps(data))
        if path == "/api/widget":
            synced = db.meta("last_sync")
            return self.reply(200, json.dumps({"data": widget.numbers(st.payload(db), synced) if synced else None}))
        if path == "/api/friends":
            return self.reply(200, json.dumps(friends.view(db)))
        self.reply(404, "Not found", "text/plain")

    def do_POST(self):
        if not self.allowed() or not self.headers.get("X-Requested-With"):
            return self.reply(403, "{}")
        if urlsplit(self.path).path == "/api/sync":
            # at most one manual refresh a minute, and never past a slow-down from Garmin
            if state["phase"] == "idle" and not (state["error"] or "").startswith("Garmin asked") \
                    and time.time() - (db.meta("last_sync") or 0) > 60:
                wake.set()
            return self.reply(200, "{}")
        if urlsplit(self.path).path == "/api/friends":
            try:
                body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 4000)))
                return self.reply(200, json.dumps(friends.act(db, st.payload(db), body)))
            except friends.Problem as e:
                return self.reply(400, json.dumps({"error": str(e)}))
            except (ValueError, AttributeError):
                return self.reply(400, json.dumps({"error": "That didn't work. Try again."}))
        self.reply(404, "{}")


if __name__ == "__main__":
    try:
        server = ThreadingHTTPServer(("127.0.0.1" if DEMO else "0.0.0.0", PORT), Handler)
    except OSError:
        raise SystemExit(f"Port {PORT} is already in use. Is the dashboard already running? Try http://localhost:{PORT}")
    if DEMO:
        import demo
        demo.fill(db)
        friends.demo(db)
        db.meta("last_sync", time.time())
    else:
        threading.Thread(target=sync_loop, daemon=True).start()
    name = socket.gethostname().split(".")[0] + ".local"
    print(f"Mac:    http://localhost:{PORT}\niPhone: http://{name}:{PORT}/?key={KEY}" if sys.stdout.isatty()
          else f"running on port {PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
