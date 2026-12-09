"""Makes a fake sets.csv with the same columns as export_sets.sql, for trying the notebook
without your real data (and for checking it runs). Run: python make_fake_data.py

The fake lifter gets weaker on each set (fatigue), weaker on lifts done later in the workout,
stronger with longer rest, and slowly stronger over time, plus noise. Like the real log, only
the newer half of the workouts has set times, and the oldest ones have no saved order either.
"""
import numpy as np
import pandas as pd

rng = np.random.default_rng(7)
WORKOUTS = {
    "Push A": ["Incline Smith Press", "Flat DB Press", "Machine Pec Dec", "Cable Fly (Low to High)", "Tricep Pushdown (Rope)"],
    "Pull": ["Lat Pulldown (Wide Grip)", "Seated Cable Row (Close Grip)", "Straight-Arm Pulldown", "Face Pulls", "Seated DB Curl"],
    "Legs": ["Leg Press (Heavy)", "Romanian Deadlift", "Leg Extension", "Leg Curl"],
    "Push B + Delts": ["Chest Press (Machine)", "Seated DB Shoulder Press", "Lateral Raise (Cable)", "Rear Delt Fly"],
}
START_WEIGHT = {lift: w for lift, w in zip(sum(WORKOUTS.values(), []), rng.integers(4, 30, 18) * 5)}

rows = []
day = pd.Timestamp("2026-09-07")
for i in range(40):
    workout = list(WORKOUTS)[i % 4]
    lifts = list(WORKOUTS[workout])
    if rng.random() < 0.3:  # sometimes the order gets shuffled (machine taken)
        rng.shuffle(lifts)
    timed, ordered = i >= 20, i >= 8
    clock = day + pd.Timedelta(hours=17)
    session_id = f"fake-{i:03d}"
    for pos, lift in enumerate(lifts, start=1):
        weight = START_WEIGHT[lift] + 5 * (i // 12)  # adds weight every few weeks
        for set_number in range(1, 4 + (pos == 1)):
            rest = rng.normal(100, 30) if set_number > 1 else rng.normal(150, 40)
            clock += pd.Timedelta(seconds=max(30, rest) + 40)
            reps = 13 - 1.6 * (set_number - 1) - 0.5 * (pos - 1) + 0.01 * (rest - 100) + 0.08 * (i % 12) + rng.normal(0, 1)
            rows.append({
                "session_id": session_id, "date": day.date(), "workout": workout,
                "started_at_ms": int((day + pd.Timedelta(hours=17)).timestamp() * 1000),
                "lift": lift, "order_position": pos if ordered else None, "set_number": set_number,
                "weight": weight, "reps": int(np.clip(round(reps), 3, 20)),
                "logged_at_ms": int(clock.timestamp() * 1000) if timed else None, "peak_hr": None,
            })
    day += pd.Timedelta(days=int(rng.choice([1, 2, 2, 3])))

pd.DataFrame(rows).to_csv("sets.csv", index=False)
print(f"wrote sets.csv: {len(rows)} sets, 40 workouts")
