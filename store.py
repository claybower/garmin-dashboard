"""Garmin data store: syncs raw Garmin JSON into SQLite and shapes it for the dashboard.

Raw responses are kept as they arrive, so a parsing fix never needs a re-download.
"""
import json
import sqlite3
import threading
import time
from datetime import date, datetime, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOKENS = Path.home() / ".garminconnect"
HISTORY_DAYS = 90
REFRESH_DAYS = 3      # a watch can sync late, so the newest days are always re-read
PAUSE = 0.4           # seconds between requests, to stay polite to Garmin


class NeedsLogin(Exception):
    pass


class Store:
    def __init__(self, path):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.lock = threading.Lock()
        with self.lock, self.db:
            self.db.execute(
                "CREATE TABLE IF NOT EXISTS raw (kind TEXT, key TEXT, day TEXT, json TEXT,"
                " fetched REAL, PRIMARY KEY (kind, key))"
            )
            self.db.execute("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)")
        Path(path).chmod(0o600)

    def put(self, kind, key, day, data):
        with self.lock, self.db:
            self.db.execute(
                "INSERT OR REPLACE INTO raw VALUES (?,?,?,?,?)",
                (kind, str(key), day, json.dumps(data), time.time()),
            )

    def has(self, kind, key):
        with self.lock:
            return self.db.execute(
                "SELECT 1 FROM raw WHERE kind=? AND key=?", (kind, str(key))
            ).fetchone() is not None

    def by_day(self, kind, since):
        with self.lock:
            rows = self.db.execute(
                "SELECT key, json FROM raw WHERE kind=? AND day>=? ORDER BY day, key", (kind, since)
            ).fetchall()
        return {k: json.loads(j) for k, j in rows}

    def replace_range(self, kind, since, items):
        """Swap a whole range in one go, so things deleted in Garmin disappear here too."""
        now = time.time()
        with self.lock, self.db:
            self.db.execute("DELETE FROM raw WHERE kind=? AND day>=?", (kind, since))
            self.db.executemany(
                "INSERT OR REPLACE INTO raw VALUES (?,?,?,?,?)",
                [(kind, str(k), d, json.dumps(v), now) for k, d, v in items],
            )

    def meta(self, k, v=None):
        with self.lock, self.db:
            if v is not None:
                self.db.execute("INSERT OR REPLACE INTO meta VALUES (?,?)", (k, json.dumps(v)))
                return v
            row = self.db.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
        return json.loads(row[0]) if row else None


# ---------------------------------------------------------------- sync

def connect():
    """Open a session from the saved tokens. Never handles the password."""
    from garminconnect import Garmin
    from garminconnect.exceptions import GarminConnectAuthenticationError

    if not TOKENS.exists():
        raise NeedsLogin("Not signed in to Garmin yet")
    try:
        g = Garmin()
        g.login(str(TOKENS))
        return g
    except GarminConnectAuthenticationError as e:
        raise NeedsLogin("Garmin sign-in expired") from e


