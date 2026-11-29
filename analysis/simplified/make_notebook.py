"""Generate the simplified, commented analysis notebook for the website.

    .venv/bin/python analysis/simplified/make_notebook.py site/notebooks/run-analysis-simplified.ipynb
    .venv/bin/python -m jupyter nbconvert --to notebook --execute --inplace site/notebooks/run-analysis-simplified.ipynb
    .venv/bin/python -m jupyter nbconvert --to html site/notebooks/run-analysis-simplified.ipynb

This notebook is a teaching version of analysis/run_types (-> ontology :RunFocus)
and analysis/athlete_profiles (-> ontology :RunningPattern). The code is the same
pipeline but trimmed of validation extras, with step-by-step explanations.
"""
import sys
import nbformat as nbf

OUT = sys.argv[1]
cells = []
md = lambda s: cells.append(nbf.v4.new_markdown_cell(s.strip()))
code = lambda s: cells.append(nbf.v4.new_code_cell(s.strip()))

md(r"""
# How the run labels are made — a guided tour

The site's dashboard shows two labels that do **not** come straight from the data:
they are produced by machine learning. In the ontology (`site/ontology.ttl`) they are:

| Ontology class | What it labels | Made by | Full notebook |
|---|---|---|---|
| `:RunFocus` (5 values, e.g. *Tempo / hard*) | **one run**: what kind of session it was | k-means (k = 5) on features of the run's speed/HR time series | `analysis/run_types/run_types.ipynb` |
| `:RunningPattern` (3 values) | **one athlete**: how they run overall | k-means (k = 3) on per-athlete features, plus a Gaussian mixture for confidence | `analysis/athlete_profiles/athlete_profiles.ipynb` |

This notebook walks through **both pipelines in a simplified form**: same method, same
parameters, but fewer validation plots and more explanation. If you want every check,
read the two full notebooks linked above.

**What you need:** the dataset at `data/endomondo-hr-prediction-v2/dataset.parquet`
(`python scripts/download_data.py`). Each workout has 500 resampled time steps of
heart rate, speed and altitude.
""")

md(r"""
## Setup
""")
code(r"""
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from matplotlib.colors import LinearSegmentedColormap
from scipy.optimize import linear_sum_assignment
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA
from sklearn.mixture import GaussianMixture
from sklearn.metrics import adjusted_rand_score, silhouette_score
from sklearn.preprocessing import StandardScaler

# Find the repo root (the folder that holds the dataset), wherever the notebook is run from.
ROOT = next(p for p in [Path.cwd(), *Path.cwd().parents]
            if (p / "data" / "endomondo-hr-prediction-v2" / "dataset.parquet").exists())
SRC = ROOT / "data" / "endomondo-hr-prediction-v2" / "dataset.parquet"

SEED = 42          # fixed seed: re-running gives the same clusters
MIN_WORKOUTS = 10  # athletes need at least this many runs to be used

# One consistent colour per label, used in every chart below.
BLUE, ORANGE, AQUA, YELLOW, MAGENTA = "#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4"
NEUTRAL, GRID, INK, INK2 = "#f0efec", "#e6e5e0", "#0b0b0b", "#52514e"
DIVERGING = LinearSegmentedColormap.from_list("div", [BLUE, NEUTRAL, "#e34948"])
plt.rcParams.update({
    "figure.dpi": 110, "axes.spines.top": False, "axes.spines.right": False,
    "axes.grid": True, "grid.color": GRID, "axes.titlesize": 11, "axes.labelsize": 9,
    "xtick.labelsize": 8, "ytick.labelsize": 8,
})
""")

# ===================================================================== PART A
md(r"""
# Part A · `:RunFocus` — labelling individual runs

**Goal:** every running workout gets one of five labels — *Easy / short*, *Long & steady*,
*Tempo / hard*, *Fartlek / variable*, *Stop-and-go* — computed from the **shape** of its
speed and heart-rate curves.

**Method in one line:** describe each run with 7 numbers, then let k-means (k = 5)
group similar runs together; each group becomes a label.

The dataset also has its own `workout_type` (RECOVERY / STEADY / INTENSIVE), but that is
just an absolute heart-rate threshold — it cannot tell an interval session from a steady
run at the same heart rate. That is what `:RunFocus` adds.
""")

