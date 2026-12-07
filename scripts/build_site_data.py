"""Build the website's CSV files from the labelled dataset in data/.

The website is built from data/labelled_dataset.json (written by
Analysis/labelled/labelling.ipynb), plus the interval tag from
Analysis/labeling_interval/RunTags.csv (written by RunTags.ipynb). Run from the repo root:

    python scripts/build_site_data.py

Writes to site/data/:

    workouts.csv     one row per run: summary metrics + run focus (k-means label) + interval (1 = interval session)
    users.csv        one row per athlete: aggregate stats + running pattern (k-means label)
    timeseries.csv   full time series of the sampled runs that carry one in the dataset
                     (long format: one row per run per sample)
"""

import json
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "labelled_dataset.json"
TAGS = ROOT / "Analysis" / "labeling_interval" / "RunTags.csv"
OUT = ROOT / "site" / "data"

# dataset field -> site column (order = column order of workouts.csv)
RUN_COLUMNS = {
    "duration_min": "duration_min",
    "hr_mean": "hr_mean",
    "hr_std": "hr_std",
    "hr_min": "hr_min",
    "hr_max": "hr_max",
    "speed_kmh": "speed_mean",
    "altitude_gain_m": "altitude_gain",
    "distance_km": "distance_km",
    "run_focus": "run_focus",
}


# Heart-rate values outside this range are sensor glitches (the cleaned data has e.g. -2604 or 255 bpm).
# They are left empty on the site, so one glitch cannot set a runner's reference max HR or HR zones.
HR_PLAUSIBLE = (30, 220)


def blank_implausible_hr(w: pd.DataFrame) -> pd.DataFrame:
    lo, hi = HR_PLAUSIBLE
    bad_min, bad_max = ~w["hr_min"].between(lo, hi), ~w["hr_max"].between(lo, hi)
    bad_mean = ~w["hr_mean"].between(lo, hi)
    w.loc[bad_min, "hr_min"] = None
    w.loc[bad_max, "hr_max"] = None
    w.loc[bad_mean, "hr_mean"] = None
    w.loc[bad_min | bad_max | bad_mean, "hr_std"] = None   # a glitch also inflates the spread
    print(f"  implausible HR blanked: hr_min {bad_min.sum():,}, hr_max {bad_max.sum():,}, "
          f"hr_mean {bad_mean.sum():,} of {len(w):,} runs")
    return w


def build_workouts(athletes: dict) -> pd.DataFrame:
    rows = []
    for user_id, athlete in athletes.items():
        for workout_id, run in athlete["runs"].items():
            row = {"workout_id": int(workout_id), "user_id": int(user_id), "start_date": run["date"][:10]}
            row.update({col: run.get(field) for field, col in RUN_COLUMNS.items()})
            rows.append(row)
    w = pd.DataFrame(rows).sort_values(["user_id", "start_date", "workout_id"])
    w = blank_implausible_hr(w).round(2)
    return add_interval_tag(w)


def add_interval_tag(w: pd.DataFrame) -> pd.DataFrame:
    # Interval tag (hidden Markov model + GMM on the speed series, RunTags.ipynb): 1 = interval session, 0 = not.
    # Runs without a tag (none at the moment) get 0, so the site never shows a tag it cannot back up.
    tags = pd.read_csv(TAGS, usecols=["workout_id", "is_interval"])
    flag = tags.set_index("workout_id")["is_interval"].astype(str).str.lower().eq("true")
    w["interval"] = w["workout_id"].map(flag).fillna(False).astype(int)
    missing = (~w["workout_id"].isin(flag.index)).sum()
    print(f"  interval tag: {w['interval'].sum():,} interval runs of {len(w):,} ({missing:,} runs without a tag)")
    return w


def build_users(w: pd.DataFrame, athletes: dict) -> pd.DataFrame:
    u = w.groupby("user_id").agg(
        workouts=("workout_id", "size"),
        total_km=("distance_km", "sum"),
        total_hours=("duration_min", lambda m: m.sum() / 60),
        hr_mean=("hr_mean", "mean"),
        hr_max=("hr_max", "max"),
        speed_mean=("speed_mean", "mean"),
        first_date=("start_date", "min"),
        last_date=("start_date", "max"),
    )
    u["running_pattern"] = [athletes[str(uid)]["running_pattern"] for uid in u.index]
    return u.reset_index().sort_values("workouts", ascending=False).round(2)


def build_timeseries(athletes: dict) -> pd.DataFrame:
    parts = []
    for athlete in athletes.values():
        for workout_id, run in athlete["runs"].items():
            s = run.get("series")
            if s:
                parts.append(pd.DataFrame({
                    "workout_id": int(workout_id),
                    "t_min": s["t_min"],
                    "heart_rate": s["heart_rate"],
                    "speed": s["speed_kmh"],
                    "altitude": s["altitude"],
                }))
    ts = pd.concat(parts, ignore_index=True)
    ok = ts["heart_rate"].between(*HR_PLAUSIBLE)
    print(f"  implausible HR samples dropped from the time series: {(~ok).sum():,} of {len(ts):,}")
    return ts[ok].round(2)


def main() -> None:
    if not SRC.exists():
        raise SystemExit(f"{SRC} not found. Run Analysis/labelled/labelling.ipynb first.")
    if not TAGS.exists():
        raise SystemExit(f"{TAGS} not found. Run Analysis/labeling_interval/RunTags.ipynb first.")

    print(f"Reading {SRC.relative_to(ROOT)} ...")
    athletes = json.loads(SRC.read_text())["athletes"]
    OUT.mkdir(parents=True, exist_ok=True)

    workouts = build_workouts(athletes)
    outputs = {
        "workouts.csv": workouts,
        "users.csv": build_users(workouts, athletes),
        "timeseries.csv": build_timeseries(athletes),
    }
    for name, table in outputs.items():
        # The site's CSV parser does not handle quoted fields, so no value may contain a comma.
        assert not table.astype(str).apply(lambda c: c.str.contains(",")).any().any(), f"comma in {name}"
        path = OUT / name
        table.to_csv(path, index=False)
        print(f"  {name:<15} {len(table):>8,} rows  {path.stat().st_size / 1e6:6.1f} MB")


if __name__ == "__main__":
    main()
