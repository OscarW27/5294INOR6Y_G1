// Checks for the professional workspace (site/professional.js). Run from the repo root:  node tests/pro_checks.js
// Weekly km, the heart-rate baseline and its flags are recomputed here from the REAL workouts.csv rows with
// separate code (own calendar maths and own least squares), not with professional.js or summary.js.
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const ROOT = path.resolve(__dirname, "..");
const RS = require(path.join(ROOT, "site", "summary.js"));
const PW = require(path.join(ROOT, "site", "professional.js"));

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log("ok   - " + name); }
  catch (e) { failed++; console.log("FAIL - " + name + "\n       " + e.message); }
}
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, (msg || "") + " expected " + b + " got " + a);

const rows = RS.parseCsv(fs.readFileSync(path.join(ROOT, "site/data/workouts.csv"), "utf8"));
const users = RS.parseCsv(fs.readFileSync(path.join(ROOT, "site/data/users.csv"), "utf8"));
const ts = RS.parseTimeseries(fs.readFileSync(path.join(ROOT, "site/data/timeseries.csv"), "utf8"));
const coach = PW.buildModels(rows, "Coach", ts, users);
const medical = PW.buildModels(rows, "Medical professional", ts, users);

// ---------- independent helpers ----------
const DAY = 86400000;
const utc = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const END = utc("2016-01-01");                 // Friday; its ISO week runs Mon 28 Dec 2015 .. Sun 3 Jan 2016
const WIN_START = utc("2015-10-12");           // Monday, 12 ISO weeks before
const BASE_START = WIN_START - 26 * 7 * DAY;   // 26 weeks before the window
function ols(xs, ys) {
  const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  return { b: sxy / sxx, a: my - (sxy / sxx) * mx };
}
function rawRuns(uid) {
  return rows.filter(r => r.user_id === uid && +r.duration_min > 0 && +r.speed_mean > 0 && +r.hr_mean > 0 && r.distance_km !== "")
    .map(r => ({ id: r.workout_id, t: utc(r.start_date), km: +r.distance_km, hr: +r.hr_mean, spd: +r.speed_mean }))
    .filter(r => r.t <= END);
}

check("window and data end: 12 ISO weeks from Mon 12 Oct 2015 up to 1 Jan 2016", () => {
  assert.strictEqual(PW.END_DAY * DAY, END);
  assert.strictEqual(PW.WINDOW_START * DAY, WIN_START);
  assert.strictEqual(new Date(WIN_START).getUTCDay(), 1, "window starts on a Monday");
  const maxDate = rows.reduce((m, r) => (r.start_date > m ? r.start_date : m), "");
  assert.strictEqual(maxDate, PW.DATA_END, "DATA_END is the last start date in workouts.csv");
});

check("roster: 15 coach athletes (2 groups), 12 physician athletes (2 groups), all real clustered runners", () => {
  assert.strictEqual(coach.length, 15);
  assert.strictEqual(medical.length, 12);
  const ids = coach.concat(medical).map(m => m.id);
  assert.strictEqual(new Set(ids).size, ids.length, "no athlete in two rosters");
  ids.forEach(id => {
    const u = users.find(r => r.user_id === id);
    assert.ok(u && u.running_pattern, id + " is in users.csv with a running pattern");
    assert.ok(rawRuns(id).filter(r => r.t >= WIN_START).length >= 6, id + " has >= 6 runs in the window");
  });
  assert.deepStrictEqual(PW.GROUPS.Coach.map(g => g.athletes.length), [6, 9]);
  ["beginners", "club"].forEach(g => assert.ok(coach.filter(m => m.groupId === g).length > 0));
  // Coach groups follow the k-means running pattern.
  coach.filter(m => m.groupId === "beginners").forEach(m => assert.strictEqual(m.pattern, "Fast starter / developing"));
  coach.filter(m => m.groupId === "club").forEach(m => assert.strictEqual(m.pattern, "Efficient & consistent"));
});