md(r"""
## A1 · Load the workouts

We keep only athletes with **≥ 10 runs**. Two reasons:

1. Several features are *relative to the athlete's own baseline* (step A2), and you need
   enough runs to know what is "normal" for that person.
2. 40,186 − 39,459 = **727 runs** from athletes with fewer than 10 runs stay unlabelled —
   this is exactly the `:runFocus` "left unassigned" group in the ontology.
""")
code(r"""
cols = ["workout_id", "user_id", "workout_type", "duration_min", "timestamp",
        "heart_rate", "speed", "hr_mean", "hr_max", "speed_mean", "altitude_gain"]
df = pd.read_parquet(SRC, columns=cols)

# Keep athletes with at least MIN_WORKOUTS runs
runs_per_athlete = df.groupby("user_id").size()
df = df[df.user_id.map(runs_per_athlete) >= MIN_WORKOUTS].reset_index(drop=True)

# Unpack the 500-step time series into big matrices: (n_runs, 500)
hr = np.stack(df["heart_rate"].to_numpy()).astype("float32")
sp = np.stack(df["speed"].to_numpy()).astype("float32")

df["date"] = pd.to_datetime(df["timestamp"].map(lambda t: t[0]), unit="s")
df["distance_km"] = df.speed_mean * df.duration_min / 60   # mean speed x time
df = df.drop(columns=["heart_rate", "speed", "timestamp"])
print(f"{len(df):,} runs from {df.user_id.nunique()} athletes")
""")

md(r"""
## A2 · Features per run

Two kinds of features. **Shape features** compare the run with *its own* median speed —
this captures *how* the run went. **Relative features** compare the run with *the athlete's
own baseline* (their median across all runs) — a 12 km/h run is fast for one runner and a
warm-up for another.

| Feature | Type | Meaning |
|---|---|---|
| `n_surges` | shape | how often speed jumps above 115% of the run's median → intervals / fartlek |
| `frac_slow` | shape | share of the run below 75% → walking, stops, traffic lights |
| `hr_range_rel` | shape | heart-rate range (p95 − p5) relative to mean HR |
| `climb_m_per_km` | shape | elevation gain per km |
| `rel_hr` | relative | mean HR ÷ athlete's median HR (> 1 = harder than usual) |
| `rel_speed` | relative | mean speed ÷ athlete's median speed |
| `rel_dist` | relative | log(distance ÷ athlete's median distance) (> 0 = a long run *for them*) |
""")
code(r"""
def make_baseline(meta):
    # The athlete's "normal": their own median HR, speed and distance across all their runs.
    return meta.groupby("user_id")[["hr_mean", "speed_mean", "distance_km"]].median()

def shape_features(sp_, hr_, meta):
    med = np.median(sp_, axis=1)                     # each run's own median speed
    fast = sp_ > 1.15 * med[:, None]                 # True during a surge
    slow = sp_ < 0.75 * med[:, None]                 # True while slow / stopped
    half = sp_.shape[1] // 2
    return pd.DataFrame({
        "n_surges": (np.diff(fast.astype(np.int8), axis=1) == 1).sum(1),   # entering a surge = 1 surge
        "frac_slow": slow.mean(1),
        "hr_range_rel": (np.percentile(hr_, 95, axis=1) - np.percentile(hr_, 5, axis=1)) / hr_.mean(1),
        "climb_m_per_km": (meta.altitude_gain / meta.distance_km.clip(lower=0.5)).to_numpy(),
    }, index=meta.index)

def relative_features(meta, baseline):
    b = baseline.reindex(meta.user_id)               # each run gets its own athlete's baseline
    return pd.DataFrame({
        "rel_hr": meta.hr_mean.to_numpy() / b.hr_mean.to_numpy(),
        "rel_speed": meta.speed_mean.to_numpy() / b.speed_mean.to_numpy(),
        "rel_dist": np.log(meta.distance_km.to_numpy() / b.distance_km.to_numpy()),
    }, index=meta.index)

runs = pd.concat([df, shape_features(sp, hr, df), relative_features(df, make_baseline(df))], axis=1)
runs[["n_surges", "frac_slow", "hr_range_rel", "climb_m_per_km", "rel_hr", "rel_speed", "rel_dist"]].describe().T.round(3)
""")

md(r"""
## A3 · How many run types? (k = 5)

k-means needs the number of clusters *k* up front. The full notebook tests k = 3…8 with
silhouette and a stability check (do the same groups come back when the model is refit on
half the data?). Summary of that test: silhouette is low for every k (runs flow into each
other — there is no sharp number of types) but stability stays high up to **k = 5 (≈ 0.92)**
and drops after. So k = 5: the largest set of types that reproduces reliably.

Below we just confirm the choice with the silhouette on a sample.
""")
code(r"""
FEATURES = ["rel_hr", "rel_speed", "rel_dist", "n_surges", "frac_slow", "hr_range_rel", "climb_m_per_km"]

def prepare(r):
    # k-means works in z-scored space, so first: log the count-like features, then scale later.
    X = r[FEATURES].copy()
    X["n_surges"] = np.log1p(X["n_surges"])                       # log(1 + x): counts are skewed
    X["climb_m_per_km"] = np.log1p(X["climb_m_per_km"].clip(lower=0))
    return X

def fit_run_model(r, k=5, seed=SEED, n_init=10):
    # The whole pipeline in one function: transform -> clip outliers -> scale -> k-means.
    Xr = prepare(r)
    lo, hi = Xr.quantile(0.005), Xr.quantile(0.995)               # clip extreme (broken-GPS) values
    sc = StandardScaler().fit(Xr.clip(lo, hi, axis=1))
    tf = lambda b: sc.transform(prepare(b).clip(lo, hi, axis=1))  # reuse on any other set of runs
    km = KMeans(k, n_init=n_init, random_state=seed).fit(tf(r))
    return dict(tf=tf, km=km)

base = fit_run_model(runs)
X = base["tf"](runs)

# Silhouette for a few k values (on a sample of 4,000 runs — it is slow on 39k)
rng = np.random.default_rng(SEED)
sub = rng.choice(len(X), 4000, replace=False)
sil = {}
for k in range(3, 8):
    km_k = KMeans(k, n_init=5, random_state=SEED).fit(X)
    sil[k] = silhouette_score(X[sub], km_k.labels_[sub])
    print(f"k = {k}: silhouette {sil[k]:.3f}")
""")