def sync(store, g, progress=lambda text: None):
    """Pull what is missing. Returns the names of the sources that failed."""
    from garminconnect.exceptions import (
        GarminConnectAuthenticationError,
        GarminConnectNotFoundError,
        GarminConnectTooManyRequestsError,
    )

    today = date.today()
    start = today - timedelta(days=HISTORY_DAYS - 1)
    s, t = start.isoformat(), today.isoformat()
    failed = {}

    def grab(name, fn, *args):
        time.sleep(PAUSE)
        try:
            return True, fn(*args)
        except GarminConnectNotFoundError:
            return True, None                      # Garmin has nothing for it
        except (GarminConnectAuthenticationError, GarminConnectTooManyRequestsError):
            raise                                  # stop the whole sync
        except Exception as e:                     # one bad source must not sink the rest
            failed[name] = f"{type(e).__name__}: {e}"[:200]
            return False, None

    # Today first, so the first screen fills quickly.
    progress("Reading today")
    for kind, fn in (("hr", g.get_heart_rates), ("stress", g.get_all_day_stress)):
        ok, data = grab(kind, fn, t)
        if ok and data:
            store.put(kind, t, t, data)

    progress("Reading HRV, readiness, weight and workouts")
    ok, data = grab("hrv", g.get_hrv_data_range, s, t)
    if ok:
        rows = (data or {}).get("hrvSummaries") or []
        store.replace_range("hrv", s, [(r["calendarDate"], r["calendarDate"], r) for r in rows if r.get("calendarDate")])

    # Readiness and VO2 max ranges are asked for in 28 day pieces, Garmin's usual cap.
    readiness, vo2, r_ok, v_ok = {}, {}, True, True
    d = start
    while d <= today:
        e = min(d + timedelta(days=27), today)
        ok, data = grab("readiness", g.get_training_readiness_range, d.isoformat(), e.isoformat())
        r_ok &= ok
        for r in data or []:
            readiness.setdefault(r.get("calendarDate"), []).append(r)
        ok, data = grab("vo2", g.get_max_metrics_range, d.isoformat(), e.isoformat())
        v_ok &= ok
        for r in data or []:
            day = (r.get("generic") or {}).get("calendarDate")
            if day:
                vo2[day] = r
        d = e + timedelta(days=1)
    if r_ok:
        store.replace_range("readiness", s, [(k, k, v) for k, v in readiness.items() if k])
    if v_ok:
        store.replace_range("vo2", s, [(k, k, v) for k, v in vo2.items()])

    ok, data = grab("weight", g.get_weigh_ins, s, t)
    if ok:
        rows = (data or {}).get("dailyWeightSummaries") or []
        store.replace_range("weight", s, [(r["summaryDate"], r["summaryDate"], r) for r in rows if r.get("summaryDate")])

    ok, data = grab("activities", g.get_activities_by_date, s, t)
    if ok:
        store.replace_range("activity", s, [
            (a["activityId"], (a.get("startTimeLocal") or t)[:10], a) for a in data or []
        ])

    days = [today - timedelta(days=i) for i in range(HISTORY_DAYS)]
    for i, day in enumerate(days):
        k = day.isoformat()
        progress(f"Reading day {i + 1} of {HISTORY_DAYS}")
        for kind, fn in (("stats", g.get_user_summary), ("sleep", g.get_sleep_data)):
            if i >= REFRESH_DAYS and store.has(kind, k):
                continue
            ok, data = grab(kind, fn, k)
            if ok:
                store.put(kind, k, k, data or {})
    return failed


# ---------------------------------------------------------------- shape

def _pos(v):
    """Garmin uses negatives (-1, -2) for 'not measured'."""
    return v if isinstance(v, (int, float)) and v >= 0 else None


def _score(dto):
    return (((dto.get("sleepScores") or {}).get("overall")) or {}).get("value")


def _sleep(raw):
    dto = raw.get("dailySleepDTO") or {}
    if not dto.get("sleepTimeSeconds"):
        return None
    return {
        "total": dto["sleepTimeSeconds"],
        "deep": dto.get("deepSleepSeconds") or 0,
        "light": dto.get("lightSleepSeconds") or 0,
        "rem": dto.get("remSleepSeconds") or 0,
        "awake": dto.get("awakeSleepSeconds") or 0,
        "score": _score(dto),
        "start": dto.get("sleepStartTimestampGMT"),
        "end": dto.get("sleepEndTimestampGMT"),
        "resp": dto.get("averageRespirationValue"),
        "spo2": dto.get("averageSpO2Value"),
        "bb": raw.get("bodyBatteryChange"),
    }


def _gmt_ms(text):
    text = (text or "").split(".")[0]
    return int(datetime.fromisoformat(text + "+00:00").timestamp() * 1000) if text else None


def _readiness(entries):
    entries = [e for e in entries if e.get("score") is not None]
    if not entries:
        return None
    # The wake-up reading is the day's score; later ones drop as the day wears on.
    morning = [e for e in entries if e.get("inputContext") == "AFTER_WAKEUP_RESET"]
    e = min(morning, key=lambda x: x.get("timestamp") or "") if morning else max(entries, key=lambda x: x.get("timestamp") or "")
    now = max(entries, key=lambda x: x.get("timestamp") or "")
    return {"score": e["score"], "level": e.get("level"), "woke": bool(morning),
            "now": now["score"], "nowLevel": now.get("level")}


