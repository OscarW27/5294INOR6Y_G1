// Professional workspace (Coach / Medical professional): designs 4.0 Overview, 4.1.2 Athletes,
// 4.1.3 Activities and 4.2.1 Activity analysis in the Tempo Figma file.
//
// There are no coaches, patients or groups in the dataset, so the professional "supervises" a fixed
// random sample of real athletes from site/data/users.csv (seeded, so every page load shows the same
// people). Every number on these pages is computed from their real rows in workouts.csv / timeseries.csv.
// Fields the dataset does not have (training goal, athlete status, run tags, effort, terrain) are left out.
//
// Routes (location.hash): "" or "#dashboard" = overview, "#athletes", "#activities", "#activities/<user_id>",
// "#activity/<workout_id>". index.html calls ProView.render(container) for non-runner sessions.
(function (root) {
  "use strict";

  var RS = root.RunSummary;
  var N_ATHLETES = 12;          // size of the supervised sample
  var N_WITH_TRACE = 4;         // of which this many have at least one run with a heart-rate trace
  var SEED = 5294;              // fixed seed: same athletes on every load
  var ELIGIBLE_FROM = "2015-11-15"; // athletes still recording at the end of the data (2016-01-01)
  var MIN_WORKOUTS = 30;
  var WEEKS = 8;
  var HR_FLAG_BPM = 5;          // observation threshold vs the athlete's own HR~speed baseline (our choice)
  var PAGE_SIZE = 50;
  var DAY_MS = 24 * 3600 * 1000;

  // ---------- small helpers ----------
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function append(parent, kids) { kids.forEach(function (k) { if (k) parent.appendChild(k); }); return parent; }
  var SVG_NS = "http://www.w3.org/2000/svg";
  function svg(tag, attrs, cls) {
    var e = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (cls) e.setAttribute("class", cls);
    return e;
  }
  function svgText(x, y, s, anchor) { var t = svg("text", { x: x, y: y, "text-anchor": anchor || "start" }); t.textContent = s; return t; }
  function fmt1(v) { return (Math.round(v * 10) / 10).toFixed(1); }
  function fmt0(v) { return String(Math.round(v)); }
  function signed(v, digits) { var s = digits ? v.toFixed(digits) : fmt0(v); return (v > 0 ? "+" : v < 0 ? "−" : "") + s.replace("-", ""); }
  function mean(a) { var s = 0; a.forEach(function (x) { s += x; }); return a.length ? s / a.length : null; }
  function fmtDay(day) { return RS.fmtDay(day); }
  function fmtPace(minPerKm) { return RS.fmtPace(minPerKm); }
  function fmtMin(m) { return m >= 100 ? Math.round(m) + " min" : Math.round(m) + " min"; }
  function shortId(uid) { var s = String(uid); return s.length > 3 ? s.slice(-3) : s; }
  function runnerName(uid) { return "Runner " + uid; }
  function niceTicks(lo, hi, count) {
    if (!(hi > lo)) hi = lo + 1;
    var raw = (hi - lo) / count, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), n = raw / mag;
    var step = (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag, out = [];
    var dLo = Math.floor(lo / step) * step, dHi = Math.ceil(hi / step) * step;
    for (var v = dLo; v <= dHi + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
    return { ticks: out, lo: dLo, hi: dHi };
  }
  // Seeded PRNG (mulberry32), so the sample is random but stable.
  function rng(seed) {
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function shuffle(a, rand) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rand() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  // Shared with the runner pages (activity.js).
  var A = root.Activity, hrBaseline = A.hrBaseline, FOCUS = A.FOCUS, focusChip = A.focusChip, parseTrace = A.parseTrace;

  // ---------- data ----------
  var data = null, dataPromise = null;

  function fetchText(url) {
    return fetch(url).then(function (r) { if (!r.ok) throw new Error(url + ": HTTP " + r.status); return r.text(); });
  }

  function load() {
    if (data) return Promise.resolve(data);
    if (!dataPromise) {
      dataPromise = Promise.all([fetchText("data/users.csv"), fetchText("data/workouts.csv"), fetchText("data/timeseries.csv")])
        .then(function (t) { data = build(RS.parseCsv(t[0]), RS.parseCsv(t[1]), parseTrace(t[2])); return data; })
        .catch(function (err) { dataPromise = null; throw err; });
    }
    return dataPromise;
  }

  function build(userRows, workoutRows, ts) {
    var byUser = {};
    workoutRows.forEach(function (w) { (byUser[w.user_id] = byUser[w.user_id] || []).push(w); });
    var traced = {};
    Object.keys(ts).forEach(function (wid) { traced[wid] = true; });
    var hasTrace = function (uid) { return (byUser[uid] || []).some(function (w) { return traced[w.workout_id]; }); };

    var eligible = userRows.filter(function (u) { return u.last_date >= ELIGIBLE_FROM && +u.workouts >= MIN_WORKOUTS && byUser[u.user_id]; })
      .sort(function (a, b) { return +a.user_id - +b.user_id; });
    var rand = rng(SEED);
    var withT = shuffle(eligible.filter(function (u) { return hasTrace(u.user_id); }), rand);
    var without = shuffle(eligible.filter(function (u) { return !hasTrace(u.user_id); }), rand);
    var picked = withT.slice(0, N_WITH_TRACE).concat(without.slice(0, N_ATHLETES - Math.min(N_WITH_TRACE, withT.length)));
    if (picked.length < N_ATHLETES) picked = picked.concat(withT.slice(N_WITH_TRACE, N_WITH_TRACE + N_ATHLETES - picked.length));

    var athletes = picked.map(function (u) {
      var runs = A.runsFromRows(byUser[u.user_id], traced);
      return { uid: String(u.user_id), pattern: u.running_pattern || "", runs: runs };
    }).sort(function (a, b) { return +a.uid - +b.uid; });

    var all = [], byId = {}, byUid = {};
    athletes.forEach(function (a) { byUid[a.uid] = a; a.runs.forEach(function (r) { all.push(r); byId[r.id] = r; }); });
    // The data stops mid-week (last run 1 Jan 2016), so "latest week" = the latest complete ISO week.
    var maxDay = Math.max.apply(null, all.map(function (r) { return r.day; })), latestWeek = RS.weekIndex(maxDay);
    if (maxDay < latestWeek * 7 + 3) latestWeek--; // index * 7 is the Thursday, + 3 = the Sunday
    athletes.forEach(function (a) { a.base = hrBaseline(a.runs.filter(function (r) { return r.week < latestWeek; })); });
    return { athletes: athletes, byUid: byUid, runs: all, byId: byId, ts: ts, latestWeek: latestWeek };
  }

  // Totals for a set of runs.
  function totals(runs) {
    var km = 0, min = 0, hr = [], who = {};
    runs.forEach(function (r) { km += r.dist; min += r.dur; if (r.hr !== null) hr.push(r.hr); who[r.uid] = true; });
    return { km: km, min: min, sessions: runs.length, hr: mean(hr), active: Object.keys(who).length };
  }
  function inWeek(runs, w) { return runs.filter(function (r) { return r.week === w; }); }
  function weekRange(w) { return RS.fmtRange(w * 7 - 3, w * 7 + 3); } // index * 7 is the Thursday

  // Per-athlete figures for the latest recorded week and the observations.
  function athleteWeek(d, a) {
    var cur = inWeek(a.runs, d.latestWeek), prev = inWeek(a.runs, d.latestWeek - 1), t = totals(cur), p = totals(prev);
    var resid = null;
    if (a.base && cur.length) {
      var rs = cur.filter(function (r) { return r.hr !== null && r.speed > 0; }).map(function (r) { return r.hr - a.base.at(r.speed); });
      resid = mean(rs);
    }
    return { km: t.km, runs: t.sessions, hr: t.hr, prevKm: p.km, resid: resid, last: a.runs[a.runs.length - 1] };
  }

  // ---------- page frame ----------
  function crumbs(parts) {
    var p = el("p", "crumbs");
    parts.forEach(function (c, i) {
      if (i) p.appendChild(el("span", "", "/"));
      if (c.href) { var a = el("a", "", c.label); a.href = c.href; p.appendChild(a); }
      else p.appendChild(i === parts.length - 1 ? el("b", "", c.label) : document.createTextNode(c.label));
    });
    return p;
  }
  function pageHead(title, sub, back) {
    var head = el("div", "page-head pro-head"), box = el("div");
    if (back) { var b = el("a", "pro-back", "← " + back.label); b.href = back.href; box.appendChild(b); }
    var h1 = el("h1");
    h1.appendChild(document.createTextNode(title));
    h1.appendChild(el("span", "dot", "."));
    box.appendChild(h1);
    if (sub) box.appendChild(el("p", "", sub));
    head.appendChild(box);
    return head;
  }
  function stat(label, value, unit, note) {
    var s = el("div", "stat");
    s.appendChild(el("span", "stat__label", label));
    var v = el("span", "stat__value");
    v.appendChild(document.createTextNode(value));
    if (unit) v.appendChild(el("small", "", unit));
    s.appendChild(v);
    if (note) s.appendChild(el("span", "stat__note", note));
    return s;
  }
  function card(title, sub, cls) {
    var c = el("section", "card pro-card" + (cls ? " " + cls : "")), head = el("div", "card__head"), box = el("div");
    box.appendChild(el("h2", "card__title", title));
    if (sub) box.appendChild(el("p", "card__sub", sub));
    head.appendChild(box);
    c.appendChild(head);
    return c;
  }
  function link(text, href, cls) { var a = el("a", cls || "link-arrow", text); a.href = href; return a; }
  function insight(text) { return el("p", "insight", text); }
  function footNote() {
    return el("p", "pro-foot", "Historical training explorer · Endomondo · The " + N_ATHLETES +
      " supervised athletes are a fixed random sample of real runners from the dataset; the dataset has no coaches, groups or patients.");
  }

  // Hero panel with the four latest-week figures for a set of athletes.
  function weekHero(d, athletes, eyebrow, title, sub) {
    var hero = el("section", "pro-hero");
    hero.appendChild(el("p", "eyebrow", eyebrow + " · " + weekRange(d.latestWeek)));
    if (title) hero.appendChild(el("h2", "pro-hero__title", title + "."));
    if (sub) hero.appendChild(el("p", "pro-hero__sub", sub));
    var runs = [];
    athletes.forEach(function (a) { runs = runs.concat(a.runs); });
    var t = totals(inWeek(runs, d.latestWeek)), p = totals(inWeek(runs, d.latestWeek - 1));
    var change = p.km > 0 ? (t.km / p.km - 1) * 100 : null;
    var grid = el("div", "pro-hero__stats");
    append(grid, [
      stat("Total distance", fmt1(t.km), "km", "Latest complete week"),
      stat("Active athletes", t.active + " / " + athletes.length, "", "Recorded activity this week"),
      stat("Sessions", String(t.sessions), "", "Recorded workouts"),
      title ? stat("Volume change", change === null ? "—" : signed(change, 1) + "%", "", "Versus previous week")
            : stat("Training duration", fmt1(t.min / 60), "h", "Recorded exercise time")
    ]);
    hero.appendChild(grid);
    return hero;
  }

  // ---------- 4.0 Overview ----------
  function weeklyByFocus(d, runs) {
    var out = [];
    for (var w = d.latestWeek - WEEKS + 1; w <= d.latestWeek; w++) {
      var c = 0, s = 0, o = 0, n = 0;
      runs.forEach(function (r) {
        if (r.week !== w) return;
        n++;
        if (r.focus === "Continuous") c += r.dist; else if (r.focus === "Stop-and-go") s += r.dist; else o += r.dist;
      });
      out.push({ w: w, label: w === d.latestWeek ? "Latest" : "W−" + (d.latestWeek - w), cont: c, stop: s, other: o, km: c + s + o, runs: n });
    }
    return out;
  }

  // Stacked weekly bars (continuous bottom, stop-and-go, unclassified) with hover / focus tooltips.
  function workloadChart(weeks, width) {
    var H = 230, padL = 34, padB = 26, padT = 10, W = Math.max(280, width);
    var max = Math.max.apply(null, weeks.map(function (x) { return x.km; })) || 1;
    var t = niceTicks(0, max, 5), y = function (v) { return padT + (H - padT - padB) * (1 - v / t.hi); };
    var wrap = el("div", "chart pro-chart"), s = svg("svg", { width: W, height: H, viewBox: "0 0 " + W + " " + H, role: "img",
      "aria-label": "Weekly distance of the supervised athletes, last " + weeks.length + " recorded weeks" });
    t.ticks.forEach(function (v) {
      s.appendChild(svg("line", { x1: padL, x2: W, y1: y(v), y2: y(v) }, "grid"));
      s.appendChild(svgText(padL - 8, y(v) + 3.5, String(v), "end"));
    });
    var tip = el("div", "chart-tip"); tip.hidden = true;
    var slot = (W - padL) / weeks.length, bw = Math.min(34, slot * 0.55);
    weeks.forEach(function (wk, i) {
      var x = padL + slot * i + (slot - bw) / 2, base = y(0), marks = [];
      [["cont", "pro-seg--continuous"], ["stop", "pro-seg--stopgo"], ["other", "pro-seg--other"]].forEach(function (k) {
        if (!(wk[k[0]] > 0)) return;
        var h = y(0) - y(wk[k[0]]); // segment height; base moves up after each segment
        var r = svg("rect", { x: x, y: base - h, width: bw, height: Math.max(h - 1, 0.5), rx: 3 }, "mark " + k[1]);
        s.appendChild(r); marks.push(r); base -= h;
      });
      var lab = svgText(x + bw / 2, H - 8, wk.label, "middle");
      if (i === weeks.length - 1) lab.setAttribute("class", "strong");
      s.appendChild(lab);
      var hit = svg("rect", { x: padL + slot * i, y: padT, width: slot, height: H - padT - padB, tabindex: 0,
        "aria-label": weekRange(wk.w) + ": " + fmt1(wk.km) + " km in " + wk.runs + " runs" }, "hit");
      s.appendChild(hit);
      var show = function () {
        tip.textContent = "";
        tip.appendChild(el("b", "", fmt1(wk.km) + " km"));
        tip.appendChild(el("div", "", weekRange(wk.w) + " · " + wk.runs + " runs"));
        tip.appendChild(el("div", "", "Continuous " + fmt1(wk.cont) + " km · Stop-and-go " + fmt1(wk.stop) + " km"));
        var cx = x + bw / 2;
        tip.style.left = (cx > W / 2 ? cx - 12 : cx + 12) + "px";
        tip.style.top = Math.max(y(wk.km) - 10, 0) + "px";
        tip.style.transform = cx > W / 2 ? "translateX(-100%)" : "none";
        tip.hidden = false;
        marks.forEach(function (m) { m.classList.add("is-hover"); });
      };
      var hide = function () { tip.hidden = true; marks.forEach(function (m) { m.classList.remove("is-hover"); }); };
      hit.addEventListener("pointerenter", show); hit.addEventListener("focus", show);
      hit.addEventListener("pointerleave", hide); hit.addEventListener("blur", hide);
    });
    wrap.appendChild(s);
    wrap.appendChild(tip);
    return wrap;
  }

  function legend(items) {
    var lg = el("div", "chart-legend");
    items.forEach(function (it) { var s = el("span"); s.appendChild(el("i", it[1])); s.appendChild(document.createTextNode(it[0])); lg.appendChild(s); });
    return lg;
  }

  function renderOverview(box, d) {
    append(box, [crumbs([{ label: "Professional" }, { label: "Overview" }]),
      pageHead("Training overview", "A collective view of your athletes and their training.")]);
    box.appendChild(weekHero(d, d.athletes, "Collective training / latest complete week"));

    var row = el("div", "ov-row ov-row--even");
    // Workload
    var wl = card("Overall training workload", "Weekly distance · Last " + WEEKS + " recorded weeks");
    wl.querySelector(".card__head").appendChild(el("span", "tag", "km"));
    var weeks = weeklyByFocus(d, d.runs), latest = weeks[weeks.length - 1];
    var big = el("p", "stat__value stat__value--xl pro-big");
    big.appendChild(document.createTextNode(fmt1(latest.km)));
    big.appendChild(el("small", "", "km"));
    wl.appendChild(big);
    var chartBox = el("div");
    wl.appendChild(chartBox);
    wl.appendChild(legend([["Continuous", "pro-fill--continuous"], ["Stop-and-go", "pro-fill--stopgo"], ["Unclassified", "pro-fill--other"]]));
    row.appendChild(wl);

    // Balance by run focus (the dataset's own per-run k-means label)
    var bal = card("Training balance", "Share of recorded distance by run focus · Last " + WEEKS + " weeks");
    var sum = { cont: 0, stop: 0, other: 0 };
    weeks.forEach(function (w) { sum.cont += w.cont; sum.stop += w.stop; sum.other += w.other; });
    var tot = sum.cont + sum.stop + sum.other || 1;
    var bar = el("div", "pro-balance");
    var rows = [["Continuous", sum.cont, "pro-fill--continuous"], ["Stop-and-go", sum.stop, "pro-fill--stopgo"], ["Unclassified", sum.other, "pro-fill--other"]]
      .filter(function (r) { return r[1] > 0 || r[0] !== "Unclassified"; });
    rows.forEach(function (r) { var seg = el("i", r[2]); seg.style.width = (r[1] / tot * 100) + "%"; seg.title = r[0] + " " + Math.round(r[1] / tot * 100) + "%"; bar.appendChild(seg); });
    bal.appendChild(bar);
    var list = el("ul", "pro-share");
    rows.forEach(function (r) {
      var li = el("li");
      append(li, [el("i", r[2]), el("span", "", r[0]), el("b", "", Math.round(r[1] / tot * 100) + "%")]);
      li.appendChild(el("small", "", fmt1(r[1]) + " km"));
      list.appendChild(li);
    });
    bal.appendChild(list);
    var lead = sum.cont >= sum.stop ? "continuous runs, kept at an even pace" : "stop-and-go runs, broken up by slow stretches";
    bal.appendChild(insight("Most recorded distance in these weeks comes from " + lead + ". Run focus is the dataset's own k-means label per run, not an effort or intensity rating."));
    row.appendChild(bal);
    box.appendChild(row);

    // Athlete observations
    var obs = card("Athlete observations", "Patterns in the latest complete week to investigate, not diagnoses.");
    var aw = d.athletes.map(function (a) { return { a: a, w: athleteWeek(d, a) }; });
    var groups = [
      ["Above own HR baseline", aw.filter(function (x) { return x.w.resid !== null && x.w.resid >= HR_FLAG_BPM; }),
        "Average heart rate ≥ " + HR_FLAG_BPM + " bpm above what their earlier runs predict at the same speed."],
      ["Increased weekly distance", aw.filter(function (x) { return x.w.runs && x.w.km > x.w.prevKm; }),
        "More kilometres than in the week before."],
      ["Lower HR at comparable pace", aw.filter(function (x) { return x.w.resid !== null && x.w.resid <= -HR_FLAG_BPM; }),
        "Average heart rate ≥ " + HR_FLAG_BPM + " bpm below their own baseline at the same speed."]
    ];
    var og = el("div", "pro-obs");
    groups.forEach(function (g) {
      var c = el("div", "pro-obs__item");
      c.appendChild(el("span", "stat__label", g[0]));
      var v = el("span", "stat__value stat__value--xl");
      v.appendChild(document.createTextNode(String(g[1].length)));
      v.appendChild(el("small", "", g[1].length === 1 ? "athlete" : "athletes"));
      c.appendChild(v);
      var who = el("p", "pro-obs__who");
      if (g[1].length) g[1].forEach(function (x, i) { if (i) who.appendChild(document.createTextNode(", ")); who.appendChild(link(runnerName(x.a.uid), "#activities/" + x.a.uid, "")); });
      else who.textContent = "None this week";
      c.appendChild(who);
      c.appendChild(el("p", "stat__note", g[2]));
      og.appendChild(c);
    });
    obs.appendChild(og);
    obs.appendChild(link("Explore athlete records ↗", "#athletes"));
    box.appendChild(obs);

    // Training observations (generated)
    var to = card("Training observations");
    var grow = aw.filter(function (x) { return x.w.runs; }).sort(function (p, q) { return (q.w.km - q.w.prevKm) - (p.w.km - p.w.prevKm); })[0];
    var active = aw.filter(function (x) { return x.w.runs; }).length;
    var texts = [active + " of " + d.athletes.length + " athletes recorded at least one run in the latest complete week (" + weekRange(d.latestWeek) + ")."];
    if (grow && grow.w.km > grow.w.prevKm) texts.push(runnerName(grow.a.uid) + " has the largest increase in weekly distance: " + fmt1(grow.w.km) + " km, " + signed(grow.w.km - grow.w.prevKm, 1) + " km versus the week before.");
    var idle = aw.filter(function (x) { return !x.w.runs; }).map(function (x) { return runnerName(x.a.uid); });
    if (idle.length) texts.push("No run recorded this week: " + idle.join(", ") + ".");
    texts.forEach(function (t) { to.appendChild(insight(t)); });
    box.appendChild(to);
    box.appendChild(footNote());

    // Chart width depends on the card, so draw it once the card is in the page.
    var draw = function () { chartBox.textContent = ""; chartBox.appendChild(workloadChart(weeks, chartBox.clientWidth || 520)); };
    draw();
    onResize = draw;
  }

  // ---------- 4.1.2 Athletes ----------
  var athleteState = { q: "", pattern: "", sort: "km" };

  function renderAthletes(box, d) {
    append(box, [crumbs([{ label: "Professional", href: "#dashboard" }, { label: "Athletes" }]),
      pageHead("Your athletes", "The athletes you supervise. Select one to review their activities.")]);
    box.appendChild(weekHero(d, d.athletes, "Supervised athletes / latest complete week", d.athletes.length + " athletes",
      "A random sample of runners from the Endomondo dataset"));

    var c = card("Athlete directory", "Latest-week figures per athlete; choose an athlete to see all their runs.");
    var bar = el("div", "pro-filters");
    var q = el("input", "text-input pro-search");
    q.type = "search"; q.placeholder = "Search athletes by ID"; q.value = athleteState.q; q.setAttribute("aria-label", "Search athletes by ID");
    var pat = select("Running pattern", [["", "All running patterns"], ["Efficient & consistent", "Efficient & consistent"], ["Fast starter / developing", "Fast starter / developing"]], athleteState.pattern);
    var sort = select("Sort by", [["km", "Weekly distance"], ["id", "Athlete ID"], ["runs", "Total runs"], ["last", "Last run"]], athleteState.sort);
    append(bar, [q, pat.wrap, sort.wrap]);
    c.appendChild(bar);
    var count = el("p", "activity-count");
    c.appendChild(count);
    var tableBox = el("div", "pro-table-wrap");
    c.appendChild(tableBox);
    box.appendChild(c);
    box.appendChild(el("p", "pro-foot", "Running pattern is the dataset's k-means label per athlete. Training goals and athlete status are not in the dataset and are left out."));
    box.appendChild(footNote());

    var rows = d.athletes.map(function (a) { return { a: a, w: athleteWeek(d, a) }; });
    function draw() {
      athleteState.q = q.value.trim(); athleteState.pattern = pat.sel.value; athleteState.sort = sort.sel.value;
      var list = rows.filter(function (r) {
        return (!athleteState.q || r.a.uid.indexOf(athleteState.q.replace(/\D/g, "")) !== -1) && (!athleteState.pattern || r.a.pattern === athleteState.pattern);
      });
      var by = {
        km: function (p, q) { return q.w.km - p.w.km || +p.a.uid - +q.a.uid; },
        id: function (p, q) { return +p.a.uid - +q.a.uid; },
        runs: function (p, q) { return q.a.runs.length - p.a.runs.length; },
        last: function (p, q) { return q.w.last.day - p.w.last.day; }
      }[athleteState.sort];
      list.sort(by);
      count.textContent = list.length + " of " + rows.length + " athletes";
      tableBox.textContent = "";
      if (!list.length) { tableBox.appendChild(el("p", "pro-empty", "No athletes match these filters.")); return; }
      tableBox.appendChild(table(["Athlete", "Running pattern", "Weekly km", "Runs this week", "Avg HR", "Total runs", "Last run", ""],
        [0, 0, 1, 1, 1, 1, 0, 0], list.map(function (r) {
          var who = el("div", "pro-athlete");
          append(who, [el("span", "pro-badge", shortId(r.a.uid)), el("span", "", runnerName(r.a.uid))]);
          return [who, el("span", "chip", r.a.pattern || "—"), fmt1(r.w.km), String(r.w.runs), r.w.hr === null ? "—" : fmt0(r.w.hr) + " bpm",
            String(r.a.runs.length), fmtDay(r.w.last.day), link("Review ↗", "#activities/" + r.a.uid)];
        })));
    }
    q.addEventListener("input", draw);
    pat.sel.addEventListener("change", draw);
    sort.sel.addEventListener("change", draw);
    draw();
  }

  function select(label, options, value) {
    var wrap = el("label", "pro-select"), s = el("select", "text-input");
    wrap.appendChild(el("span", "", label));
    options.forEach(function (o) { var op = el("option", "", o[1]); op.value = o[0]; s.appendChild(op); });
    s.value = value;
    wrap.appendChild(s);
    return { wrap: wrap, sel: s };
  }

  function table(head, numeric, rows) {
    var t = el("table", "data-table pro-table"), thead = el("thead"), tr = el("tr");
    head.forEach(function (h, i) { var th = el("th", numeric[i] ? "num" : "", h); th.scope = "col"; tr.appendChild(th); });
    thead.appendChild(tr); t.appendChild(thead);
    var tb = el("tbody");
    rows.forEach(function (r) {
      var row = el("tr", "data-row");
      r.forEach(function (v, i) { var td = el("td", numeric[i] ? "num" : ""); if (typeof v === "string") td.textContent = v; else td.appendChild(v); row.appendChild(td); });
      tb.appendChild(row);
    });
    t.appendChild(tb);
    return t;
  }

  // ---------- 4.1.3 Activities ----------
  var actState = { q: "", focus: "", dist: "", dur: "", trace: "", sort: "newest", shown: PAGE_SIZE };

  function renderActivities(box, d, uid) {
    var a = uid ? d.byUid[uid] : null;
    if (uid && !a) { location.hash = "#activities"; return; }
    var parts = [{ label: "Professional", href: "#dashboard" }, { label: "Activities", href: a ? "#activities" : null }];
    if (a) parts.push({ label: runnerName(a.uid) });
    box.appendChild(crumbs(parts));
    box.appendChild(pageHead(a ? "Athlete activities" : "Activities",
      a ? "All recorded runs of " + runnerName(a.uid) + "." : "Every recorded run of the athletes you supervise.",
      a ? { label: "Athletes", href: "#athletes" } : null));

    if (a) {
      var t = totals(a.runs), hero = el("section", "pro-hero");
      hero.appendChild(el("p", "eyebrow", "Athlete record · " + fmtDay(a.runs[0].day) + " – " + fmtDay(a.runs[a.runs.length - 1].day)));
      hero.appendChild(el("h2", "pro-hero__title", runnerName(a.uid) + "."));
      hero.appendChild(el("p", "pro-hero__sub", a.pattern ? "Running pattern: " + a.pattern : ""));
      var g = el("div", "pro-hero__stats");
      append(g, [stat("Runs", String(t.sessions), "", "Recorded workouts"), stat("Distance", fmt1(t.km), "km", "All runs"),
        stat("Average pace", t.km ? fmtPace(t.min / t.km) : "—", "/km", "Total time ÷ total distance"),
        stat("Average HR", t.hr === null ? "—" : fmt0(t.hr), "bpm", "Mean of run averages")]);
      hero.appendChild(g);
      box.appendChild(hero);
      // Heart rate versus speed over all of this athlete's runs; the latest run is highlighted.
      var last = a.runs[a.runs.length - 1];
      var reg = card("Heart rate versus speed", "Each dot is one run. The line is the heart rate this athlete usually has at each speed; the latest run is highlighted. Select a dot to open that run.");
      var regBody = el("div");
      reg.appendChild(regBody);
      box.appendChild(reg);
      var drawReg = function () {
        regBody.textContent = "";
        regBody.appendChild(A.regressionChart(a.runs, last.id, regBody.clientWidth || 700, { href: function (id) { return "#activity/" + id; },
          highlightLabel: "Latest run (" + fmtDay(last.day) + ")", othersLabel: "Earlier runs" }) ||
          el("p", "pro-empty", "Needs at least 5 runs with heart rate and speed to fit the line."));
      };
      drawReg();
      onResize = drawReg;
    } else {
      box.appendChild(weekHero(d, d.athletes, "Supervised athletes / latest complete week", d.athletes.length + " athletes"));
    }

    var c = card("Activity history", "Search, filter and inspect individual sessions.");
    var bar = el("div", "pro-filters");
    var q = el("input", "text-input pro-search");
    q.type = "search"; q.placeholder = "Search workout ID or date (e.g. 2015-12 or Nov 2015)"; q.value = actState.q;
    q.setAttribute("aria-label", "Search workout ID or date");
    var sort = select("Sort by", [["newest", "Most recent"], ["oldest", "Oldest first"], ["distance", "Longest distance"], ["duration", "Longest duration"], ["hr", "Highest average HR"]], actState.sort);
    append(bar, [q, sort.wrap]);
    var bar2 = el("div", "pro-filters");
    var who = select("Athlete", [["", "All athletes"]].concat(d.athletes.map(function (x) { return [x.uid, runnerName(x.uid)]; })), a ? a.uid : "");
    var focus = select("Run focus", [["", "All"], ["Continuous", "Continuous"], ["Stop-and-go", "Stop-and-go"]], actState.focus);
    var dist = select("Distance", [["", "Any"], ["0-5", "Under 5 km"], ["5-10", "5 – 10 km"], ["10-999", "Over 10 km"]], actState.dist);
    var dur = select("Duration", [["", "Any"], ["0-30", "Under 30 min"], ["30-60", "30 – 60 min"], ["60-9999", "Over 60 min"]], actState.dur);
    var trace = select("Heart-rate trace", [["", "Any"], ["1", "With trace"]], actState.trace);
    append(bar2, [who.wrap, focus.wrap, dist.wrap, dur.wrap, trace.wrap]);
    append(c, [bar, bar2]);
    var count = el("p", "activity-count");
    c.appendChild(count);
    var tableBox = el("div", "pro-table-wrap");
    c.appendChild(tableBox);
    var more = el("button", "btn btn--ghost pro-more", "Show more");
    more.type = "button";
    c.appendChild(more);
    box.appendChild(c);
    box.appendChild(el("p", "pro-foot", "Run focus is the dataset's k-means label per run. Only some runs have a recorded heart-rate trace; those open with the full session timeline."));
    box.appendChild(footNote());

    var source = a ? a.runs : d.runs;
    function inRange(v, r) { if (!r) return true; var p = r.split("-"); return v >= +p[0] && v < +p[1]; }
    function matches(r, s) {
      if (!s) return true;
      s = s.toLowerCase();
      return r.id.indexOf(s) !== -1 || r.date.indexOf(s) !== -1 || fmtDay(r.day).toLowerCase().indexOf(s) !== -1;
    }
    function draw(resetPage) {
      if (resetPage) actState.shown = PAGE_SIZE;
      actState.q = q.value.trim(); actState.sort = sort.sel.value; actState.focus = focus.sel.value;
      actState.dist = dist.sel.value; actState.dur = dur.sel.value; actState.trace = trace.sel.value;
      var list = source.filter(function (r) {
        return matches(r, actState.q) && (!actState.focus || r.focus === actState.focus) && inRange(r.dist, actState.dist) &&
          inRange(r.dur, actState.dur) && (!actState.trace || r.trace);
      });
      var by = {
        newest: function (p, q) { return q.day - p.day || +q.id - +p.id; }, oldest: function (p, q) { return p.day - q.day || +p.id - +q.id; },
        distance: function (p, q) { return q.dist - p.dist; }, duration: function (p, q) { return q.dur - p.dur; },
        hr: function (p, q) { return (q.hr || 0) - (p.hr || 0); }
      }[actState.sort];
      list.sort(by);
      count.textContent = list.length + (list.length === 1 ? " session" : " sessions") + (list.length > actState.shown ? " · showing the first " + actState.shown : "");
      tableBox.textContent = "";
      more.hidden = list.length <= actState.shown;
      if (!list.length) { tableBox.appendChild(el("p", "pro-empty", "No sessions match these filters.")); return; }
      var head = ["Date", "Run focus", "Distance", "Duration", "Pace", "Avg HR", "Ascent", ""], numeric = [0, 0, 1, 1, 1, 1, 1, 0];
      if (!a) { head.unshift("Athlete"); numeric.unshift(0); }
      tableBox.appendChild(table(head, numeric, list.slice(0, actState.shown).map(function (r) {
        var dateCell = el("span", "", fmtDay(r.day));
        if (r.trace) dateCell.appendChild(el("span", "pro-trace", "trace"));
        var row = [dateCell, focusChip(r.focus), fmt1(r.dist) + " km", fmtMin(r.dur), r.pace ? fmtPace(r.pace) + "/km" : "—",
          r.hr === null ? "—" : fmt0(r.hr) + " bpm", r.ascent === null ? "—" : fmt0(r.ascent) + " m", link("Details ↗", "#activity/" + r.id)];
        if (!a) row.unshift(link(runnerName(r.uid), "#activities/" + r.uid, ""));
        return row;
      })));
    }
    q.addEventListener("input", function () { draw(true); });
    [sort, focus, dist, dur, trace].forEach(function (s) { s.sel.addEventListener("change", function () { draw(true); }); });
    who.sel.addEventListener("change", function () { location.hash = who.sel.value ? "#activities/" + who.sel.value : "#activities"; });
    more.addEventListener("click", function () { actState.shown += PAGE_SIZE; draw(false); });
    draw(false);
  }

  // ---------- 4.2.1 Activity analysis (shared page in activity.js) ----------
  function renderActivity(box, d, wid) {
    var r = d.byId[wid];
    if (!r) {
      append(box, [crumbs([{ label: "Professional", href: "#dashboard" }, { label: "Activity details" }]),
        pageHead("Activity not found", "This workout is not one of your athletes' runs.", { label: "Activities", href: "#activities" })]);
      return;
    }
    var a = d.byUid[r.uid];
    append(box, [crumbs([{ label: "Professional", href: "#dashboard" }, { label: "Activities", href: "#activities" },
      { label: runnerName(r.uid), href: "#activities/" + r.uid }, { label: "Activity details" }]),
      pageHead("Activity analysis", fmtDay(r.day) + " · " + runnerName(r.uid) + " · Workout " + r.id, { label: "Athlete activities", href: "#activities/" + r.uid })]);
    onResize = A.render(box, { run: r, runs: a.runs, series: d.ts[r.id], mode: "pro", name: runnerName(r.uid),
      detailHref: function (id) { return "#activity/" + id; }, allHref: "#activities/" + r.uid, allLabel: "View all activities of " + runnerName(r.uid) });
    box.appendChild(footNote());
  }

  // ---------- router ----------
  var onResize = null, resizeTimer = null, lastHash = null;
  if (root.addEventListener) {
    root.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { if (onResize) onResize(); }, 150);
    });
  }

  function setNav(name) {
    document.querySelectorAll("#main-nav a").forEach(function (a) {
      var on = (a.dataset.proSection || (a.dataset.section === "dashboard" ? "dashboard" : "")) === name;
      a.classList.toggle("active", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
  }

  function render(container) {
    var hash = (location.hash || "").replace(/^#/, ""), parts = hash.split("/");
    var page = parts[0] === "athletes" ? "athletes" : parts[0] === "activities" ? "activities" : parts[0] === "activity" ? "activity" : "dashboard";
    setNav(page === "activity" ? "activities" : page);
    onResize = null;
    var title = { dashboard: "Overview", athletes: "Athletes", activities: "Activities", activity: "Activity analysis" }[page];
    document.title = "Tempo · " + title;
    container.textContent = "";
    container.appendChild(el("p", "overview-meta", "Loading your athletes…"));
    load().then(function (d) {
      container.textContent = "";
      if (page === "athletes") renderAthletes(container, d);
      else if (page === "activities") renderActivities(container, d, parts[1]);
      else if (page === "activity") renderActivity(container, d, parts[1]);
      else renderOverview(container, d);
      if (hash !== lastHash && root.scrollTo) root.scrollTo(0, 0);
      lastHash = hash;
    }).catch(function (err) {
      container.textContent = "";
      container.appendChild(el("p", "overview-meta", "Could not load the athlete data: " + err.message +
        ". If you opened this page as a local file, serve the site folder with a static web server instead."));
    });
  }

  function reset() { onResize = null; lastHash = null; document.title = "Tempo · Running, understood"; }

  root.ProView = { render: render, reset: reset, _build: build };
})(typeof window !== "undefined" ? window : this);