md(r"""
## A4 · The five run types

Fitting k-means with k = 5 on all runs. k-means returns arbitrary cluster numbers, so we
give the clusters **meaningful names** by looking at each centre's strongest feature
(e.g. the cluster with the highest `frac_slow` becomes *Stop-and-go*).

The heatmap shows each centre as a z-score: **red = above the average run, blue = below**.
""")
code(r"""
RUN_ORDER = ["Easy / short", "Long & steady", "Tempo / hard", "Fartlek / variable", "Stop-and-go"]
RUN_COLOR = dict(zip(RUN_ORDER, [BLUE, ORANGE, AQUA, YELLOW, MAGENTA]))

def name_run_types(z):
    # z: mean feature value (z-scores) per cluster. Assign names greedily by
    # each cluster's most distinctive feature. Order matters: Stop-and-go also
    # has many "surges" (speed crossing 115%), so it claims frac_slow first.
    left, names = set(z.index), {}
    for col, name in [("frac_slow", "Stop-and-go"), ("rel_hr", "Tempo / hard"),
                      ("n_surges", "Fartlek / variable"), ("rel_dist", "Long & steady")]:
        c = z.loc[sorted(left), col].idxmax()
        names[c] = name
        left.remove(c)
    names[left.pop()] = "Easy / short"     # the remaining cluster
    return names

km = base["km"]
names = name_run_types(pd.DataFrame(X, columns=FEATURES).groupby(km.labels_).mean())
runs["run_type"] = pd.Categorical([names[l] for l in km.labels_], categories=RUN_ORDER)

z_run = pd.DataFrame(X, columns=FEATURES).groupby(runs.run_type.to_numpy(), observed=False).mean().loc[RUN_ORDER]
counts = runs.run_type.value_counts().reindex(RUN_ORDER)

fig, (a1, a2) = plt.subplots(1, 2, figsize=(14, 3.6), gridspec_kw={"width_ratios": [2.3, 1]})
im = a1.imshow(z_run.values, cmap=DIVERGING, vmin=-2, vmax=2, aspect="auto")
a1.set_xticks(range(len(FEATURES)), FEATURES, rotation=25, ha="right")
a1.set_yticks(range(5), RUN_ORDER)
for r in range(5):
    for c in range(len(FEATURES)):
        v = z_run.iat[r, c]
        a1.text(c, r, f"{v:+.1f}", ha="center", va="center", fontsize=8,
                color="white" if abs(v) > 1.3 else INK)
a1.grid(False)
fig.colorbar(im, ax=a1, label="z-score vs average run", shrink=0.9)
a1.set_title("Cluster centre per run type")

a2.barh(RUN_ORDER, counts, color=[RUN_COLOR[n] for n in RUN_ORDER], height=0.6)
for yi, v in enumerate(counts):
    a2.text(v + 150, yi, f"{v:,}", va="center", fontsize=8, color=INK2)
a2.invert_yaxis()
a2.set(xlim=(0, counts.max() * 1.3), xlabel="runs", title="How common is each type?")
a2.grid(axis="y", visible=False)
fig.tight_layout()
""")

md(r"""
### The same five types in real units

z-scores are abstract, so here are raw medians per type. Read a row like a description:
*Tempo / hard* = runs 14% harder and 14% faster than the athlete's own average, with almost
no slow time.
""")
code(r"""
summary = runs.groupby("run_type", observed=False)[
    ["distance_km", "rel_hr", "rel_speed", "n_surges", "frac_slow", "climb_m_per_km"]
].median().loc[RUN_ORDER].round(2)
summary
""")

