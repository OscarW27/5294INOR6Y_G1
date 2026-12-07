// KPI checks for the running dashboard. Run from the repo root:  node tests/kpi_checks.js
// Part A: pure KPI maths of site/summary.js against values derived independently from REAL CSV rows
//         of runner 3083777 (22 runs, 2011-12-10 .. 2015-11-24, one run in timeseries.csv).
//         Calendar values, totals and texts below were worked out separately (Python), not with summary.js.
// Part B: the real inline script of site/index.html run in Node with a DOM/localStorage/fetch stub.
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const ROOT = path.resolve(__dirname, "..");
const RS = require(path.join(ROOT, "site", "summary.js"));

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log("ok   - " + name); }
  catch (e) { failed++; console.log("FAIL - " + name + "\n       " + e.message); }
}
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, (msg || "") + " expected " + b + " got " + a);

// ---------- real data ----------
const wText = fs.readFileSync(path.join(ROOT, "site/data/workouts.csv"), "utf8");
const tText = fs.readFileSync(path.join(ROOT, "site/data/timeseries.csv"), "utf8");
const rows = RS.parseCsv(wText);
const tsMap = RS.parseTimeseries(tText);
const UID = "3083777";
const ctx = RS.buildKpiContext(rows, UID, tsMap);
const ctxNoTs = RS.buildKpiContext(rows, UID, null);

// Literal copy of the 22 real rows (id, date, min, hr_mean, hr_std, hr_min, hr_max, speed_mean, ascent, km)
const REAL = [
  [33524777, "2011-12-10", 65.37, 159.9, 11.89, 96.0, 174.0, 11.58, 192.6, 12.61],
  [33525059, "2011-12-28", 68.97, 177.36, 12.14, 89.0, 195.0, 11.19, 262.8, 12.86],
  [33791816, "2012-01-11", 66.22, 166.0, 9.43, 93.0, 181.0, 12.0, 207.4, 13.24],
  [34044129, "2012-01-13", 70.0, 166.47, 13.94, 93.0, 190.0, 11.09, 320.2, 12.94],
  [34698603, "2012-01-18", 73.88, 166.82, 13.88, 71.0, 189.0, 11.88, 290.2, 14.63],
  [34936886, "2012-01-20", 75.0, 171.07, 13.91, 72.0, 189.0, 11.98, 248.6, 14.98],
  [62065984, "2012-06-08", 56.02, 158.3, 14.35, 80.0, 177.0, 10.99, 224.0, 10.26],
  [79646308, "2012-08-09", 48.9, 180.72, 12.74, 105.0, 196.0, 10.13, 225.2, 8.26],
  [88101697, "2012-08-19", 87.92, 169.04, 12.42, 101.0, 186.0, 9.44, 338.4, 13.82],
  [153922062, "2013-01-25", 80.35, 168.12, 9.2, 98.0, 181.0, 12.09, 337.0, 16.2],
  [324332045, "2013-01-31", 68.33, 161.58, 9.06, 97.0, 175.0, 11.32, 220.6, 12.89],
  [324333866, "2013-02-08", 55.23, 166.14, 9.47, 105.0, 186.0, 12.09, 189.2, 11.13],
  [324334431, "2013-02-11", 223.1, 158.24, 11.96, 76.0, 179.0, 8.22, 665.3, 30.57],
  [324366222, "2013-07-11", 29.0, 173.39, 12.95, 90.0, 185.0, 13.43, 50.8, 6.49],
  [324368567, "2013-07-17", 147.62, 157.09, 11.81, 83.0, 180.0, 8.8, 549.6, 21.66],
  [324382185, "2013-10-22", 47.38, 161.97, 12.07, 92.0, 184.0, 12.27, 67.6, 9.69],
  [343444693, "2014-05-21", 49.18, 161.44, 11.2, 96.0, 176.0, 11.98, 114.6, 9.82],
  [344738437, "2014-05-23", 46.33, 165.6, 11.99, 69.0, 180.0, 12.56, 93.2, 9.7],
  [363232401, "2014-06-26", 42.73, 171.35, 13.32, 97.0, 184.0, 12.14, 67.4, 8.65],
  [366781138, "2014-07-03", 73.6, 164.02, 11.47, 101.0, 183.0, 9.28, 401.0, 11.39],
  [633683978, "2015-11-17", 51.93, 168.87, 14.17, 77.0, 181.0, 11.55, 98.4, 10.0],
  [636454276, "2015-11-24", 52.12, 167.25, 13.06, 84.0, 181.0, 11.22, 107.8, 9.75]
].map(a => ({ id: String(a[0]), date: a[1], min: a[2], hr: a[3], sd: a[4], hmin: a[5], hmax: a[6], spd: a[7], up: a[8], km: a[9] }));
const N = REAL.length;          // 22
const BASE = N - 6;             // strain baseline = all but the latest 6 runs
const LAST10 = REAL.slice(N - 10);