def _activity(a):
    exercises = []
    for x in a.get("summarizedExerciseSets") or []:
        exercises.append({
            "name": (x.get("subCategory") or x.get("category") or "Not identified").replace("UNKNOWN", "Not identified").replace("_", " ").capitalize(),
            "sets": x.get("sets"),
            "reps": x.get("reps"),
            "maxKg": (x.get("maxWeight") or 0) / 1000 or None,   # Garmin stores grams
            "volumeKg": (x.get("volume") or 0) / 1000 or None,
        })
    return {
        "id": a.get("activityId"),
        "name": a.get("activityName") or "Workout",
        "type": (a.get("activityType") or {}).get("typeKey") or "other",
        "start": a.get("startTimeLocal"),
        "secs": a.get("duration") or 0,
        "meters": a.get("distance") or 0,
        "cals": a.get("calories"),
        "avgHr": a.get("averageHR"),
        "maxHr": a.get("maxHR"),
        "load": a.get("activityTrainingLoad"),
        "sets": a.get("totalSets") or a.get("activeSets"),
        "reps": a.get("totalReps"),
        "volumeKg": sum(x["volumeKg"] or 0 for x in exercises) or None,
        "zones": [a.get(f"hrTimeInZone_{i}") or 0 for i in range(1, 6)],
        "exercises": exercises,
    }


def payload(store):
    today = date.today()
    start = (today - timedelta(days=HISTORY_DAYS - 1)).isoformat()
    raw = {k: store.by_day(k, start) for k in
           ("stats", "sleep", "hrv", "readiness", "vo2", "weight", "activity", "hr", "stress")}
    days = []
    for i in range(HISTORY_DAYS):
        k = (date.fromisoformat(start) + timedelta(days=i)).isoformat()
        st = raw["stats"].get(k) or {}
        hrv = raw["hrv"].get(k) or {}
        base = hrv.get("baseline") or {}
        w = (raw["weight"].get(k) or {}).get("latestWeight") or {}
        vo2 = (raw["vo2"].get(k) or {}).get("generic") or {}
        mod, vig = st.get("moderateIntensityMinutes"), st.get("vigorousIntensityMinutes")
        days.append({
            "date": k,
            "steps": st.get("totalSteps"),
            "stepGoal": st.get("dailyStepGoal"),
            "meters": st.get("totalDistanceMeters"),
            "cals": st.get("totalKilocalories"),
            "activeCals": st.get("activeKilocalories"),
            "floors": st.get("floorsAscended"),
            "rhr": st.get("restingHeartRate"),
            "stress": _pos(st.get("averageStressLevel")),
            # Garmin counts vigorous minutes double toward the weekly goal
            "intensity": None if mod is None and vig is None else (mod or 0) + 2 * (vig or 0),
            "intensityGoal": st.get("intensityMinutesGoal"),
            "bbHigh": st.get("bodyBatteryHighestValue"),
            "bbLow": st.get("bodyBatteryLowestValue"),
            "bbNow": st.get("bodyBatteryMostRecentValue"),
            "bbWake": st.get("bodyBatteryAtWakeTime"),
            "sleep": _sleep(raw["sleep"].get(k) or {}),
            "hrv": hrv.get("lastNightAvg"),
            "hrvWeek": hrv.get("weeklyAvg"),
            "hrvStatus": hrv.get("status"),
            "hrvLow": base.get("balancedLow"),
            "hrvHigh": base.get("balancedUpper"),
            "readiness": _readiness(raw["readiness"].get(k) or []),
            "vo2": vo2.get("vo2MaxPreciseValue") or vo2.get("vo2MaxValue"),
            "kg": w["weight"] / 1000 if w.get("weight") else None,
            "bodyFat": w.get("bodyFat"),
        })

    t = today.isoformat()
    levels = []
    for x in (raw["sleep"].get(t) or {}).get("sleepLevels") or []:
        a, b = _gmt_ms(x.get("startGMT")), _gmt_ms(x.get("endGMT"))
        if a and b and x.get("activityLevel") is not None:
            levels.append([a, b, int(x["activityLevel"])])
    hr = [[p[0], p[1]] for p in (raw["hr"].get(t) or {}).get("heartRateValues") or [] if p[1]]
    sj = raw["stress"].get(t) or {}
    bb = [[p[0], p[2]] for p in sj.get("bodyBatteryValuesArray") or [] if len(p) > 2 and p[2] is not None]
    acts = [_activity(a) for a in raw["activity"].values()]
    acts.sort(key=lambda a: a["start"] or "", reverse=True)
    # When the watch last reached Garmin. Fetching from Garmin more often can't make the numbers newer than this.
    synced = max((_gmt_ms(x.get("lastSyncTimestampGMT")) or 0 for x in raw["stats"].values()), default=0) or None
    return {"days": days, "levels": levels, "hrToday": hr, "bbToday": bb, "activities": acts, "watchSync": synced}