md(r"""
### What does each type look like as a speed curve?

The 2 runs closest to each cluster centre. Dashed line = that run's own median speed.
*Easy/short* is flat and low; *Fartlek* repeatedly pokes above it; *Stop-and-go* keeps
dropping below it.
""")
code(r"""
d_centre = km.transform(X)                  # distance of every run to every centre
lab_idx = km.labels_
inv = {v: k for k, v in names.items()}      # cluster id -> name

fig, axes = plt.subplots(5, 2, figsize=(12, 11), sharey="row")
for r, n in enumerate(RUN_ORDER):
    c_id = inv[n]
    members = np.where(lab_idx == c_id)[0]
    typical = members[np.argsort(d_centre[members, c_id])[:2]]   # 2 closest to the centre
    for c, i in enumerate(typical):
        ax = axes[r, c]
        t = np.linspace(0, runs.loc[i, "duration_min"], sp.shape[1])
        ax.plot(t, sp[i], color=RUN_COLOR[n], lw=1.3)
        ax.axhline(np.median(sp[i]), color=INK2, ls="--", lw=0.8)
        ax.set_title(f"{runs.loc[i, 'distance_km']:.1f} km · {runs.loc[i, 'n_surges']:.0f} surges",
                     fontsize=8, color=INK2)
        if c == 0:
            ax.set_ylabel(n, fontsize=8, color=RUN_COLOR[n], fontweight="bold")
fig.suptitle("The 2 most typical runs per run type (speed in km/h)", fontsize=11, fontweight="bold")
fig.tight_layout()
""")

md(r"""
## A5 · Sanity check against the dataset's own label

The labels should *line up* with the dataset's heart-rate-based type where they should
(*Tempo / hard* should be mostly INTENSIVE), and add information where they can
(*Fartlek / variable* and *Stop-and-go* are about shape, which the HR label cannot see).
Values are the share of each run type per dataset label.
""")
code(r"""
TYPES = ["RECOVERY", "STEADY", "INTENSIVE"]
mix = pd.crosstab(runs.run_type, runs.workout_type, normalize="index").reindex(index=RUN_ORDER, columns=TYPES)
(mix * 100).round(0).astype(int)
""")

md(r"""
## A6 · Does the model generalise to athletes it has never seen?

For auto-labelling, the labels must not depend on which runners were in the training data.
Test: split the **athletes** (not the runs) into groups A and B, fit a model on each, and
label group B's runs with both models. If the run types are real, both agree. We repeat
this 2 times (the full notebook does 5 and gets **≈ 92% agreement**).
""")
code(r"""
users = runs.user_id.unique()
for rep in range(2):
    rng_ = np.random.default_rng(rep)
    a_users = set(rng_.choice(users, len(users) // 2, replace=False))
    in_a = runs.user_id.isin(a_users).to_numpy()
    m_a, m_b = fit_run_model(runs[in_a], seed=rep, n_init=5), fit_run_model(runs[~in_a], seed=rep, n_init=5)
    names_a = name_run_types(pd.DataFrame(m_a["tf"](runs[in_a]), columns=FEATURES).groupby(m_a["km"].labels_).mean())
    names_b = name_run_types(pd.DataFrame(m_b["tf"](runs[~in_a]), columns=FEATURES).groupby(m_b["km"].labels_).mean())
    la = pd.Categorical([names_a[l] for l in m_a["km"].predict(m_a["tf"](runs[~in_a]))], categories=RUN_ORDER)
    lb = pd.Categorical([names_b[l] for l in m_b["km"].predict(m_b["tf"](runs[~in_a]))], categories=RUN_ORDER)
    print(f"split {rep}: {np.mean(np.asarray(la) == np.asarray(lb)):.0%} identical labels, "
          f"ARI {adjusted_rand_score(la, lb):.2f}")
""")

md(r"""
## A7 · Labelling a new run

This is the function the site's data pipeline uses (simplified): given one run's time
series and the athlete's baseline, it returns the run type and a **margin** — how clearly
the run sits closest to one type (`1 − d_nearest / d_second`; ≈ 0 = a tie, ≈ 1 = certain).
""")
code(r"""
def label_run(speed, heart_rate, duration_min, altitude_gain, athlete_baseline, model=base, names=names):
    speed = np.asarray(speed, "float32")[None, :]      # add a "batch" dimension
    heart_rate = np.asarray(heart_rate, "float32")[None, :]
    meta = pd.DataFrame({"user_id": [0], "duration_min": [duration_min],
                         "altitude_gain": [altitude_gain], "hr_mean": [heart_rate.mean()],
                         "speed_mean": [speed.mean()]})
    meta["distance_km"] = meta.speed_mean * meta.duration_min / 60
    feats = pd.concat([meta, shape_features(speed, heart_rate, meta),
                       relative_features(meta, athlete_baseline.to_frame().T.set_axis([0]))], axis=1)
    d = model["km"].transform(model["tf"](feats))[0]   # distance to each of the 5 centres
    order = np.argsort(d)
    return names[order[0]], 1 - d[order[0]] / d[order[1]]

# Demo on 4 random runs from the dataset
baseline = make_baseline(runs)
for i in runs.sample(4, random_state=11).index:
    lab, marg = label_run(sp[i], hr[i], runs.loc[i, "duration_min"], runs.loc[i, "altitude_gain"],
                          baseline.loc[runs.loc[i, "user_id"]])
    print(f"workout {runs.loc[i, 'workout_id']}: {lab} (margin {marg:.2f})")
""")

