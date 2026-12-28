"""The iPhone widget: the few numbers it shows, and a ready-to-use copy of its script for Scriptable.

  python widget.py    writes widget/Garmin.js (it contains your private key, so don't share that file)
"""
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCRIPTABLE = Path.home() / "Library/Mobile Documents/iCloud~dk~simonbs~Scriptable/Documents"


def usual(days, key):
    """Average of the 7 days before today."""
    seen = [d[key] for d in days[-8:-1] if d[key] is not None]
    return round(sum(seen) / len(seen)) if len(seen) >= 3 else None


def numbers(data, synced):
    d = data["days"][-1]
    r, s = d["readiness"], d["sleep"]
    return {"updated": data["watchSync"] or int((synced or 0) * 1000),
            "readiness": r and {"now": r["now"], "level": r["nowLevel"]},
            "sleep": s and {"secs": s["total"], "score": s["score"]},
            "hrv": d["hrv"], "hrvUsual": usual(data["days"], "hrv"),
            "rhr": d["rhr"], "rhrUsual": usual(data["days"], "rhr"),
            "battery": d["bbNow"], "cals": d["cals"], "steps": d["steps"], "stepGoal": d["stepGoal"]}


def write(port):
    name = subprocess.run(["scutil", "--get", "LocalHostName"], capture_output=True, text=True, check=True).stdout.strip()
    code = (HERE / "widget/garmin-widget.js").read_text()
    code = code.replace("__URL__", f"http://{name}.local:{port}/api/widget").replace("__KEY__", (HERE / "access-key.txt").read_text().strip())
    out = HERE / "widget/Garmin.js"
    out.touch(mode=0o600)
    out.write_text(code)
    if SCRIPTABLE.is_dir():
        (SCRIPTABLE / "Garmin.js").write_text(code)
        print("iPhone widget: the Garmin script is in Scriptable. See the README to add it to your screens.")
    else:
        print("iPhone widget (optional): install Scriptable on your iPhone, then run bash setup.sh again.")


if __name__ == "__main__":
    write(8799)