// ---------- independent helpers (written separately from summary.js) ----------
function isoLabel(dateStr) {
  const p = dateStr.split("-").map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const y = d.getUTCFullYear();
  const wk = Math.ceil(((d - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7);
  return y + "-W" + (wk < 10 ? "0" : "") + wk;
}
function phi(x) { // standard normal CDF by Simpson integration of the pdf from -10
  const n = 4000, a = -10, h = (x - a) / n;
  const f = t => Math.exp(-t * t / 2) / Math.sqrt(2 * Math.PI);
  let s = f(a) + f(x);
  for (let i = 1; i < n; i++) s += f(a + i * h) * (i % 2 ? 4 : 2);
  return s * h / 3;
}
function estZones(r, ref) { // truncated normal on [hmin, hmax]
  const F = x => phi((Math.min(Math.max(x, r.hmin), r.hmax) - r.hr) / r.sd);
  const tot = F(r.hmax) - F(r.hmin), c1 = 0.8 * ref, c2 = 0.9 * ref;
  return { low: (F(c1) - F(r.hmin)) / tot, mod: (F(c2) - F(c1)) / tot, high: (F(r.hmax) - F(c2)) / tot };
}
function seriesFor(id) {
  return tText.trim().split(/\r?\n/).slice(1).map(l => l.split(",")).filter(c => c[0] === id)
    .map(c => [+c[1], +c[2], +c[3], +c[4]]).sort((a, b) => a[0] - b[0]);
}
function rawSeriesZones(s, ref) {
  const z = [0, 0, 0]; let tot = 0;
  for (let i = 0; i < s.length - 1; i++) {
    const w = s[i + 1][0] - s[i][0];
    z[s[i][1] < 0.8 * ref ? 0 : s[i][1] < 0.9 * ref ? 1 : 2] += w; tot += w;
  }
  return { low: z[0] / tot, mod: z[1] / tot, high: z[2] / tot };
}
function corr(x, y) {
  const n = x.length, mx = x.reduce((a, b) => a + b) / n, my = y.reduce((a, b) => a + b) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxy / Math.sqrt(sxx * syy);
}
function ols(x, y) {
  const n = x.length, mx = x.reduce((a, b) => a + b) / n, my = y.reduce((a, b) => a + b) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; }
  return { b: sxy / sxx, a: my - (sxy / sxx) * mx };
}

const REF = 196; // max hr_max of this runner (> 170 floor)
const SERIES_ID = "633683978";
const seriesRow = REAL.find(r => r.id === SERIES_ID);
const rawZones = {}; // per run, independent
REAL.forEach(r => { rawZones[r.id] = r.id === SERIES_ID ? rawSeriesZones(seriesFor(r.id), REF) : estZones(r, REF); });
const loadOf = r => r.min * (rawZones[r.id].low + 2 * rawZones[r.id].mod + 3 * rawZones[r.id].high);

// Independent weekly loads, the 8 ISO weeks up to the last run, and their acute/chronic status
const L = {};
REAL.forEach(r => { const k = isoLabel(r.date); L[k] = (L[k] || 0) + loadOf(r); });
const ld = l => L[l] || 0;
const DAY = 864e5, lastDay = Date.parse(REAL[N - 1].date + "T00:00:00Z");
const weekBack = i => isoLabel(new Date(lastDay - 7 * i * DAY).toISOString().slice(0, 10));
const WEEKS8 = [7, 6, 5, 4, 3, 2, 1, 0].map(weekBack);
const statusOf = i => { // i = weeks back from the last run's week
  const chronic = (ld(weekBack(i)) + ld(weekBack(i + 1)) + ld(weekBack(i + 2)) + ld(weekBack(i + 3))) / 4;
  if (!(chronic > 0)) return "n/a";
  const ratio = ld(weekBack(i)) / chronic;
  return ratio < 0.8 ? "low" : ratio > 1.3 ? "high" : "balanced";
};
const STATUS8 = [7, 6, 5, 4, 3, 2, 1, 0].map(statusOf);

// Independent strain baseline: least-squares HR ~ speed over all but the latest 6 runs
const FIT = ols(REAL.slice(0, BASE).map(r => r.spd), REAL.slice(0, BASE).map(r => r.hr));
const FLAGGED = REAL.slice(BASE).filter(r => r.hr - (FIT.a + FIT.b * r.spd) >= 5).map(r => r.date);

// ============================ Part A ============================
check("context: 22 real runs for runner 3083777, matches the literal CSV rows", () => {
  assert.strictEqual(ctx.runs.length, N);
  ctx.runs.forEach((run, i) => {
    const r = REAL[i];
    assert.strictEqual(run.id, r.id); assert.strictEqual(run.date, r.date);
    near(run.minutes, r.min, 1e-9); near(run.hrMean, r.hr, 1e-9); near(run.speed, r.spd, 1e-9); near(run.km, r.km, 1e-9);
  });
  near(ctx.ref, REF, 1e-9);
});

check("ISO week labels: module == independent ISO algorithm for all 22 dates", () => {
  REAL.forEach(r => assert.strictEqual(RS.weekLabel(RS.weekIndex(RS.parseDay(r.date))), isoLabel(r.date), r.date));
  assert.strictEqual(isoLabel("2013-12-30"), "2014-W01"); // year-boundary sanity of the independent helper
});

check("KPI1 weekly consistency: sessions/minutes/streaks", () => {
  const c = RS.consistencyKpi(ctx.runs);
  assert.strictEqual(c.sessions, N);
  near(c.minutes, REAL.reduce((a, r) => a + r.min, 0), 1e-6);
  near(c.minutes, 1579.18, 1e-6);
  assert.strictEqual(c.activeWeeks, 19);   // 22 runs in 19 ISO weeks (2012-W02, W03 and 2014-W21 have 2 runs)
  assert.strictEqual(c.spanWeeks, 208);    // 2011-W49 .. 2015-W48
  assert.strictEqual(c.longest, 4);        // 2011-W52 .. 2012-W03
  assert.strictEqual(c.current, 2);        // 2015-W47, W48
  assert.deepStrictEqual(c.weeks.map(w => w.label), WEEKS8);
  assert.deepStrictEqual(WEEKS8, ["2015-W41", "2015-W42", "2015-W43", "2015-W44", "2015-W45", "2015-W46", "2015-W47", "2015-W48"]);
  assert.deepStrictEqual(c.weeks.map(w => w.sessions), [0, 0, 0, 0, 0, 0, 1, 1]);
  near(c.weeks[6].minutes, 51.93, 1e-6);
  near(c.weeks[6].km, 10.0, 1e-9); // 2015-W47 run 633683978 is 10.0 km
  near(c.weeks[7].km, 9.75, 1e-9);
});

check("Streak calendar: per-day minutes x km, levels 1-4 against the busiest day, trailing 26 weeks to the last run", () => {
  const cal = RS.streakCalendar(ctx.runs);
  const dayOf = d => Math.floor(Date.parse(d + "T00:00:00Z") / 864e5);
  assert.strictEqual(Object.keys(cal.byDay).length, N); // all 22 runs fall on distinct days
  near(Object.keys(cal.byDay).reduce((a, k) => a + cal.byDay[k].minutes, 0), 1579.18, 1e-6);
  const big = cal.byDay[dayOf("2013-02-11")]; // 223.1 min x 30.57 km, the busiest day
  near(big.score, 223.1 * 30.57, 1e-9); near(cal.max, big.score, 1e-12); assert.strictEqual(big.level, 4);
  const small = cal.byDay[dayOf("2013-07-11")]; // 29 min x 6.49 km, the lightest day
  near(small.score, 29 * 6.49, 1e-9); assert.strictEqual(small.level, 1);
  assert.strictEqual(cal.weeks, 26);
  assert.strictEqual(cal.lastWeek, Math.floor((dayOf("2015-11-24") + 3) / 7));
  assert.strictEqual(cal.firstWeek, cal.lastWeek - 25);
  assert.strictEqual((cal.lastWeek * 7 + 3) - (cal.firstWeek * 7 - 3) + 1, 26 * 7); // window = 26 whole Mon-Sun weeks
});

check("fmtPace formats minutes per kilometre as m:ss", () => {
  assert.strictEqual(RS.fmtPace(60 / 11.22), "5:21");
});

check("KPI3 zones: estimated run == independent truncated-normal integration", () => {
  const r = REAL.find(x => x.id === "324332045"); // hr_mean 161.58, hr_max 175 < 0.9 x 196 -> no high zone
  const m = ctx.metrics.find(x => x.id === r.id), e = rawZones[r.id];
  assert.strictEqual(m.zoneSource, "SummaryEstimatedZones");
  near(m.zones.low, e.low, 0.003, "low"); near(m.zones.mod, e.mod, 0.003, "mod"); near(m.zones.high, e.high, 0.003, "high");
  near(m.zones.mod, 0.679, 0.005); near(m.zones.high, 0, 1e-6);   // scipy truncated normal: 0.6789
  near(m.zones.low + m.zones.mod + m.zones.high, 1, 1e-9);
});

check("KPI3 zones: time-series run uses the series (time-weighted) and is labelled so", () => {
  const m = ctx.metrics.find(x => x.id === SERIES_ID), e = rawZones[SERIES_ID];
  assert.strictEqual(m.zoneSource, "TimeSeriesZones");
  near(m.zones.low, e.low, 1e-9); near(m.zones.mod, e.mod, 1e-9); near(m.zones.high, e.high, 1e-9);
  const noTs = ctxNoTs.metrics.find(x => x.id === SERIES_ID);
  assert.strictEqual(noTs.zoneSource, "SummaryEstimatedZones"); // same run falls back when no series is loaded
});

check("KPI3 TID: last-10-run aggregate + per-source split", () => {
  const t = RS.tidKpi(ctx.metrics);
  assert.strictEqual(t.all.runs, 10); assert.strictEqual(t.from, "2013-02-11"); assert.strictEqual(t.to, "2015-11-24");
  assert.strictEqual(t.series.runs, 1); assert.strictEqual(t.estimated.runs, 9);
  const tot = LAST10.reduce((a, r) => a + r.min, 0);
  ["low", "mod", "high"].forEach(z => near(t.all[z], LAST10.reduce((a, r) => a + r.min * rawZones[r.id][z], 0) / tot, 0.003, z));
  near(t.series.minutes, seriesRow.min, 1e-9);
  near(t.series.low, rawZones[SERIES_ID].low, 1e-9);
  const est = LAST10.filter(r => r.id !== SERIES_ID), et = est.reduce((a, r) => a + r.min, 0);
  near(t.estimated.low, est.reduce((a, r) => a + r.min * rawZones[r.id].low, 0) / et, 0.003);
  const card = RS.kpiCards(ctx, "Expert").find(c => c.id === "training_intensity_distribution");
  assert.ok(/Source time-series: 1 run/.test(card.lines[1]) && /Source summary estimate/.test(card.lines[2]));
  const cardNo = RS.kpiCards(ctxNoTs, "Expert").find(c => c.id === "training_intensity_distribution");
  assert.ok(/time-series file not loaded/.test(cardNo.lines[1]));
});

check("KPI4 coupling: beats/km, ascent/km, correlations, within-run r", () => {
  const k = RS.couplingKpi(ctx.metrics), last = ctx.metrics[N - 1];
  near(last.beatsPerKm, 167.25 * 60 / 11.22, 1e-9); near(last.beatsPerKm, 894.39, 0.01);
  near(last.ascentPerKm, 107.8 / 9.75, 1e-9);
  near(k.rHrSpeed, corr(REAL.map(r => r.hr), REAL.map(r => r.spd)), 1e-9);
  const bpk = REAL.map(r => r.hr * 60 / r.spd), apk = REAL.map(r => r.up / r.km);
  near(k.rCostAscent, corr(apk, bpk), 1e-9);
  assert.strictEqual(k.recent.length, 5);
  const s = seriesFor(SERIES_ID), m = ctx.metrics.find(x => x.id === SERIES_ID);
  near(m.seriesR, corr(s.map(p => p[1]), s.map(p => p[2])), 1e-9);
  // the series mean HR agrees with the summary column (basis for using summary means). Speed is not compared:
  // the series speed is a smoothed per-sample GPS speed, the summary speed is distance / duration.
  near(s.reduce((a, p) => a + p[1], 0) / s.length, seriesRow.hr, 0.05);
});

check("KPI5 periodized: weekly volume, acute/chronic per ISO week, trend", () => {
  const p = RS.periodizedKpi(ctx.metrics);
  assert.deepStrictEqual(p.weeks.map(w => +w.km.toFixed(2)), [0, 0, 0, 0, 0, 0, 10, 9.75]);
  assert.deepStrictEqual(p.weeks.map(w => w.label), WEEKS8);
  const last = p.weeks[7];
  near(last.acute, ld(weekBack(0)), 0.5);
  near(last.chronic, (ld(weekBack(0)) + ld(weekBack(1)) + ld(weekBack(2)) + ld(weekBack(3))) / 4, 0.5);
  near(last.ratio, last.acute / last.chronic, 1e-9);
  assert.deepStrictEqual(p.weeks.map(w => w.status), STATUS8);
  const w47 = p.weeks[6];
  near(w47.acute, ld("2015-W47"), 0.5);
  near(w47.intensity, ld("2015-W47") / 51.93, 0.003);
  near(p.kmPerWeekTrend, ols([0, 1, 2, 3, 4, 5, 6, 7], [0, 0, 0, 0, 0, 0, 10, 9.75]).b, 1e-9);
});

check("KPI6 strain: expected HR from earlier-run line, residuals, flags, drift", () => {
  const s = RS.strainKpi(ctx.metrics);
  assert.strictEqual(s.rows.length, 6); assert.strictEqual(s.baselineRuns, BASE); assert.strictEqual(s.model, "line");
  REAL.slice(BASE).forEach((r, i) => {
    const e = FIT.a + FIT.b * r.spd;
    near(s.rows[i].expected, e, 1e-9); near(s.rows[i].resid, r.hr - e, 1e-9);
    assert.strictEqual(s.rows[i].flag, r.hr - e >= 5);
  });
  assert.strictEqual(s.flagged, FLAGGED.length);
  const row = s.rows.find(r => r.m.id === SERIES_ID);
  const ser = seriesFor(SERIES_ID), mid = (ser[0][0] + ser[ser.length - 1][0]) / 2;
  const half = f => { let h = 0, v = 0, w = 0; for (let i = 0; i < ser.length - 1; i++) if (f(ser[i][0])) { const d = ser[i + 1][0] - ser[i][0]; h += ser[i][1] * d; v += ser[i][2] * d; w += d; } return h / v; };
  near(row.m.drift, (half(t => t >= mid) / half(t => t < mid) - 1) * 100, 1e-6);
  assert.strictEqual(s.rows.filter(r => r.m.drift !== null).length, 1); // only the series run has drift
});

check("Triples: emitted predicates/individuals all exist in site/ontology.ttl; KPIs are not ontology terms", () => {
  const ttl = fs.readFileSync(path.join(ROOT, "site/ontology.ttl"), "utf8");
  const preds = new Set(), objs = new Set();
  const collect = t => { preds.add(t.p); if (typeof t.o === "string" && t.o.indexOf("endo:") === 0 && !/^endo:(Athlete|Workout)_/.test(t.o)) objs.add(t.o); };
  ctx.runs.forEach(r => RS.sessionTriples(r).forEach(collect));
  ["startDate", "distanceKm", "durationMinutes", "hrMean", "speedMean", "runFocus"]
    .forEach(p => { assert.ok(preds.has(p), p + " emitted"); });
  // the triples use the prefix endo: for the ontology's default namespace ":"
  preds.forEach(p => { if (p !== "rdf:type") assert.ok(new RegExp("^:" + p + " a ", "m").test(ttl), "ontology has :" + p); });
  objs.forEach(o => assert.ok(new RegExp("^:" + o.slice(5) + " a ", "m").test(ttl), "ontology has :" + o.slice(5)));
  assert.ok(objs.has("endo:Continuous") && objs.has("endo:StopAndGo"), "both run focus individuals used");
  // The ontology models the dataset (A4 data dictionary), not the dashboard's display values.
  ["ZoneSource", "zoneSource", "lowZoneShare", "trainingLoad", "beatsPerKm", "paceMinPerKm", "hrDriftPct"]
    .forEach(t => assert.ok(!new RegExp("^:" + t + " ", "m").test(ttl), "no KPI term :" + t));
  assert.strictEqual(RS.metricTriples, undefined, "KPIs are no longer emitted as triples");
});

check("Wording: Beginner plain vs Expert compact; same runner, different text", () => {
  const b = RS.kpiCards(ctx, "Beginner"), e = RS.kpiCards(ctx, "Expert");
  assert.deepStrictEqual(b, [], "Basic view has no KPI cards");
  assert.deepStrictEqual(e.map(c => c.id), ["cardiovascular_cost", "training_intensity_distribution",
    "periodized_load_progression", "physiological_strain_and_fatigue_indicators"]);
  assert.ok(/^TID /.test(e.find(c => c.id === "training_intensity_distribution").lines[0]));
});

check("Run summary: run focus from the run_focus column, no workout type", () => {
  const row = rows.find(r => r.workout_id === SERIES_ID);
  assert.strictEqual(row.run_focus, "Stop-and-go");
  assert.ok(!("workout_type" in row));
  const t = RS.rowToTriples(row);
  assert.strictEqual(t.find(x => x.p === "rdf:type").o, "endo:RunningWorkout");
  assert.strictEqual(t.find(x => x.p === "runFocus").o, "endo:StopAndGo");
  assert.ok(/^You ran 10 km in 52 minutes\. Your heart rate stayed around 169 /.test(RS.buildSummary(t, "Beginner")));
  assert.ok(/stop-and-go run/.test(RS.buildSummary(t, "Beginner")));
  assert.strictEqual(RS.buildSummary(t, "Expert"), RS.buildSummary(t, "Beginner"), "both modes share the plain last-run sentence");
  assert.strictEqual(RS.runInfo(t).label, "stop-and-go");
  const idx = RS.buildIndex(rows.filter(r => r.user_id === UID));
  assert.strictEqual(RS.searchIndex(idx, "stop-and-go", 50).total, 7); // 7 of the 22 runs are stop-and-go
});

check("Visual data: stats/zones/bars match the KPI values", () => {
  const e = RS.kpiCards(ctx, "Expert"), by = id => e.find(c => c.id === id);
  // TID: the three zone stats add up to 100 % (whole percents) and the card carries the weekly chart.
  const tidK = by("training_intensity_distribution");
  assert.strictEqual(tidK.stats.length, 3);
  near(tidK.stats.reduce((a, st) => a + parseFloat(st.value), 0), 100, 1.01);
  assert.strictEqual(tidK.weekZones.weeks.length, 8);
  const cost = by("cardiovascular_cost"), cl = cost.costLine.points;
  assert.ok(cl.length >= 3 && cl.length <= 12, "cost line: up to 12 recent runs");
  near(cl[cl.length - 1].value, 167.25 * 60 / 11.22, 1e-9); // chronological: latest run last
  assert.ok(cost.costLine.median > 0);
  const p = by("periodized_load_progression").bars.items;
  assert.deepStrictEqual(p.map(i => i.label), WEEKS8.map(l => l.slice(5)));
  const clsOf = st => st === "balanced" ? "good" : st === "n/a" ? "mute" : st === "high" ? "bad" : "warn";
  assert.deepStrictEqual(p.map(i => i.cls), STATUS8.map(clsOf));
  assert.deepStrictEqual(STATUS8, ["n/a", "n/a", "n/a", "n/a", "n/a", "n/a", "high", "high"]); // two runs after 16 months off
  assert.strictEqual(by("physiological_strain_and_fatigue_indicators").bars.items.filter(i => i.cls === "bad").length, FLAGGED.length);
  assert.ok(e.slice(0, 4).every(c => c.collapse <= 1 && c.stats.length >= 2));
});

check("Chart 4 data: weekly zone shares (minute-weighted) + zone source per ISO week", () => {
  const wz = RS.weeklyZonesKpi(ctx.metrics);
  assert.deepStrictEqual(wz.weeks.map(w => w.label), WEEKS8);
  assert.deepStrictEqual(wz.weeks.map(w => w.runs), [0, 0, 0, 0, 0, 0, 1, 1]);
  assert.deepStrictEqual(wz.weeks.map(w => w.source), ["rest", "rest", "rest", "rest", "rest", "rest", "time-series", "estimate"]);
  const inW = l => REAL.filter(r => isoLabel(r.date) === l);
  wz.weeks.filter(w => w.runs).forEach(w => {
    const rs = inW(w.label), tot = rs.reduce((a, r) => a + r.min, 0);
    ["low", "mod", "high"].forEach(z => near(w[z], rs.reduce((a, r) => a + r.min * rawZones[r.id][z], 0) / tot, 0.003, w.label + " " + z));
    near(w.low + w.mod + w.high, 1, 1e-9);
  });
  near(wz.target, 0.8, 1e-12);
  const card = RS.kpiCards(ctx, "Expert").find(c => c.id === "training_intensity_distribution");
  assert.ok(!card.wide && card.weekZones.weeks.length === 8, "TID sits beside the cost card, 50/50");
});

check("Chart 6 data: every run a point; latest 6 judged against the earlier-run line", () => {
  const s = RS.strainKpi(ctx.metrics), sc = RS.strainScatter(ctx.metrics, s);
  assert.strictEqual(sc.points.length, N);
  assert.strictEqual(sc.points.filter(p => p.group === "latest").length, 6);
  assert.strictEqual(sc.points.filter(p => p.flag).length, s.flagged);
  sc.points.forEach((p, i) => { near(p.expected, FIT.a + FIT.b * REAL[i].spd, 1e-9); near(p.resid, REAL[i].hr - p.expected, 1e-9); });
  assert.deepStrictEqual(sc.points.filter(p => p.flag).map(p => p.date), FLAGGED);
  assert.deepStrictEqual(FLAGGED, []); // largest residual among the latest 6 is +3.6 bpm (2014-06-26)
});

check("Reasoning popups: every card has text + sources; every source key is in site/sources.bib once", () => {
  const bib = fs.readFileSync(path.join(ROOT, "site/sources.bib"), "utf8");
  const keys = [...bib.matchAll(/^@\w+\s*\{\s*([^,\s]+)\s*,/gm)].map(m => m[1]);
  assert.strictEqual(new Set(keys.map(k => k.toLowerCase())).size, keys.length, "no duplicate bib keys (case-insensitive)");
  Object.keys(RS.SOURCES).forEach(k => assert.ok(keys.includes(k), "bib has " + k));
  ["Beginner", "Expert"].forEach(mode => RS.kpiCards(ctx, mode).forEach(c => {
    assert.ok(c.reason && c.reason.why.length >= 1 && c.reason.sources.length >= 1, c.id + " has reasoning");
    c.reason.sources.forEach(k => assert.ok(RS.SOURCES[k], c.id + " source " + k + " is known"));
  }));
  let depth = 0; for (const ch of bib.replace(/^%.*$/gm, "")) { if (ch === "{") depth++; else if (ch === "}") depth--; assert.ok(depth >= 0); }
  assert.strictEqual(depth, 0, "balanced braces in sources.bib");
});

// ============================ Part B: dashboard script with DOM stub ============================
class El {
  constructor(tag, attrs) {
    this.tag = tag; this.attrs = attrs || {}; this.children = []; this.listeners = {};
    this.dataset = {}; this.style = {}; this.title = ""; this._text = ""; this.value = ""; this.className = this.attrs.class || "";
    this.hidden = "hidden" in this.attrs;
    this._cls = new Set((this.attrs.class || "").split(/\s+/).filter(Boolean));
    Object.keys(this.attrs).forEach(k => { if (k.indexOf("data-") === 0) this.dataset[k.slice(5).replace(/-(.)/g, (_, c) => c.toUpperCase())] = this.attrs[k]; });
    const self = this;
    this.classList = {
      add: c => self._cls.add(c), remove: c => self._cls.delete(c), contains: c => self._cls.has(c),
      toggle: (c, on) => { if (on === undefined ? !self._cls.has(c) : on) self._cls.add(c); else self._cls.delete(c); }
    };
  }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(""); }
  appendChild(c) { this.children.push(c); return c; }
  prepend(c) { this.children.unshift(c); }
  addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
  focus() {}
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === "class") { this.className = String(v); this._cls = new Set(String(v).split(/\s+/).filter(Boolean)); } }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  closest(sel) {
    if (sel === "button[data-mode]") return this.tag === "button" && this.dataset.mode ? this : null;
    if (sel === "a[data-section]") return this.tag === "a" && this.dataset.section ? this : null;
    return null;
  }
  click() { (this.listeners.click || []).forEach(f => f({ target: this, preventDefault() {} })); }
}
function makeDom(html) {
  const byId = {}, all = [];
  const re = /<(\w+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*>/g;
  let m;
  while ((m = re.exec(html))) {
    const attrs = {};
    (m[2].match(/[\w-]+(?:="[^"]*")?/g) || []).forEach(a => { const i = a.indexOf("="); attrs[i < 0 ? a : a.slice(0, i)] = i < 0 ? "" : a.slice(i + 2, -1); });
    const el = new El(m[1].toLowerCase(), attrs); all.push(el);
    if (attrs.id) byId[attrs.id] = el;
  }
  const doc = {
    getElementById: id => byId[id],
    createElement: t => new El(t),
    createElementNS: (ns, t) => new El(t),
    createTextNode: s => { const e = new El("#text"); e._text = String(s); return e; },
    querySelectorAll: sel => {
      if (sel === ".role-card") return all.filter(e => e._cls.has("role-card"));
      if (sel === "#runner-mode-toggle button") return all.filter(e => e.tag === "button" && e.dataset.mode);
      if (sel === "#main-nav a") return all.filter(e => e.tag === "a" && e.dataset.section);
      return [];
    }
  };
  return { doc, byId, all };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function settle(env, ms) { await sleep(ms || 400); }

function bootDashboard(store) {
  const html = fs.readFileSync(path.join(ROOT, "site/index.html"), "utf8");
  const script = html.split(/<script>/)[1].split(/<\/script>/)[0];
  const dom = makeDom(html);
  const ls = { _s: Object.assign({}, store || {}), getItem(k) { return k in this._s ? this._s[k] : null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } };
  const fetchLog = [];
  const fetchStub = url => { fetchLog.push(url); const f = path.join(ROOT, "site", url); return fs.existsSync(f) ? Promise.resolve({ ok: true, text: () => Promise.resolve(fs.readFileSync(f, "utf8")) }) : Promise.resolve({ ok: false, status: 404 }); };
  new Function("document", "localStorage", "fetch", "RunSummary", script)(dom.doc, ls, fetchStub, RS);
  return { dom, ls, fetchLog };
}
// The real handler sits on the toggle container and reads e.target (event bubbling), so dispatch there.
function clickMode(env, mode) {
  const btn = env.dom.all.find(e => e.tag === "button" && e.dataset.mode === mode);
  env.dom.byId["runner-mode-toggle"].listeners.click.forEach(f => f({ target: btn }));
}
// All elements below a node (document order) with a given tag / class.
function findAll(node, pred, out) { out = out || []; node.children.forEach(c => { if (pred(c)) out.push(c); findAll(c, pred, out); }); return out; }
const liTexts = card => findAll(card, e => e.tag === "li").map(li => li.textContent);
const kpiCard = (env, id) => env.dom.byId["kpi-cards"].children.find(c => c.dataset.kpi === id);
const cardIds = env => (env.dom.byId["kpi-cards"] ? env.dom.byId["kpi-cards"].children : []).map(c => c.dataset.kpi); // Basic view draws no cards

check("Interval tag data: workouts.csv 'interval' column is 0/1 and matches Analysis/labeling_interval/RunTags.csv", () => {
  const rows = RS.parseCsv(wText);
  assert.ok(rows.every(r => r.interval === "0" || r.interval === "1"), "interval is 0 or 1 on every run");
  const tags = {};
  fs.readFileSync(path.join(ROOT, "Analysis/labeling_interval/RunTags.csv"), "utf8").split(/\r?\n/).slice(1).forEach(l => {
    if (!l) return; const c = l.split(","); tags[c[0]] = c[12] === "True"; // column 12 = is_interval
  });
  assert.ok(rows.every(r => (r.interval === "1") === !!tags[r.workout_id]), "same flag as RunTags.csv");
  assert.strictEqual(rows.filter(r => r.interval === "1").length, 6321);
});

(async function partB() {
  // Pin the random history pick to runner UID so the dashboard assertions stay deterministic.
  const allRows = RS.parseCsv(fs.readFileSync(path.join(ROOT, "site/data/workouts.csv"), "utf8"));
  const uidIdx = allRows.findIndex(r => String(r.user_id) === UID);
  const realRandom = Math.random;
  Math.random = () => (uidIdx + 0.5) / allRows.length;
  let env = bootDashboard({ runtracker_session: JSON.stringify({ role: "Beginner runner" }) });
  await settle();
  check("dashboard Beginner runner: KPI panel visible, no KPI cards, no timeseries fetch", () => {
    assert.strictEqual(env.dom.byId["kpi-panel"].hidden, false);
    assert.deepStrictEqual(cardIds(env), []);
    assert.ok(!env.fetchLog.some(u => /timeseries/.test(u)));
    const who = env.dom.byId["whoami"].textContent.match(/ID (\d+)/);
    assert.ok(who && env.dom.byId["kpi-meta"].textContent.indexOf("Runner " + who[1] + ":") === 0, "KPI runner == run-history runner");
    assert.strictEqual(who[1], UID, "pinned history runner");
    assert.ok(env.dom.byId["kpi-meta"].textContent.indexOf("Runner 3083777: 22 runs from 2011-12-10 to 2015-11-24") === 0);
    assert.ok(/real start dates/.test(env.dom.byId["kpi-meta"].textContent));
  });

  check("Activities list: Interval tag next to the run focus chip exactly on interval runs", () => {
    const own = allRows.filter(r => String(r.user_id) === UID), ids = new Set(own.filter(r => r.interval === "1").map(r => r.workout_id));
    const items = findAll(env.dom.byId["run-history-list"], e => (e.className || "") === "run-item");
    assert.strictEqual(items.length, 10);
    items.forEach(li => {
      const tag = findAll(li, e => /chip--interval/.test(e.className || ""));
      assert.ok(tag.length <= 1);
      assert.strictEqual(tag.length === 1, /interval session/.test(li.getAttribute("aria-label")), "tag and screen-reader label agree");
      if (tag.length) assert.strictEqual(tag[0].textContent, "Interval");
    });
    assert.ok(ids.size > 0 || items.every(li => !/interval session/.test(li.getAttribute("aria-label"))));
  });

  check("streak calendar card: visible, 26 columns x 7 day cells with level classes and tooltips", () => {
    const card = env.dom.byId["streak-card"];
    assert.strictEqual(card.hidden, false);
    const grid = findAll(card, e => (e.className || "").split(" ").indexOf("streak-grid") >= 0)[0];
    assert.strictEqual(grid.children.length, 26 * 7);
    assert.ok(grid.children.every(c => /^streak-cell streak-[0-4]$/.test(c.className)));
    assert.ok(grid.children.some(c => /streak-[1-4]$/.test(c.className)), "days with runs are shaded (level math itself is checked in part A)");
    assert.ok(grid.children.every(c => c.getAttribute("aria-label").length > 0));
  });

  clickMode(env, "Expert");
  await settle(600);
  check("toggle to Expert re-renders: 4 expert KPI cards, timeseries fetched, same runner", () => {
    assert.deepStrictEqual(cardIds(env), ["cardiovascular_cost", "training_intensity_distribution",
      "periodized_load_progression", "physiological_strain_and_fatigue_indicators"]);
    assert.ok(env.fetchLog.some(u => /timeseries/.test(u)));
    assert.ok(env.dom.byId["kpi-meta"].textContent.indexOf("Runner 3083777") === 0);
    const tid = liTexts(kpiCard(env, "training_intensity_distribution"));
    assert.ok(/Source time-series: 1 run/.test(tid[1]), tid[1]);
  });

  check("Advanced overview: no Basic cards; efficiency comparison, no calendar, run-focus or weekly-km cards", () => {
    const byId = env.dom.byId;
    assert.strictEqual(byId["weekly-km-card"].hidden, true, "weekly km is Basic-only");
    assert.strictEqual(byId["mix-row"].hidden, true, "run focus moved next to the calendar");
    const cmp = byId["last-run-compare"];
    assert.strictEqual(cmp.hidden, false);
    assert.ok(/Compared with your averages/.test(cmp.textContent), cmp.textContent.slice(0, 80));
    assert.ok(/Beats \/ km/.test(cmp.textContent) && /Climb \/ km/.test(cmp.textContent));
    assert.strictEqual(byId["basic-zones"].hidden, true, "the zone bar is Basic-only");
    assert.ok(!/weekly average/.test(cmp.textContent), "no Basic weekly-average rows");
    assert.strictEqual(byId["calendar-row"].hidden, true, "Advanced has no calendar / weekly-km row");
    assert.strictEqual(byId["streak-card"].hidden, true);
    assert.strictEqual(byId["last-run-stats"].hidden, true, "Advanced shows the comparison instead of the figures row");
  });

  check("rendered Expert cards: stat chips, weekly zone chart, bar rows with widths, details block", () => {
    const has = (n, c) => findAll(n, e => (e.className || "").split(" ").indexOf(c) >= 0);
    const tidC = kpiCard(env, "training_intensity_distribution"), costC = kpiCard(env, "cardiovascular_cost"),
      loadC = kpiCard(env, "periodized_load_progression"), strainC = kpiCard(env, "physiological_strain_and_fatigue_indicators");
    assert.strictEqual(has(tidC, "kpi-stat").length, 3);
    assert.strictEqual(has(tidC, "zonebar").length, 0, "weekly chart replaced the per-source zone bars");
    const costDots = findAll(costC, e => /(^| )dot( |$)/.test((e.getAttribute && e.getAttribute("class")) || "")); assert.ok(costDots.length >= 3 && costDots.length <= 12, "cost line: one dot per recent run");
    assert.ok(/beats ?\/ ?km/i.test(costC.textContent), costC.textContent.slice(0, 120));
    has(loadC, "bar-fill").forEach(f => assert.ok(parseFloat(f.style.width) >= 0 && parseFloat(f.style.width) <= 100));
    assert.strictEqual(findAll(strainC, e => e.tag === "details" && e.className !== "chart-table").length, 1); // + the chart's own "Table view"
    assert.strictEqual(findAll(strainC, e => e.tag === "li").filter(li => /FLAG/.test(li.textContent)).length, FLAGGED.length); // none flagged
  });

  check("rendered charts: weekly zone columns + 80 % line, scatter with one dot per run, tooltips, table views", () => {
    const cards = env.dom.byId["kpi-cards"].children, cls = (n, c) => findAll(n, e => (e.getAttribute && (e.getAttribute("class") || "").split(" ").indexOf(c) >= 0) || (e.className || "").split(" ").indexOf(c) >= 0);
    const tid = kpiCard(env, "training_intensity_distribution"), strain = kpiCard(env, "physiological_strain_and_fatigue_indicators");
    assert.ok(!/kpi-card--wide/.test(tid.className) && /kpi-card--wide/.test(strain.className), "TID half width, strain full width");
    assert.strictEqual(findAll(tid, e => e.tag === "svg").length, 1);
    assert.strictEqual(cls(tid, "ref").length, 1, "one 80 % reference line");
    assert.strictEqual(cls(tid, "hit").length, 2, "one hover target per active week");
    assert.ok(cls(tid, "seg-low").length >= 2);
    assert.strictEqual(cls(strain, "dot").filter(e => e.tag === "circle").length, N, "one dot per run");
    assert.strictEqual(cls(strain, "dot--flag").filter(e => e.tag === "circle").length, FLAGGED.length);
    assert.strictEqual(cls(strain, "trend").length, 1);
    const hit = cls(strain, "hit")[0];
    hit.listeners.focus[0]();
    const tip = cls(strain, "chart-tip")[0];
    assert.strictEqual(tip.hidden, false); assert.ok(/HR \d+ bpm at/.test(tip.textContent));
    hit.listeners.blur[0]();
    assert.strictEqual(tip.hidden, true);
    assert.strictEqual(findAll(tid, e => e.tag === "table").length, 1);
    assert.strictEqual(findAll(strain, e => e.tag === "tr").length, N + 1, "header + one row per run");
  });

  check("'Why this?' button on every card opens the reasoning dialog with sources", () => {
    const cards = env.dom.byId["kpi-cards"].children;
    cards.forEach(c => assert.strictEqual(findAll(c, e => e.className === "btn-why").length, 1, c.dataset.kpi));
    findAll(kpiCard(env, "training_intensity_distribution"), e => e.className === "btn-why")[0].click();
    const dlg = env.dom.byId["why-dialog"], body = env.dom.byId["why-body"];
    assert.strictEqual(dlg.getAttribute("open"), "");
    assert.ok(/Seiler \(2010\)/.test(body.textContent) && /Kenneally/.test(body.textContent));
    env.dom.byId["why-close"].click();
    assert.strictEqual(dlg.getAttribute("open"), null);
  });

  clickMode(env, "Beginner");
  await settle();
  check("toggle back to Beginner restores beginner cards", () => {
    assert.deepStrictEqual(cardIds(env), []);
    assert.strictEqual(env.dom.byId["weekly-km-card"].hidden, false);
    assert.strictEqual(env.dom.byId["mix-row"].hidden, false);
    assert.strictEqual(env.dom.byId["last-run-compare"].hidden, true, "Advanced comparison gone");
    assert.strictEqual(env.dom.byId["basic-zones"].hidden, false);
    assert.ok(/This run/.test(env.dom.byId["basic-zones"].textContent) && /Your average/.test(env.dom.byId["basic-zones"].textContent));
    assert.ok(/Run calendar/.test(env.dom.byId["streak-card"].textContent));
  });

  const navTo = section => {
    const a = env.dom.all.find(e => e.tag === "a" && e.dataset.section === section);
    env.dom.byId["main-nav"].listeners.click.forEach(f => f({ target: a, preventDefault() {} }));
  };
  navTo("history");
  check("sidebar 'Run history' section: history shown, last run + KPIs hidden", () => {
    assert.strictEqual(env.dom.byId["run-history"].hidden, false);
    assert.strictEqual(env.dom.byId["kpi-panel"].hidden, true);
    assert.strictEqual(env.dom.byId["random-run-summary"].hidden, true);
  });
  navTo("dashboard");
  check("sidebar 'Dashboard' section: last run + KPIs back, history hidden", () => {
    assert.strictEqual(env.dom.byId["run-history"].hidden, true);
    assert.strictEqual(env.dom.byId["kpi-panel"].hidden, false);
    assert.strictEqual(env.dom.byId["random-run-summary"].hidden, false);
  });

  env.dom.byId["logout-link"].click();
  check("logout hides the KPI panel", () => assert.strictEqual(env.dom.byId["kpi-panel"].hidden, true));

  const coach = bootDashboard({ runtracker_session: JSON.stringify({ role: "Coach" }) });
  await settle(200);
  check("Coach: KPI panel stays hidden and no data is fetched", () => {
    assert.strictEqual(coach.dom.byId["kpi-panel"].hidden, true);
    assert.strictEqual(coach.fetchLog.length, 0);
  });

  const adv = bootDashboard({ runtracker_session: JSON.stringify({ role: "Advanced runner" }) });
  await settle(900);
  check("Advanced runner starts in Expert mode: expert cards for the history runner", () => {
    assert.deepStrictEqual(cardIds(adv), ["cardiovascular_cost", "training_intensity_distribution",
      "periodized_load_progression", "physiological_strain_and_fatigue_indicators"]);
  });

  Math.random = realRandom;
  console.log("\n" + passed + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
})();