md(r"""
**Part A in one sentence:** 7 features per run (shape + relative to the athlete's own
baseline) → k-means with k = 5 → five run types that generalise to new athletes
(~92% in the full notebook) and are saved per run in
`analysis/run_types/output/run_labels.csv`.
""")

# ===================================================================== PART B
md(r"""
# Part B · `:RunningPattern` — profiling athletes

**Goal:** every athlete gets one of three patterns — *Efficient & consistent*,
*Fast starter / developing*, *Interval-heavy* (called *Interval-focused* in the analysis) —
summarising **all** their runs, plus a confidence.

**Method in one line:** summarise each athlete's runs into 9 numbers, k-means with k = 3
gives the pattern, a Gaussian mixture model turns that into a probability per pattern.

Difference from Part A: `:RunFocus` varies from run to run; `:RunningPattern` is one
label per athlete that only changes slowly over months.
""")

md(r"""
## B1 · Features per workout

First four numbers per *workout* (these get aggregated per athlete in the next step).
Two come from the project's persona measure designs (`docs/endomondo-hr-persona-measure-designs.xlsx`).

Note: Part B uses **all 40,186 workouts**, not only the ≥ 10-runs subset from Part A —
low-data athletes must be in the table too, so they can be assigned a pattern in B5.

| Feature | Formula | Meaning |
|---|---|---|
| `efficiency` | 100 · speed ÷ HR | km/h per 100 heartbeats: aerobic fitness |
| `speed_cv` | std(speed) ÷ mean(speed) | steady run (low) vs intervals / stops (high) |
| `opening_pace_ratio` | speed first 15% ÷ rest | > 1 = starts too fast |
| `cardiac_drift_pct` | efficiency drop from 1st to 2nd half, % | high = tires / overheats during the run |
""")
code(r"""
# Reload the full dataset (Part A filtered it down to athletes with >= 10 runs)
full = pd.read_parquet(SRC, columns=cols)
sp_all = np.stack(full["speed"].to_numpy()).astype("float32")
hr_all = np.stack(full["heart_rate"].to_numpy()).astype("float32")
n_pts = sp_all.shape[1]
cut15, half = int(n_pts * 0.15), n_pts // 2

ef = sp_all / np.clip(hr_all, 1, None)         # speed/HR at every time step
ef1, ef2 = ef[:, :half].mean(1), ef[:, half:].mean(1)

w = pd.DataFrame({
    "workout_id": full["workout_id"].to_numpy(),
    "user_id": full["user_id"].to_numpy(),
    "workout_type": full["workout_type"].to_numpy(),
    "date": pd.to_datetime(full["timestamp"].map(lambda t: t[0]), unit="s"),
    "distance_km": full["speed_mean"] * full["duration_min"] / 60,
    "speed_kmh": full["speed_mean"].to_numpy(),
    "hr_mean": full["hr_mean"].to_numpy(),
    "hr_max": full["hr_max"].to_numpy(),
    "altitude_gain": full["altitude_gain"].to_numpy(),
    "efficiency": 100 * full["speed_mean"] / full["hr_mean"],
    "speed_cv": sp_all.std(1) / np.clip(sp_all.mean(1), 0.1, None),
    "opening_pace_ratio": sp_all[:, :cut15].mean(1) / np.clip(sp_all[:, cut15:].mean(1), 0.1, None),
    "cardiac_drift_pct": 100 * (ef1 - ef2) / np.clip(ef1, 1e-6, None),
})
w[["efficiency", "speed_cv", "opening_pace_ratio", "cardiac_drift_pct"]].describe().T.round(2)
""")

md(r"""
## B2 · One row per athlete

We cluster **athletes**, so each athlete's workouts are combined into one feature row,
using **medians** (so one broken GPS track cannot skew an athlete).

| Feature | Meaning |
|---|---|
| `runs_per_week` | training frequency |
| `distance_km` | median run length |
| `efficiency` | aerobic fitness (see B1) |
| `rel_intensity` | median HR ÷ 95th-percentile HR: how close to max they usually run |
| `share_intensive` | share of runs the dataset marks INTENSIVE |
| `speed_cv`, `opening_pace_ratio`, `cardiac_drift_pct` | medians of the B1 features |
| `climb_m_per_km` | total elevation gain ÷ total distance |

Athletes with **≥ 10 workouts** are used to *learn* the patterns; the rest are *assigned*
to the nearest pattern later (step B5), exactly like Part A's ≥ 10 rule.
""")
code(r"""
def athlete_table(wk):
    # Combine workouts into one row per athlete (reused in the validation step).
    g = wk.groupby("user_id")
    span_weeks = (g["date"].max() - g["date"].min()).dt.days / 7
    return pd.DataFrame({
        "workouts": g.size(),
        "runs_per_week": g.size() / span_weeks.clip(lower=1),
        "distance_km": g["distance_km"].median(),
        "speed_kmh": g["speed_kmh"].median(),
        "efficiency": g["efficiency"].median(),
        "rel_intensity": g["hr_mean"].median() / g["hr_max"].quantile(0.95),
        "share_intensive": g["workout_type"].apply(lambda s: (s == "INTENSIVE").mean()),
        "speed_cv": g["speed_cv"].median(),
        "opening_pace_ratio": g["opening_pace_ratio"].median(),
        "cardiac_drift_pct": g["cardiac_drift_pct"].median(),
        "climb_m_per_km": g["altitude_gain"].sum() / g["distance_km"].sum(),
    })

athletes = athlete_table(w)
core = athletes[athletes.workouts >= MIN_WORKOUTS].copy()   # used to learn the patterns
low = athletes[athletes.workouts < MIN_WORKOUTS].copy()     # assigned afterwards
print(f"core: {len(core)} athletes · low-data: {len(low)} athletes")
""")