["4146688", "12753836", "1675394"].forEach(uid => {
  const m = coach.concat(medical).find(x => x.id === uid), raw = rawRuns(uid);
  check("athlete " + uid + ": weekly km per window week match the raw rows", () => {
    assert.strictEqual(m.weeks.length, 12);
    m.weeks.forEach((w, i) => {
      const from = WIN_START + i * 7 * DAY, to = from + 7 * DAY;
      const mine = raw.filter(r => r.t >= from && r.t < to);
      assert.strictEqual(w.runs, mine.length, "runs in week " + i);
      near(w.km, mine.reduce((s, r) => s + r.km, 0), 1e-9, "km in week " + i);
      assert.strictEqual(w.monday * DAY, from, "week " + i + " starts on its Monday");
    });
  });
  check("athlete " + uid + ": HR baseline = own OLS over the 26 weeks before the window; flags = window runs >= +5 bpm", () => {
    const base = raw.filter(r => r.t >= BASE_START && r.t < WIN_START);
    assert.ok(base.length >= 5, "enough baseline runs for this check");
    assert.strictEqual(m.baseline.scope, "recent");
    assert.strictEqual(m.baseline.runs, base.length);
    const f = ols(base.map(r => r.spd), base.map(r => r.hr));
    near(m.baseline.fit.a, f.a, 1e-6); near(m.baseline.fit.b, f.b, 1e-6);
    const flagged = raw.filter(r => r.t >= WIN_START && r.hr - (f.a + f.b * r.spd) >= 5).map(r => r.id).sort();
    assert.deepStrictEqual(m.metrics.filter(x => x.flag).map(x => x.id).sort(), flagged);
    assert.ok(m.metrics.filter(x => !x.inWindow).every(x => !x.flag), "runs before the window are never flagged");
    const recentFlags = raw.filter(r => r.t > END - 28 * DAY && r.hr - (f.a + f.b * r.spd) >= 5).length;
    assert.strictEqual(m.recent.flags, recentFlags);
  });
  check("athlete " + uid + ": last-28-day figures and the 7/28-day load ratio", () => {
    const recent = raw.filter(r => r.t > END - 28 * DAY);
    assert.strictEqual(m.recent.runs, recent.length);
    near(m.recent.kmPerWeek, recent.reduce((s, r) => s + r.km, 0) / 4, 1e-9);
    const load = days => m.metrics.filter(x => x.day * DAY > END - days * DAY).reduce((s, x) => s + x.load, 0);
    const ratio = load(28) > 0 ? load(7) / (load(28) / 4) : null;
    if (ratio === null) assert.strictEqual(m.acwr.ratio, null); else near(m.acwr.ratio, ratio, 1e-9);
    assert.strictEqual(m.acwr.status, ratio === null ? "n/a" : ratio < 0.8 ? "low" : ratio > 1.3 ? "high" : "balanced");
    const last = raw.reduce((a, r) => Math.max(a, r.t), 0);
    assert.strictEqual(m.daysSince, Math.round((END - last) / DAY));
  });
});

check("group summary = sums over the athletes; filters by group / goal / status", () => {
  const s = PW.groupSummary(coach);
  assert.strictEqual(s.athletes, 15);
  assert.strictEqual(s.runs, coach.reduce((a, m) => a + m.recent.runs, 0));
  assert.strictEqual(s.flags, coach.reduce((a, m) => a + m.recent.flags, 0));
  assert.strictEqual(s.spikes, coach.filter(m => m.acwr.status === "high").length);
  near(s.kmPerAthleteWeek, coach.reduce((a, m) => a + m.recent.km, 0) / 15 / 4, 1e-9);
  assert.strictEqual(PW.filterModels(coach, { group: "beginners" }).length, 6);
  const inj = PW.filterModels(medical, { group: "return", status: "Returning from injury" });
  assert.ok(inj.length > 0 && inj.every(m => m.groupId === "return" && m.status === "Returning from injury"));
  assert.strictEqual(PW.filterModels(coach, { goal: "Marathon" }).length, coach.filter(m => m.goal === "Marathon").length);
});

check("needs attention: only athletes with a signal; physician sees HR flags first, coach missed training first", () => {
  const med = PW.attentionList(medical, "Medical professional"), co = PW.attentionList(coach, "Coach");
  assert.ok(med.every(it => it.model.signals.length) && co.every(it => it.model.signals.length));
  assert.strictEqual(med.length, medical.filter(m => m.signals.length).length);
  const firstNonHr = med.findIndex(it => !it.model.signals.some(s => s.kind === "hr"));
  assert.ok(firstNonHr === -1 || med.slice(firstNonHr).every(it => !it.model.signals.some(s => s.kind === "hr")), "HR-flagged athletes first");
  const firstNoGap = co.findIndex(it => !it.model.signals.some(s => s.kind === "gap"));
  assert.ok(firstNoGap > 0, "the coach list starts with athletes who stopped running");
  assert.ok(co.slice(firstNoGap).every(it => !it.model.signals.some(s => s.kind === "gap")));
  co.concat(med).forEach(it => it.model.signals.forEach(s => {
    if (s.kind === "gap") assert.ok(it.model.daysSince >= 10);
    if (s.kind === "load") assert.ok(it.model.acwr.ratio > 1.3);
    if (s.kind === "hr") assert.ok(it.model.recent.flags > 0);
  }));
});

check("activity collection: period, flags-only and time-series filters; newest first", () => {
  const all = PW.activityRows(coach, { period: "all", show: "all" });
  assert.strictEqual(all.length, coach.reduce((a, m) => a + m.metrics.length, 0));
  for (let i = 1; i < all.length; i++) assert.ok(all[i - 1].m.day >= all[i].m.day);
  assert.strictEqual(PW.activityRows(coach, { period: "4w", show: "all" }).length, coach.reduce((a, m) => a + m.recent.runs, 0));
  const flagged = PW.activityRows(coach, { period: "12w", show: "flagged" });
  assert.ok(flagged.length > 0 && flagged.every(r => r.m.flag && r.m.inWindow));
  const series = PW.activityRows(coach.concat(medical), { period: "all", show: "series" });
  assert.ok(series.length > 0 && series.every(r => ts[r.m.id] && ts[r.m.id].length >= 2), "every 'time series' run has a series");
  assert.ok(PW.GROUPS.Coach.concat(PW.GROUPS["Medical professional"]).every(g =>
    series.some(r => r.model.groupId === g.id)), "every group has at least one run with a time series");
  const one = PW.activityRows(coach, { athlete: "1675394", period: "all", show: "all" });
  assert.ok(one.every(r => r.model.id === "1675394"));
});

