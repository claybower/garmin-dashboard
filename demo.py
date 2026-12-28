"""Made-up data in Garmin's own response shapes, for building and testing the screens.

Goes to demo.db only, and the dashboard labels it "Demo data".
"""
import math
import random
from datetime import date, datetime, timedelta, timezone

from store import HISTORY_DAYS


def fill(store):
    rnd = random.Random(7)
    today = date.today()
    for i in range(HISTORY_DAYS):
        d = today - timedelta(days=HISTORY_DAYS - 1 - i)
        k = d.isoformat()
        wave = math.sin(i / 9)
        gap = i in (30, 31)                       # two days with the watch off
        if gap:
            store.put("stats", k, k, {})
            store.put("sleep", k, k, {})
            continue
        steps = int(rnd.gauss(9200, 2600))
        store.put("stats", k, k, {
            "lastSyncTimestampGMT": (datetime.now(timezone.utc) - timedelta(days=HISTORY_DAYS - 1 - i, minutes=4)).strftime("%Y-%m-%dT%H:%M:%S.0"),
            "totalSteps": max(steps, 1500), "dailyStepGoal": 10000,
            "totalDistanceMeters": steps * 0.78, "totalKilocalories": 2500 + steps * 0.05,
            "activeKilocalories": 300 + steps * 0.05, "floorsAscended": rnd.randint(2, 18),
            "restingHeartRate": round(54 - 3 * wave + rnd.gauss(0, 1)),
            "averageStressLevel": round(31 - 6 * wave + rnd.gauss(0, 4)),
            "moderateIntensityMinutes": rnd.randint(0, 25), "vigorousIntensityMinutes": rnd.randint(0, 30),
            "intensityMinutesGoal": 150, "bodyBatteryHighestValue": round(80 + 10 * wave),
            "bodyBatteryLowestValue": rnd.randint(8, 30), "bodyBatteryMostRecentValue": 46,
            "bodyBatteryAtWakeTime": round(78 + 10 * wave),
        })
        total = int(rnd.gauss(7.2, 0.8) * 3600)
        deep, rem = int(total * rnd.uniform(.13, .22)), int(total * rnd.uniform(.17, .26))
        start = datetime(d.year, d.month, d.day, 6, 20, tzinfo=timezone.utc) + timedelta(minutes=rnd.randint(-40, 50))
        levels, at, awake = [], start, 0
        while (at - start).total_seconds() < total:
            lvl = rnd.choices([0, 1, 2, 3], [2, 5, 3, .7])[0]
            m = rnd.randint(4, 9) if lvl == 3 else rnd.randint(14, 45)
            awake += m * 60 if lvl == 3 else 0
            end = at + timedelta(minutes=m)
            levels.append({"startGMT": at.strftime("%Y-%m-%dT%H:%M:%S.0"),
                           "endGMT": end.strftime("%Y-%m-%dT%H:%M:%S.0"), "activityLevel": float(lvl)})
            at = end
        store.put("sleep", k, k, {"dailySleepDTO": {
            "sleepTimeSeconds": total, "deepSleepSeconds": deep, "remSleepSeconds": rem,
            "lightSleepSeconds": total - deep - rem, "awakeSleepSeconds": awake,
            "sleepStartTimestampGMT": int(start.timestamp() * 1000),
            "sleepEndTimestampGMT": int(at.timestamp() * 1000),
            "averageRespirationValue": 14.0, "averageSpO2Value": 96.0,
            "sleepScores": {"overall": {"value": min(98, max(38, round(total / 360 + 6 * wave)))}},
        }, "sleepLevels": levels, "bodyBatteryChange": rnd.randint(40, 70)})
        store.put("hrv", k, k, {"calendarDate": k, "lastNightAvg": round(62 + 9 * wave + rnd.gauss(0, 4)),
                                "weeklyAvg": round(62 + 8 * wave), "status": "BALANCED",
                                "baseline": {"balancedLow": 55, "balancedUpper": 74}})
        score = min(98, max(12, round(64 + 20 * wave + rnd.gauss(0, 7))))
        level = "PRIME" if score >= 95 else "HIGH" if score >= 75 else "MODERATE" if score >= 50 else "LOW" if score >= 25 else "POOR"
        store.put("readiness", k, k, [{"score": score, "level": level, "timestamp": k,
                                       "inputContext": "AFTER_WAKEUP_RESET"}])
        if i % 3 == 0:
            store.put("weight", k, k, {"latestWeight": {"weight": 81500 - i * 22 + rnd.gauss(0, 250), "bodyFat": None}})
        if i % 7 == 0:
            store.put("vo2", k, k, {"generic": {"calendarDate": k, "vo2MaxPreciseValue": 47 + i / 45}})
        if d.weekday() not in (2, 6):
            run = d.weekday() == 5
            zones = [rnd.randint(200, 1500) for _ in range(5)]
            lifts = [] if run else [
                {"category": c, "sets": 4, "reps": 36, "maxWeight": w * 1000, "volume": w * 1000 * 32}
                for c, w in (("BENCH_PRESS", 92), ("ROW", 80), ("SHOULDER_PRESS", 52), ("CURL", 18))]
            store.put("activity", i, k, {
                "activityId": i, "activityName": "Morning Run" if run else "Strength",
                "activityType": {"typeKey": "running" if run else "strength_training"},
                "startTimeLocal": f"{k} 17:10:00", "duration": sum(zones), "distance": 5200 if run else 0,
                "calories": rnd.randint(280, 560), "averageHR": rnd.randint(112, 150), "maxHR": rnd.randint(160, 186),
                "activityTrainingLoad": rnd.uniform(40, 160), "totalSets": 0 if run else 16,
                "summarizedExerciseSets": lifts, **{f"hrTimeInZone_{z + 1}": zones[z] for z in range(5)}})
    t = today.isoformat()
    midnight = datetime.combine(today, datetime.min.time()).astimezone()
    pts = [midnight + timedelta(minutes=10 * n) for n in range(100)]
    ms = [int(p.timestamp() * 1000) for p in pts]
    store.put("hr", t, t, {"heartRateValues": [
        [m, round(54 + (22 if n > 42 else 0) + rnd.gauss(0, 5) + (50 if 70 < n < 77 else 0))] for n, m in enumerate(ms)]})
    store.put("stress", t, t, {"bodyBatteryValuesArray": [
        [m, "MEASURED", round(30 + n * 1.3 if n < 42 else 84 - (n - 42) * .65), 2.0] for n, m in enumerate(ms)]})
