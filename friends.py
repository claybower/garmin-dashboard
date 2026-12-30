"""Friends: shares the few numbers you pick with one private group, and reads theirs.

Nothing is sent until you join a group. Your Garmin sign-in and history never leave this Mac.
An invite looks like  https://some-group.vercel.app/GROUPCODE
"""
import threading
import time
from urllib.parse import urlsplit

CHOICES = ("recovery", "sleep", "activity", "heart")
SAY = {"bad-code": "That invite doesn't work. Ask for a new one.", "bad-name": "Use a name with 1 to 24 characters.",
       "full": "This group is full.", "owner-only": "Only the group's owner can do that."}
FRESH = 60      # seconds before asking the group again
lock = threading.Lock()


class Problem(Exception):
    pass


def stats(data, share):
    """Only what the person chose to share. No names, places or history."""
    d, out = data["days"][-1], {}
    if "recovery" in share and d["readiness"]:
        out.update(readiness=d["readiness"]["now"], level=d["readiness"]["nowLevel"])
    if "sleep" in share and d["sleep"]:
        out.update(sleepScore=d["sleep"]["score"], sleepSecs=d["sleep"]["total"])
    if "activity" in share:
        out["steps"] = d["steps"]
        out["workouts"] = [{"type": a["type"], "secs": round(a["secs"])} for a in data["activities"]
                           if (a["start"] or "")[:10] == d["date"]][:3]
    if "heart" in share:
        out.update(hrv=d["hrv"], rhr=d["rhr"])
    out = {k: v for k, v in out.items() if v is not None}
    # the time is the watch's own last sync, so friends never see old numbers called new
    return {**out, "date": d["date"], "at": data["watchSync"]} if out and data["watchSync"] else None


def call(url, body):
    import requests
    try:
        r = requests.post(url + "/api", json=body, timeout=12, allow_redirects=False)
        out = r.json()
    except (requests.RequestException, ValueError) as e:
        raise Problem("Couldn't reach your friends group. Try again in a minute.") from e
    if r.status_code == 200:
        return out
    if r.status_code == 401:
        raise PermissionError
    raise Problem(SAY.get(out.get("error"), "Your friends group had a problem. Try again in a minute."))


def parse(invite):
    u = urlsplit((invite or "").strip())
    local = u.scheme == "http" and u.hostname in ("localhost", "127.0.0.1")
    code = u.path.strip("/")
    if not (u.scheme == "https" or local) or not u.hostname or u.username or not code or "/" in code:
        raise Problem("Paste the whole invite. It starts with https://")
    return f"{u.scheme}://{u.netloc}", code


def picked(share):
    return [c for c in CHOICES if c in (share or [])]


def _save(store, group, seen):
    seen.pop("token", None)
    store.meta("friends", group)
    store.meta("friends_seen", {**seen, "at": time.time()})


def _gone(store):
    store.meta("friends", {})
    store.meta("friends_seen", {})


def _ask(store, group, body):
    try:
        _save(store, group, call(group["url"], {**body, "token": group["token"]}))
    except PermissionError:
        _gone(store)
        raise Problem("You're no longer in this group.") from None


def push(store, data):
    """After each sync. Does nothing unless you're in a group."""
    with lock:
        group = store.meta("friends")
        if group:
            _ask(store, group, {"do": "share", "stats": stats(data, group["share"])})


def view(store):
    with lock:
        group, error = store.meta("friends"), None
        if group and time.time() - (store.meta("friends_seen") or {}).get("at", 0) > FRESH:
            try:
                _ask(store, group, {"do": "view"})
            except Problem as e:
                error = str(e)
                group = store.meta("friends")
        if not group:
            return {"joined": False, "error": error}
        seen = store.meta("friends_seen") or {}
        code = seen.get("code")
        return {"joined": True, "error": error, "share": group["share"], "me": seen.get("me"), "owner": seen.get("owner"),
                "members": seen.get("members", []), "invite": f"{group['url']}/{code}" if code else None}


def act(store, data, b):
    """A button on the Friends screen."""
    with lock:
        group, do = store.meta("friends"), b.get("do")
        if do == "join":
            if group:
                raise Problem("You're already in a group. Leave it first.")
            url, code = parse(b.get("invite"))
            try:
                seen = call(url, {"do": "join", "code": code, "name": b.get("name")})
            except PermissionError:
                raise Problem(SAY["bad-code"]) from None
            group = {"url": url, "token": seen["token"], "share": picked(b.get("share"))}
            _save(store, group, seen)
            _ask(store, group, {"do": "share", "stats": stats(data, group["share"])})
        elif not group:
            raise Problem("Join a group first.")
        elif do == "choose":
            group["share"] = picked(b.get("share"))
            _ask(store, group, {"do": "share", "stats": stats(data, group["share"])})
        elif do == "leave":
            try:
                call(group["url"], {"do": "leave", "token": group["token"]})
            except PermissionError:
                pass
            _gone(store)
        elif do in ("remove", "newcode"):
            _ask(store, group, {"do": do, "id": b.get("id")})
        else:
            raise Problem("Unknown action")
    return view(store)


def demo(store):
    """Made-up friends for demo mode."""
    now = int(time.time() * 1000)
    day = time.strftime("%Y-%m-%d")
    old = time.strftime("%Y-%m-%d", time.localtime(time.time() - 86400))

    def m(i, name, ago, **s):
        return {"id": i, "name": name, "owner": i == "a", "stats": {**s, "date": s.get("date", day), "at": now - ago * 60000} if s else None}
    store.meta("friends", {"url": "http://localhost:1", "token": "demo", "share": list(CHOICES)})
    store.meta("friends_seen", {"at": time.time() + 9e8, "me": "a", "owner": True, "code": "made-up-code", "members": [
        m("a", "Alex", 4, readiness=72, level="MODERATE", sleepScore=81, sleepSecs=26400, hrv=64, rhr=52, steps=8210, workouts=[{"type": "strength_training", "secs": 3900}]),
        m("b", "Sam", 25, readiness=91, level="HIGH", sleepScore=90, sleepSecs=29100, hrv=78, rhr=47, steps=11240, workouts=[{"type": "running", "secs": 2460}]),
        m("c", "Jordan", 70, readiness=38, level="LOW", sleepScore=54, sleepSecs=18900, steps=3120, workouts=[]),
        m("d", "Riley", 1500, sleepScore=77, sleepSecs=25200, date=old),
        m("e", "Casey", 0)]})