check("splits: synthetic run, 10 min at 12 km/h then 10 min at 10 km/h", () => {
  const s = [];
  for (let t = 0; t <= 20 + 1e-9; t += 0.5) s.push([t, t < 10 ? 150 : 160, t < 10 ? 12 : 10, 0]);
  const sp = PW.splitsOf(s);
  near(sp.totalKm, 2 + 10 / 6, 1e-9);
  assert.strictEqual(sp.kms.length, 4);
  near(sp.kms[0].pace, 5, 1e-9); near(sp.kms[1].pace, 5, 1e-9); near(sp.kms[2].pace, 6, 1e-9);
  assert.ok(sp.kms[3].partial); near(sp.kms[3].dist, 2 / 3, 1e-9); near(sp.kms[3].pace, 6, 1e-9);
  near(sp.kms[0].hr, 150, 1e-9); near(sp.kms[2].hr, 160, 1e-9);
  const half = (2 + 10 / 6) / 2;                                   // 1.8333 km
  near(sp.halves[0].pace, 5, 1e-9);                               // all at 12 km/h
  near(sp.halves[1].pace, ((2 - half) * 5 + (10 / 6) * 6) / half, 1e-9);
});

check("binSeries: time bins average every field; a real trace gives about the requested number of bins", () => {
  const s = [];
  for (let t = 0; t < 20; t += 0.5) s.push([t, t < 10 ? 150 : 160, t < 10 ? 12 : 10, t]);
  const b = PW.binSeries(s, 4);
  assert.strictEqual(b.length, 4);
  near(b[0][1], 150, 1e-9); near(b[3][1], 160, 1e-9);
  near(b[0][2], 12, 1e-9); near(b[3][2], 10, 1e-9);
  b.forEach(q => near(q[0], q[3], 1e-9));                         // time and altitude (= t) average alike
  const real = ts[PW.activityRows(coach.concat(medical), { period: "all", show: "series" })[0].m.id];
  const rb = PW.binSeries(real, 30);
  assert.ok(rb.length <= 30 && rb.length >= 25, "bins: " + rb.length);
  near(rb.reduce((a, q) => a + q[0], 0) / rb.length, rb[0][0] + (rb[rb.length - 1][0] - rb[0][0]) / 2, 2);
});

// Over all 120 series runs the GPS-integrated distance is off by a median +0.5 % (range -30 % .. +168 %: GPS glitches).
// Of the supervised athletes' 10 series runs, 9 are within 2.1 %; run 314966702 is +6.6 %, so its Splits card shows
// the "> 5 %: treat these splits with care" warning.
check("splits on the supervised athletes' series runs: within 3 % of the recorded distance, except one warned GPS outlier", () => {
  const ser = PW.activityRows(coach.concat(medical), { period: "all", show: "series" });
  assert.strictEqual(ser.length, 10);
  ser.forEach(r => {
    const off = Math.abs(PW.splitsOf(ts[r.m.id]).totalKm - r.m.km) / r.m.km;
    if (r.m.id === "314966702") assert.ok(off > 0.05, "the outlier is above the 5 % warning line: " + off);
    else assert.ok(off < 0.03, r.m.id + ": off by " + (off * 100).toFixed(1) + " %");
  });
});

check("'Why this?' texts: every source key is in RunSummary.SOURCES and site/sources.bib", () => {
  const bib = fs.readFileSync(path.join(ROOT, "site/sources.bib"), "utf8");
  const keys = [...bib.matchAll(/^@\w+\s*\{\s*([^,\s]+)\s*,/gm)].map(m => m[1]);
  Object.keys(PW.PRO_REASONS).forEach(k => {
    const r = PW.PRO_REASONS[k];
    assert.ok(r.why.length && r.caveat && r.sources.length, k);
    r.sources.forEach(s => { assert.ok(RS.SOURCES[s], k + ": " + s + " in SOURCES"); assert.ok(keys.includes(s), k + ": " + s + " in sources.bib"); });
  });
});

check("index.html: professional container, nav links and script order", () => {
  const html = fs.readFileSync(path.join(ROOT, "site/index.html"), "utf8");
  assert.ok(/<div id="pro-root"[^>]*hidden/.test(html));
  assert.ok(/data-pro-section="athletes"[^>]*data-pro-only hidden/.test(html));
  assert.ok(/data-pro-section="activities"[^>]*data-pro-only hidden/.test(html));
  assert.ok(html.indexOf("professional.js") > 0 && html.indexOf("professional.js") < html.search(/<script>\r?\n/), "professional.js loads before the inline script");
  assert.ok(!/pro-empty/.test(html), "the old 'nothing to show yet' card is gone");
});

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