md(r"""
## B3 · Scale the features

The features have wildly different units (km, bpm, %…). Three steps, all **learned on the
core athletes only** and then applied unchanged to everyone else — the same rule as a
train/test split:

1. **log** the skewed features (a few extreme athletes would otherwise dominate),
2. **clip** to the 1st–99th percentile (broken GPS data),
3. **standardise** to z-scores, so every feature weighs the same.
""")
code(r"""
FEATURES_B = ["runs_per_week", "distance_km", "efficiency", "rel_intensity", "share_intensive",
              "speed_cv", "opening_pace_ratio", "cardiac_drift_pct", "climb_m_per_km"]
LOG_B = ["runs_per_week", "distance_km", "climb_m_per_km"]

def prepare_b(a):
    X = a[FEATURES_B].copy()
    for c in LOG_B:
        X[c] = np.log1p(X[c])
    return X

X_core_raw = prepare_b(core)
lo, hi = X_core_raw.quantile(0.01), X_core_raw.quantile(0.99)
scaler = StandardScaler().fit(X_core_raw.clip(lo, hi, axis=1))
transform_b = lambda a: scaler.transform(prepare_b(a).clip(lo, hi, axis=1))

Xb = transform_b(core)
print(Xb.shape)   # (athletes, features)
""")

md(r"""
## B4 · How many patterns? (k = 3)

Same approach as step A3, but on athletes. The stability check here refits on bootstrap
samples of athletes. k = 3 wins: silhouette stops improving and stability drops above k = 3.
""")
code(r"""
rng = np.random.default_rng(SEED)
rows = []
for k in range(2, 8):
    km_k = KMeans(k, n_init=10, random_state=SEED).fit(Xb)
    aris = [adjusted_rand_score(km_k.labels_,
                                KMeans(k, n_init=5, random_state=int(rng.integers(1e9))).fit_predict(Xb[rng.choice(len(Xb), len(Xb), replace=True)]))
            for _ in range(5)]
    rows.append(dict(k=k, silhouette=silhouette_score(Xb, km_k.labels_), stability=np.mean(aris)))
scores_b = pd.DataFrame(rows).set_index("k")
scores_b.round(3)
""")

md(r"""
## B5 · The three patterns

Fit k-means with k = 3 and name the clusters by their most distinctive features.
Heatmap: **red = above the average athlete**.
""")
code(r"""
K = 3
km_b = KMeans(K, n_init=50, random_state=SEED).fit(Xb)
zprof = pd.DataFrame(Xb, columns=FEATURES_B).groupby(km_b.labels_).mean()

def name_clusters(z):
    # Fixed, meaningful names independent of k-means' random numbering.
    c_int = z["share_intensive"].idxmax()                        # most intensive workouts
    c_eff = z.drop(c_int)["efficiency"].idxmax()                 # most efficient of the rest
    c_dev = (set(z.index) - {c_int, c_eff}).pop()                # whatever is left
    return {c_eff: "Efficient & consistent", c_dev: "Fast starter / developing", c_int: "Interval-focused"}

NAMES_B = name_clusters(zprof)
ORDER_B = ["Efficient & consistent", "Fast starter / developing", "Interval-focused"]
COLOR_B = dict(zip(ORDER_B, [BLUE, ORANGE, AQUA]))
core["pattern"] = pd.Categorical([NAMES_B[l] for l in km_b.labels_], categories=ORDER_B)

zp = zprof.rename(index=NAMES_B).loc[ORDER_B]
fig, (a1, a2) = plt.subplots(1, 2, figsize=(14, 3.6), gridspec_kw={"width_ratios": [2.2, 1]})
im = a1.imshow(zp.values, cmap=DIVERGING, vmin=-1.5, vmax=1.5, aspect="auto")
a1.set_xticks(range(len(FEATURES_B)), FEATURES_B, rotation=30, ha="right")
a1.set_yticks(range(K), [f"{n} (n={(core.pattern == n).sum()})" for n in ORDER_B])
for r in range(zp.shape[0]):
    for c in range(zp.shape[1]):
        v = zp.iat[r, c]
        a1.text(c, r, f"{v:+.1f}", ha="center", va="center", fontsize=8,
                color="white" if abs(v) > 1 else INK)
a1.grid(False)
fig.colorbar(im, ax=a1, label="z-score vs average athlete", shrink=0.9)
a1.set_title("Cluster centre per pattern")

a2.barh(ORDER_B, [(core.pattern == n).sum() for n in ORDER_B],
        color=[COLOR_B[n] for n in ORDER_B], height=0.6)
for yi, n in enumerate(ORDER_B):
    a2.text((core.pattern == n).sum() + 4, yi, f"{(core.pattern == n).sum()}", va="center", fontsize=8, color=INK2)
a2.invert_yaxis()
a2.set(xlabel="athletes", title="How common is each pattern?")
a2.grid(axis="y", visible=False)
fig.tight_layout()
""")

md(r"""
In real units — medians per pattern:
""")
code(r"""
core.groupby("pattern", observed=False)[FEATURES_B].median().loc[ORDER_B].round(2)
""")

md(r"""
### Assigning the low-data athletes

The model is fixed; the low-data athletes are just assigned to the nearest centre — nothing
is re-learned. On the PCA map below (a 2D projection of the 9 features), the ×-markers are
the low-data athletes. They sit further out: few runs make features more extreme.
""")
code(r"""
Xb_low = transform_b(low)
low["pattern"] = pd.Categorical([NAMES_B[l] for l in km_b.predict(Xb_low)], categories=ORDER_B)

pca = PCA(2).fit(Xb)
P_core, P_low = pca.transform(Xb), pca.transform(Xb_low)

fig, ax = plt.subplots(figsize=(9, 6))
for n in ORDER_B:
    m = (core.pattern == n).to_numpy()
    ax.scatter(P_core[m, 0], P_core[m, 1], s=20, color=COLOR_B[n], alpha=0.6, lw=0,
               label=f"{n} (core, n={m.sum()})")
for n in ORDER_B:
    m = (low.pattern == n).to_numpy()
    ax.scatter(P_low[m, 0], P_low[m, 1], s=45, marker="x", color=COLOR_B[n], lw=1,
               label=f"{n.split(' ')[0]} (low-data, n={m.sum()})")
ax.set(xlabel=f"PC1 ({pca.explained_variance_ratio_[0]:.0%})", ylabel=f"PC2 ({pca.explained_variance_ratio_[1]:.0%})",
       title="Athletes on a 2D map (PCA), coloured by pattern")
ax.legend(fontsize=7, loc="upper left")
fig.tight_layout()
""")

md(r"""
## B6 · Confidence: a Gaussian mixture on top of k-means

k-means only says "this is your nearest pattern". A **Gaussian Mixture Model (GMM)** models
each pattern as a bell curve and gives every athlete a **probability per pattern**
(e.g. 70% efficient / 25% fast starter / 5% interval).

Two practical lessons from the full notebook:

1. **`reg_covar`:** 45% of athletes have *exactly* 0% intensive workouts. Without a minimum
   variance, a GMM builds a bell curve of (almost) zero width around that point and becomes
   overconfident. `reg_covar=0.05` forbids that.
2. **Probability ≠ fit:** `predict_proba` is only *relative* — an athlete far from all
   patterns still gets ~100% for the nearest one. So we add **typicality**: how likely the
   athlete is under the whole model, as a percentile. Below the 5th percentile = **atypical**:
   they do not really fit any pattern.
""")
code(r"""
gmm = GaussianMixture(K, covariance_type="diag", reg_covar=0.05, n_init=20, random_state=SEED).fit(Xb)

# Match the GMM's arbitrary component numbering to the k-means patterns (largest overlap).
overlap = pd.crosstab(km_b.labels_, gmm.predict(Xb)).reindex(index=range(K), columns=range(K), fill_value=0)
r_, c_ = linear_sum_assignment(-overlap.values)
GMM_NAMES = {g: NAMES_B[k_] for k_, g in zip(r_, c_)}

everyone = pd.concat([core.assign(group="core"), low.assign(group="low-data")])
Xb_all = transform_b(everyone)
proba = pd.DataFrame(gmm.predict_proba(Xb_all), index=everyone.index,
                     columns=[GMM_NAMES[c] for c in range(K)])[ORDER_B]
everyone["gmm_pattern"] = pd.Categorical(proba.idxmax(axis=1), categories=ORDER_B)
everyone["certainty"] = proba.max(axis=1)

# Typicality: percentile of the athlete's log-likelihood among the core athletes
ll_core = np.sort(gmm.score_samples(Xb))
everyone["typicality"] = np.searchsorted(ll_core, gmm.score_samples(Xb_all)) / len(ll_core)

# Final status per athlete
STATUS = ["confident", "between profiles", "atypical"]
everyone["status"] = pd.Categorical(
    np.select([everyone.typicality < 0.05, everyone.certainty >= 0.8], ["atypical", "confident"], "between profiles"),
    categories=STATUS)

print(pd.crosstab(everyone.group, everyone.status))
km_labels_all = pd.Categorical([NAMES_B[l] for l in km_b.predict(Xb_all)], categories=ORDER_B)
print(f"\nK-means and GMM agree on {np.mean(np.asarray(km_labels_all) == everyone.gmm_pattern.astype(str).to_numpy()):.0%} of all athletes")
""")

md(r"""
## B7 · Validation: do athletes keep their pattern over time?

A pattern is only meaningful if the same athlete gets (roughly) the same pattern later.
Setup: take athletes with **≥ 20 workouts**, split each athlete's workouts **chronologically**
into an early and a late half, fit the *whole pipeline* on the early halves only, and compare
the pattern each athlete gets on both halves.

Two reference points make the number interpretable: a **random split** (both halves cover
the same period, so the gap to it is pure noise) and **chance** (shuffle the late patterns;
200 shuffles).
""")
code(r"""
ws = w.sort_values(["user_id", "date"]).copy()
ws["rank"] = ws.groupby("user_id").cumcount()
ws["n"] = ws.groupby("user_id")["user_id"].transform("size")
ws = ws[ws.n >= 20]                                   # >= 10 per half
ws["half"] = np.where(ws["rank"] < ws.n // 2, "early", "late")
ws["alt"] = np.where(ws["rank"] % 2 == 0, "A", "B")   # random interleaved split

def fit_predict_on(a, b):
    # Fit log/clip/scale/k-means on `a` only, then label both `a` and `b` with it.
    Xr = prepare_b(a)
    lo_, hi_ = Xr.quantile(0.01), Xr.quantile(0.99)
    sc_ = StandardScaler().fit(Xr.clip(lo_, hi_, axis=1))
    tf_ = lambda t: sc_.transform(prepare_b(t).clip(lo_, hi_, axis=1))
    km_ = KMeans(K, n_init=50, random_state=SEED).fit(tf_(a))
    nm = name_clusters(pd.DataFrame(tf_(a), columns=FEATURES_B).groupby(km_.labels_).mean())
    out = lambda t: pd.Series(pd.Categorical([nm[l] for l in km_.predict(tf_(t))], categories=ORDER_B), index=t.index)
    return out(a), out(b.loc[a.index])

rng = np.random.default_rng(SEED)
results = {}
for label, (col, first, second) in {"chronological": ("half", "early", "late"),
                                    "random split": ("alt", "A", "B")}.items():
    a_t, b_t = athlete_table(ws[ws[col] == first]), athlete_table(ws[ws[col] == second])
    pa, pb = fit_predict_on(a_t, b_t)
    chance = np.array([(pa.to_numpy() == rng.permutation(pb.to_numpy())).mean() for _ in range(200)])
    results[label] = dict(same_profile=f"{(pa == pb).mean():.0%}",
                          ari=round(adjusted_rand_score(pa, pb), 2),
                          chance=f"{chance.mean():.0%}")
pd.DataFrame(results).T
""")

md(r"""
**How to read this:** with two halves from the *same* period, ~89% of athletes keep their
pattern — that is the noise ceiling. Chronologically (~11 months apart), ~73% keep it,
roughly twice the shuffled-chance rate (~35%), and the model never saw the late data.
So `:RunningPattern` is a **stable trait of the runner**, while still allowing real change
(the full notebook shows that athletes switching pattern actually changed in the matching
direction, e.g. became more efficient).
""")

md(r"""
## B8 · Final labels for the ontology

The full pipeline saves `analysis/athlete_profiles/output/final_labels.csv`:
k-means pattern as the **label**, GMM-based **confidence** (high = ≥ 80% certain and both
models agree; low = atypical; medium otherwise), and **no label** for athletes with
< 10 runs — the same "unassigned" idea as `:runFocus` in Part A.
""")
code(r"""
final = everyone[everyone.group == "core"].copy()
final["confidence"] = np.select(
    [final.status == "atypical",
     (final.status == "confident") & (final.gmm_pattern.astype(str) == final.pattern.astype(str))],
    ["low", "high"], "medium")
pd.crosstab(final.pattern, final.confidence)
""")

md(r"""
# Summary — from notebook to ontology

* `:RunFocus` — Part A: 7 features per run → k-means (k = 5) → five run types, one per
  workout, assigned via `:runFocus`. Runs from athletes with < 10 runs stay unlabelled.
* `:RunningPattern` — Part B: 9 per-athlete features → k-means (k = 3) for the label,
  GMM for confidence and typicality, assigned via `:hasRunningPattern`. Athletes with
  < 10 runs get no pattern.
* Both are k-means on *relative* features (each athlete is their own reference), which is
  what makes the labels comparable across very different runners.

**Full versions** (with the complete feature-selection, stability and robustness checks):
`analysis/run_types/run_types.ipynb` and `analysis/athlete_profiles/athlete_profiles.ipynb`.
""")

nb = nbf.v4.new_notebook(cells=cells, metadata={
    "kernelspec": {"display_name": "Python 3 (.venv)", "language": "python", "name": "python3"},
    "language_info": {"name": "python"},
})
nbf.write(nb, OUT)
print("wrote", OUT)
