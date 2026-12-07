(function (root) {
  "use strict";
  var RS = root && root.RunSummary ? root.RunSummary : require("./summary.js");

  var DATA_END = "2016-01-01";
  var WEEKS = 12;
  var RECENT_DAYS = 28;
  var FLAG_BPM = 5;
  var BASELINE_WEEKS = 26;
  var BASELINE_MIN = 5;
  var ACWR_LOW = 0.8, ACWR_HIGH = 1.3;
  var GAP_DAYS = 10;
  var KM_BINS = [10, 20, 40];
  var MIN_RUN_KMH = 4;

  var END_DAY = RS.parseDay(DATA_END), LAST_WEEK = RS.weekIndex(END_DAY), FIRST_WEEK = LAST_WEEK - WEEKS + 1;
  var WINDOW_START = FIRST_WEEK * 7 - 3;

  var GOALS = ["5K race", "10K race", "Half marathon", "Marathon"];
  var STATUSES = ["Building up", "Maintaining", "Tapering", "Returning from injury"];
  function a(id, goal, status) { return { id: id, goal: GOALS[goal], status: STATUSES[status] }; }
  var GROUPS = {
    "Coach": [
      { id: "beginners", name: "Beginners group", athletes: [
        a("14671923", 1, 0), a("10705287", 0, 0), a("9275291", 2, 1), a("854633", 1, 0), a("13577416", 1, 3), a("732008", 2, 1)] },
      { id: "club", name: "Club squad", athletes: [
        a("7516129", 2, 2), a("10122140", 2, 0), a("9232852", 1, 1), a("1675394", 2, 0), a("80466", 3, 0),
        a("4146688", 2, 1), a("1598505", 2, 2), a("7780362", 1, 1), a("1707239", 1, 3)] }
    ],
    "Medical professional": [
      { id: "return", name: "Return-to-run clinic", athletes: [
        a("1601558", 2, 3), a("11330346", 3, 3), a("80101", 1, 3), a("3559941", 2, 0), a("3432842", 2, 3), a("5386323", 3, 1)] },
      { id: "load", name: "Load follow-up", athletes: [
        a("983950", 1, 1), a("12753836", 0, 0), a("6582710", 2, 0), a("6800874", 2, 1), a("12175120", 1, 2), a("13149722", 0, 0)] }
    ]
  };
  function groupsFor(role) { return GROUPS[role] || GROUPS.Coach; }

  function mean(xs) { var s = 0; for (var i = 0; i < xs.length; i++) s += xs[i]; return xs.length ? s / xs.length : NaN; }
  function linfit(xs, ys) {
    var n = xs.length;
    if (n < 2) return null;
    var mx = mean(xs), my = mean(ys), sxx = 0, sxy = 0;
    for (var i = 0; i < n; i++) { sxx += (xs[i] - mx) * (xs[i] - mx); sxy += (xs[i] - mx) * (ys[i] - my); }
    if (sxx < 1e-12) return null;
    return { a: my - (sxy / sxx) * mx, b: sxy / sxx };
  }
  function aggregateZones(ms) {
    var min = 0, z = { low: 0, mod: 0, high: 0 }, series = 0;
    ms.forEach(function (m) {
      min += m.minutes; z.low += m.zones.low * m.minutes; z.mod += m.zones.mod * m.minutes; z.high += m.zones.high * m.minutes;
      if (m.zoneSource === "TimeSeriesZones") series++;
    });
    return min > 0 ? { runs: ms.length, minutes: min, low: z.low / min, mod: z.mod / min, high: z.high / min, seriesRuns: series } : null;
  }
  function kmLevel(km) { return km <= 0 ? 0 : km < KM_BINS[0] ? 1 : km < KM_BINS[1] ? 2 : km < KM_BINS[2] ? 3 : 4; }
  function loadStatus(ratio) { return ratio === null ? "n/a" : ratio < ACWR_LOW ? "low" : ratio > ACWR_HIGH ? "high" : "balanced"; }

  function athleteModel(rows, entry, tsMap, userRows) {
    var runs = RS.userRuns(rows, entry.id).filter(function (r) { return r.day <= END_DAY; });
    if (!runs.length) return null;
    var ref = RS.refHrMax(runs);
    var ms = runs.map(function (r) {
      var series = tsMap ? tsMap[r.id] : undefined, m = RS.runMetrics(r, ref, series);
      m.focus = r.row && r.row.run_focus ? r.row.run_focus : "";
      m.hasSeries = !!(series && series.length >= 2);
      m.inWindow = m.day >= WINDOW_START;
      return m;
    });
    var earlier = ms.filter(function (m) { return !m.inWindow; }), scope = "recent";
    var base = earlier.filter(function (m) { return m.day >= WINDOW_START - BASELINE_WEEKS * 7; });
    if (base.length < BASELINE_MIN) { base = earlier; scope = "earlier"; }
    if (base.length < BASELINE_MIN) { base = ms; scope = "all"; }
    var usedAll = scope === "all";
    var fit = linfit(base.map(function (m) { return m.speed; }), base.map(function (m) { return m.hrMean; }));
    var baseHr = mean(base.map(function (m) { return m.hrMean; }));
    ms.forEach(function (m) {
      m.expected = fit ? fit.a + fit.b * m.speed : baseHr;
      m.resid = m.hrMean - m.expected;
      m.flag = m.inWindow && m.resid >= FLAG_BPM;
    });
    var weeks = [];
    for (var w = FIRST_WEEK; w <= LAST_WEEK; w++) {
      weeks.push({ week: w, label: RS.weekLabel(w), monday: w * 7 - 3, runs: 0, km: 0, minutes: 0, load: 0, flags: 0 });
    }
    ms.forEach(function (m) {
      var i = RS.weekIndex(m.day) - FIRST_WEEK;
      if (i < 0 || i >= WEEKS) return;
      var b = weeks[i];
      b.runs++; b.km += m.km; b.minutes += m.minutes; b.load += m.load; if (m.flag) b.flags++;
    });
    function within(days) { return ms.filter(function (m) { return m.day > END_DAY - days; }); }
    function sumLoad(list) { var s = 0; list.forEach(function (m) { s += m.load; }); return s; }
    var acute = sumLoad(within(7)), chronic = sumLoad(within(28)) / 4, ratio = chronic > 0 ? acute / chronic : null;
    var recent = within(RECENT_DAYS), rk = 0, rmin = 0, rhr = 0, flags = 0, maxResid = null;
    recent.forEach(function (m) {
      rk += m.km; rmin += m.minutes; rhr += m.hrMean * m.minutes;
      if (m.flag) { flags++; if (maxResid === null || m.resid > maxResid) maxResid = m.resid; }
    });
    var last = ms[ms.length - 1], daysSince = END_DAY - last.day;
    var model = {
      id: String(entry.id), goal: entry.goal, status: entry.status, group: entry.group || "", groupId: entry.groupId || "",
      pattern: null, ref: ref, metrics: ms, weeks: weeks,
      acwr: { acute: acute, chronic: chronic, ratio: ratio, status: loadStatus(ratio) },
      recent: {
        runs: recent.length, km: rk, minutes: rmin, kmPerWeek: rk / (RECENT_DAYS / 7), runsPerWeek: recent.length / (RECENT_DAYS / 7),
        pace: rk > 0 ? rmin / rk : null, hr: rmin > 0 ? rhr / rmin : null, flags: flags, maxResid: maxResid,
        zones: aggregateZones(recent)
      },
      windowZones: aggregateZones(ms.filter(function (m) { return m.inWindow; })),
      last: last, daysSince: daysSince,
      baseline: { runs: base.length, usedAll: usedAll, scope: scope, model: fit ? "line" : "mean", fit: fit, baseHr: baseHr,
        from: base[0].date, to: base[base.length - 1].date },
      signals: []
    };
    if (userRows) { var p = RS.runningPattern(userRows, entry.id); model.pattern = p ? p.label : null; }
    if (flags) model.signals.push({ kind: "hr", text: flags + (flags === 1 ? " run" : " runs") + " ≥ +" + FLAG_BPM + " bpm above baseline" });
    if (model.acwr.status === "high") model.signals.push({ kind: "load", text: "Load spike: ratio " + ratio.toFixed(2) });
    if (daysSince >= GAP_DAYS) model.signals.push({ kind: "gap", text: "No run for " + daysSince + " days" });
    return model;
  }

  function buildModels(rows, role, tsMap, userRows) {
    var out = [];
    groupsFor(role).forEach(function (g) {
      g.athletes.forEach(function (e) {
        var m = athleteModel(rows, { id: e.id, goal: e.goal, status: e.status, group: g.name, groupId: g.id }, tsMap, userRows);
        if (m) out.push(m);
      });
    });
    return out;
  }

  function filterModels(models, f) {
    return models.filter(function (m) {
      return (!f.group || m.groupId === f.group) && (!f.goal || m.goal === f.goal) && (!f.status || m.status === f.status);
    });
  }

  function groupSummary(models) {
    var s = { athletes: models.length, runs: 0, km: 0, active7: 0, flags: 0, flaggedAthletes: 0, spikes: 0, gaps: 0 };
    models.forEach(function (m) {
      s.runs += m.recent.runs; s.km += m.recent.km; s.flags += m.recent.flags;
      if (m.recent.flags) s.flaggedAthletes++;
      if (m.daysSince < 7) s.active7++;
      if (m.acwr.status === "high") s.spikes++;
      if (m.daysSince >= GAP_DAYS) s.gaps++;
    });
    s.kmPerAthleteWeek = models.length ? s.km / models.length / (RECENT_DAYS / 7) : 0;
    return s;
  }

  var PRIORITY = {
    "Medical professional": { hr: 3, load: 2, gap: 1 },
    "Coach": { gap: 3, load: 2, hr: 1 }
  };
  function attentionScore(m, role) {
    var w = PRIORITY[role] || PRIORITY.Coach, top = 0;
    m.signals.forEach(function (s) { if (w[s.kind] > top) top = w[s.kind]; });
    return top * 100 + m.signals.length * 10 + Math.min(m.recent.flags, 9);
  }
  function byAttention(role) {
    return function (x, y) { return attentionScore(y, role) - attentionScore(x, role) || Number(x.id) - Number(y.id); };
  }
  function attentionList(models, role) {
    var w = PRIORITY[role] || PRIORITY.Coach;
    return models.filter(function (m) { return m.signals.length; }).sort(byAttention(role)).map(function (m) {
      var sig = m.signals.slice().sort(function (p, q) { return w[q.kind] - w[p.kind]; });
      return { model: m, signals: sig };
    });
  }

  function activityRows(models, opts) {
    var out = [];
    models.forEach(function (model) {
      if (opts.athlete && model.id !== opts.athlete) return;
      model.metrics.forEach(function (m) {
        if (opts.focus && m.focus !== opts.focus) return;
        if (opts.period === "4w" && !(m.day > END_DAY - RECENT_DAYS)) return;
        if (opts.period === "12w" && !m.inWindow) return;
        if (opts.show === "flagged" && !m.flag) return;
        if (opts.show === "series" && !m.hasSeries) return;
        out.push({ model: model, m: m });
      });
    });
    out.sort(function (x, y) { return y.m.day - x.m.day || Number(y.m.id) - Number(x.m.id); });
    return out;
  }

  function splitsOf(series) {
    var kms = [], d = 0, next = 1, cur = { t: 0, hr: 0 }, cum = [{ t: series[0][0], d: 0 }], i;
    for (i = 0; i < series.length - 1; i++) {
      var dt = series[i + 1][0] - series[i][0];
      if (!(dt > 0)) continue;
      var hr = series[i][1], dd = series[i][2] * dt / 60;
      while (dd > 0 && d + dd >= next) {
        var part = dt * (next - d) / dd;
        cur.t += part; cur.hr += hr * part;
        kms.push({ km: next, dist: 1, minutes: cur.t, pace: cur.t, hr: cur.t > 0 ? cur.hr / cur.t : hr, partial: false });
        dt -= part; dd -= next - d; d = next; next++; cur = { t: 0, hr: 0 };
      }
      d += dd; cur.t += dt; cur.hr += hr * dt;
      cum.push({ t: series[i + 1][0], d: d, hr: hr });
    }
    var rest = d - (next - 1);
    if (rest >= 0.2 && cur.t > 0) kms.push({ km: d, dist: rest, minutes: cur.t, pace: cur.t / rest, hr: cur.hr / cur.t, partial: true });
    var half = d / 2, h = [{ t: 0, hr: 0, d: 0 }, { t: 0, hr: 0, d: 0 }];
    for (i = 1; i < cum.length; i++) {
      var t0 = cum[i - 1].t, t1 = cum[i].t, d0 = cum[i - 1].d, d1 = cum[i].d, rate = cum[i].hr;
      if (d1 <= half) { h[0].t += t1 - t0; h[0].hr += rate * (t1 - t0); h[0].d += d1 - d0; }
      else if (d0 >= half) { h[1].t += t1 - t0; h[1].hr += rate * (t1 - t0); h[1].d += d1 - d0; }
      else {
        var f = (half - d0) / (d1 - d0), tm = t0 + f * (t1 - t0);
        h[0].t += tm - t0; h[0].hr += rate * (tm - t0); h[0].d += half - d0;
        h[1].t += t1 - tm; h[1].hr += rate * (t1 - tm); h[1].d += d1 - half;
      }
    }
    var halves = h.map(function (x) { return { km: x.d, minutes: x.t, pace: x.d > 0 ? x.t / x.d : null, hr: x.t > 0 ? x.hr / x.t : null }; });
    return { kms: kms, totalKm: d, halves: halves };
  }

  var FILTER_KEY = "runtracker_pro_filters";
  var LIST_STEP = 50;
  var state = {
    role: null, models: null, byId: {}, runById: {}, loading: null, error: null, token: 0,
    filters: { group: "", goal: "", status: "" },
    act: { athlete: "", period: "12w", show: "all", limit: LIST_STEP },
    athleteAct: { period: "12w", show: "all", limit: LIST_STEP },
    lastRoute: null
  };

  function getSession() {
    try { return JSON.parse(localStorage.getItem("runtracker_session")); } catch (e) { return null; }
  }
  function loadFilters() {
    var f = null;
    try { f = JSON.parse(localStorage.getItem(FILTER_KEY)); } catch (e) {}
    state.filters = f && f.role === state.role ? { group: f.group || "", goal: f.goal || "", status: f.status || "" } : { group: "", goal: "", status: "" };
  }
  function saveFilters() {
    try { localStorage.setItem(FILTER_KEY, JSON.stringify({ role: state.role, group: state.filters.group, goal: state.filters.goal, status: state.filters.status })); } catch (e) {}
  }

  function ensureModels() {
    if (state.models) return Promise.resolve(state.models);
    if (state.loading) return state.loading;
    var role = state.role;
    state.error = null;
    state.loading = Promise.all([
      loadWorkouts(),
      loadUsers().catch(function () { return null; }),
      loadTimeseries().catch(function () { return null; })
    ]).then(function (res) {
      if (role !== state.role) return state.models;
      state.models = buildModels(res[0], role, res[2], res[1]);
      state.byId = {}; state.runById = {};
      state.models.forEach(function (m) {
        state.byId[m.id] = m;
        m.metrics.forEach(function (r) { state.runById[r.id] = { model: m, m: r }; });
      });
      state.ts = res[2];
      return state.models;
    }).catch(function (err) {
      state.loading = null;
      state.error = err;
      throw err;
    });
    return state.loading;
  }

  function parseHash() {
    var h = typeof location !== "undefined" ? location.hash.replace(/^#/, "") : "", q = {}, qi = h.indexOf("?");
    if (qi >= 0) {
      h.slice(qi + 1).split("&").forEach(function (kv) {
        var p = kv.split("=");
        if (p[0]) q[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || "");
      });
      h = h.slice(0, qi);
    }
    var parts = h.split("/");
    if (parts[0] === "athletes") return { name: "athletes", nav: "athletes" };
    if (parts[0] === "activities") return { name: "activities", nav: "activities", query: q };
    if (parts[0] === "athlete" && parts[1]) return { name: "athlete", nav: "athletes", id: parts[1] };
    if (parts[0] === "activity" && parts[1]) return { name: "activity", nav: "activities", id: parts[1] };
    return { name: "overview", nav: "overview" };
  }

  function setNav(nav) {
    document.querySelectorAll("#main-nav a").forEach(function (a) {
      var key = a.dataset.proSection || (a.dataset.section === "dashboard" ? "overview" : "");
      var on = key === nav;
      a.classList.toggle("active", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
  }
  function setHeader(title, sub) {
    document.getElementById("page-title").textContent = title;
    var p = document.getElementById("page-sub");
    if (p) { p.textContent = sub || ""; p.hidden = !sub; }
  }

  function route(session) {
    session = session || getSession();
    if (!session || !session.role) return;
    var box = document.getElementById("pro-root");
    if (!box) return;
    if (state.role !== session.role) {
      state.role = session.role; state.models = null; state.loading = null; state.error = null;
      loadFilters();
      state.act = { athlete: "", period: "12w", show: "all", limit: LIST_STEP };
    }
    box.hidden = false;
    var r = parseHash(), token = ++state.token;
    setNav(r.nav);
    if (!state.models) {
      setHeader(r.name === "overview" ? "Group overview" : "Loading…", "");
      box.textContent = "";
      var msg = el("section", "card pro-loading");
      msg.appendChild(el("p", "card__text", state.error
        ? "Could not load the athlete data: " + state.error.message + ". If you opened this page as a local file, serve the folder with a static web server instead."
        : "Loading the training data of your athletes…"));
      box.appendChild(msg);
      if (state.error) return;
      ensureModels().then(function () { if (token === state.token) route(session); },
        function () { if (token === state.token) route(session); });
      return;
    }
    var key = r.name + "/" + (r.id || "");
    if (state.lastRoute !== key && typeof window !== "undefined" && window.scrollTo) window.scrollTo(0, 0);
    state.lastRoute = key;
    render(r);
  }

  function render(r) {
    var box = document.getElementById("pro-root");
    box.textContent = "";
    if (r.name === "athletes") renderAthletes(box);
    else if (r.name === "activities") renderActivities(box, r.query || {});
    else if (r.name === "athlete") renderAthlete(box, r.id);
    else if (r.name === "activity") renderActivity(box, r.id);
    else renderOverview(box);
  }
  function rerender() { if (!document.getElementById("pro-root").hidden) render(parseHash()); }

  function reset() {
    state.role = null; state.models = null; state.loading = null; state.lastRoute = null;
    try { localStorage.removeItem(FILTER_KEY); } catch (e) {}
    var box = document.getElementById("pro-root");
    if (box) { box.textContent = ""; box.hidden = true; }
    var p = document.getElementById("page-sub");
    if (p) p.hidden = true;
  }

  function visibleModels() { return filterModels(state.models, state.filters); }
  function fmtDate(day) { return RS.fmtDay(day); }
  function shortDate(day) { var p = RS.fmtDay(day).split(" "); return p[0] + " " + p[1]; }
  function km1(x) { return (Math.round(x * 10) / 10).toFixed(1); }
  function signed1(x) { return (x >= 0 ? "+" : "−") + Math.abs(Math.round(x * 10) / 10).toFixed(1); }
  function athleteName(m) { return "Athlete " + m.id; }
  function baselineText(model) {
    var b = model.baseline, runs = b.runs + (b.runs === 1 ? " run" : " runs");
    var where = b.scope === "recent" ? runs + " in the " + BASELINE_WEEKS + " weeks before " + fmtDate(WINDOW_START)
      : b.scope === "earlier" ? "all " + runs + " before " + fmtDate(WINDOW_START) : runs + " including the last 12 weeks (too few earlier runs)";
    return (b.model === "line" ? "fitted on " : "the mean of ") + where;
  }
  var FOCUS_KEY = { "Continuous": "Continuous", "Stop-and-go": "StopAndGo" };
  function runFocusChip(m) { return focusChip(FOCUS_KEY[m.focus] || ""); }
  function signalChip(s) { return el("span", "chip " + (s.kind === "hr" ? "chip--flag" : "chip--warn"), s.text); }
  function arrow() {
    var img = el("img", "run-go");
    img.src = "img/arrow-right.svg"; img.width = 19; img.height = 19; img.alt = "";
    return img;
  }
  function backLink(href, text) {
    var a = el("a", "back-link pro-back");
    a.href = href;
    var img = el("img");
    img.src = "img/arrow-left.svg"; img.width = 19; img.height = 19; img.alt = "";
    a.appendChild(img);
    a.appendChild(document.createTextNode(text));
    return a;
  }
  function whyButton(card) {
    var b = el("button", "btn-why", "i");
    b.type = "button"; b.title = "Why this?";
    b.setAttribute("aria-label", "Why this? " + card.title);
    b.setAttribute("aria-haspopup", "dialog");
    b.addEventListener("click", function () { openReason(card); });
    return b;
  }
  function proCard(title, sub, reasonKey, cls) {
    var card = el("section", "card" + (cls ? " " + cls : "")), head = el("div", "card__head"), txt = el("div");
    txt.appendChild(el("h2", "card__title", title));
    if (sub) txt.appendChild(el("p", "card__sub", sub));
    head.appendChild(txt);
    if (reasonKey && PRO_REASONS[reasonKey]) head.appendChild(whyButton({ title: title, reason: PRO_REASONS[reasonKey] }));
    card.appendChild(head);
    return card;
  }
  function innerWidth(card) { return Math.max(260, Math.min((card.clientWidth || 640) - 48, 1100)); }
  function selectEl(label, options, value, onChange) {
    var lab = el("label", "", label), sel = el("select", "text-input");
    function add(parent, o) {
      var opt = el("option", "", o[1]);
      opt.value = o[0];
      if (o[0] === value) opt.selected = true;
      parent.appendChild(opt);
    }
    options.forEach(function (o) {
      if (!o.group) { add(sel, o); return; }
      var og = el("optgroup");
      og.label = o.group;
      o.options.forEach(function (x) { add(og, x); });
      sel.appendChild(og);
    });
    sel.addEventListener("change", function () { onChange(sel.value); });
    lab.appendChild(sel);
    return lab;
  }

  function filterBar() {
    var f = state.filters, bar = el("div", "run-filters pro-toolbar");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Filter athletes");
    function set(k) { return function (v) { f[k] = v; saveFilters(); state.act.athlete = ""; rerender(); }; }
    bar.appendChild(selectEl("Group", [["", "All athletes"]].concat(groupsFor(state.role).map(function (g) { return [g.id, g.name]; })), f.group, set("group")));
    bar.appendChild(selectEl("Goal", [["", "Any goal"]].concat(GOALS.map(function (g) { return [g, g]; })), f.goal, set("goal")));
    bar.appendChild(selectEl("Training status", [["", "Any status"]].concat(STATUSES.map(function (s) { return [s, s]; })), f.status, set("status")));
    if (f.group || f.goal || f.status) {
      var clear = el("button", "btn btn--ghost", "Clear filters");
      clear.type = "button";
      clear.addEventListener("click", function () { state.filters = { group: "", goal: "", status: "" }; saveFilters(); rerender(); });
      bar.appendChild(clear);
    }
    var n = visibleModels().length;
    bar.appendChild(el("span", "pro-count", n + " of " + state.models.length + " athletes"));
    return bar;
  }
  function emptyCard(text) {
    var c = el("section", "card empty-card");
    c.appendChild(el("p", "card__text", text));
    return c;
  }
  function simulatedNote() {
    return el("p", "pro-note", "Prototype: the dataset has no coaches, patients or groups, so the athletes are fixed random samples of real Endomondo runners. " +
      "Their goals and training status are simulated. Figures run up to " + fmtDate(END_DAY) + ", the last day in the dataset.");
  }

  function renderOverview(box) {
    setHeader("Group overview", "How your athletes trained in the 12 weeks up to " + fmtDate(END_DAY) + ".");
    box.appendChild(filterBar());
    var ms = visibleModels();
    if (!ms.length) { box.appendChild(emptyCard("No athletes match these filters.")); return; }
    box.appendChild(summaryCard(ms));
    box.appendChild(heatmapCard(ms));
    box.appendChild(simulatedNote());
  }

  function summaryCard(ms) {
    var s = groupSummary(ms);
    var card = proCard("Last 28 days", null);
    var row = el("div", "stat-row");
    row.appendChild(statEl("Athletes", String(s.athletes), "", "in this view"));
    row.appendChild(statEl("Distance", km1(s.kmPerAthleteWeek), "km/wk", "per athlete"));
    row.appendChild(statEl("Ran in the last 7 days", s.active7 + "/" + s.athletes, "", s.gaps ? s.gaps + " with no run for " + GAP_DAYS + "+ days" : "no long gaps"));
    var need = attentionList(ms, state.role).length, st = statEl("Need attention", need + "/" + s.athletes, "");
    var go = el("a", "stat__note", "See Athletes");
    go.href = "#athletes";
    st.appendChild(go);
    row.appendChild(st);
    card.appendChild(row);
    return card;
  }

  function heatmapCard(ms) {
    var card = proCard("Weekly distance per athlete", "Kilometres per week, last 12 weeks. Select an athlete to open their page.", "heatmap", "pro-hm-card");
    var tip = el("div", "chart-tip");
    tip.hidden = true;
    card.appendChild(tip);
    var grid = el("div", "hm");
    grid.appendChild(el("span", "hm-week hm-corner", "Athlete"));
    ms[0].weeks.forEach(function (w, i) {
      var back = WEEKS - 1 - i;
      grid.appendChild(el("span", "hm-week" + (back % 4 ? " hm-week--minor" : ""), back % 2 ? "" : shortDate(w.monday)));
    });
    ms.forEach(function (m) {
      var name = el("a", "hm-name", m.id);
      name.href = "#athlete/" + m.id;
      name.title = athleteName(m) + " · " + m.goal + " · " + m.status;
      name.setAttribute("aria-label", athleteName(m) + ": " + m.weeks.map(function (w) { return shortDate(w.monday) + " " + km1(w.km) + " km"; }).join(", "));
      grid.appendChild(name);
      m.weeks.forEach(function (w) {
        var cell = el("span", "hm-cell hm-" + (w.runs ? kmLevel(w.km) : 0));
        if (w.flags) cell.appendChild(el("i", "hm-flag"));
        var lines = ["Week of " + fmtDate(w.monday), w.runs ? w.runs + (w.runs === 1 ? " run · " : " runs · ") + km1(w.km) + " km · " + Math.round(w.minutes) + " min" : "No runs"];
        if (w.flags) lines.push(w.flags + (w.flags === 1 ? " run" : " runs") + " ≥ +" + FLAG_BPM + " bpm above baseline");
        lines.unshift(athleteName(m));
        attachStreakTip(card, tip, cell, lines);
        grid.appendChild(cell);
      });
    });
    card.appendChild(grid);
    var legend = el("div", "hm-legend");
    ["0 km", "< " + KM_BINS[0], KM_BINS[0] + "–" + KM_BINS[1], KM_BINS[1] + "–" + KM_BINS[2], KM_BINS[2] + "+ km"].forEach(function (t, i) {
      var step = el("span", "hm-scale");
      step.appendChild(el("i", "hm-cell hm-" + i));
      step.appendChild(document.createTextNode(t));
      legend.appendChild(step);
    });
    var fl = el("span", "hm-scale");
    fl.appendChild(el("i", "hm-flag"));
    fl.appendChild(document.createTextNode("Week with a heart-rate flag"));
    legend.appendChild(fl);
    card.appendChild(legend);
    card.appendChild(tableView(["Athlete"].concat(ms[0].weeks.map(function (w) { return shortDate(w.monday); })),
      ms.map(function (m) {
        return [m.id].concat(m.weeks.map(function (w) { return w.runs ? km1(w.km) + (w.flags ? " (flag)" : "") : "–"; }));
      })));
    return card;
  }

  function athleteItem(m, signals) {
    var li = el("li"), a = el("a", "pro-alert"), txt = el("div"), r = m.recent;
    a.href = "#athlete/" + m.id;
    txt.appendChild(el("b", "", athleteName(m)));
    txt.appendChild(el("span", "meta", m.group + " · " + m.goal + " · " + m.status));
    var recent = r.runs ? r.runsPerWeek.toFixed(1) + " runs/wk · " + km1(r.kmPerWeek) + " km/wk" : "No runs in the last 28 days";
    txt.appendChild(el("span", "meta", recent + " · latest run " + shortDate(m.last.day) + " (" + m.daysSince + " d ago)"));
    a.appendChild(txt);
    a.appendChild(arrow());
    if (signals.length) {
      var chips = el("div", "chips");
      signals.forEach(function (s) { chips.appendChild(signalChip(s)); });
      a.appendChild(chips);
    }
    li.appendChild(a);
    return li;
  }
  function athleteList(items) {
    var ul = el("ul", "pro-alerts pro-alerts--grid");
    items.forEach(function (it) { ul.appendChild(athleteItem(it.model, it.signals)); });
    return ul;
  }
  function renderAthletes(box) {
    setHeader("Athletes", "Select an athlete to inspect their training, heart rate and runs.");
    box.appendChild(filterBar());
    var ms = visibleModels();
    if (!ms.length) { box.appendChild(emptyCard("No athletes match these filters.")); return; }
    var medical = state.role === "Medical professional", list = attentionList(ms, state.role);
    var card = proCard("Needs attention", (medical ? "Heart-rate flags first, then load spikes and gaps." : "Gaps in training first, then load spikes and heart-rate flags."), "attention");
    if (list.length) card.appendChild(athleteList(list));
    else card.appendChild(el("p", "card__text", "Nothing stands out: no heart-rate flags, load spikes or gaps of " + GAP_DAYS + "+ days in this view."));
    card.appendChild(el("p", "insight pro-insight", "Signals to read with your own knowledge of the athlete, not diagnoses."));
    box.appendChild(card);
    var rest = ms.filter(function (m) { return !m.signals.length; }).sort(function (x, y) { return Number(x.id) - Number(y.id); });
    if (rest.length) {
      var other = proCard(list.length ? "Other athletes" : "All athletes", "No signals in the last 28 days.");
      other.appendChild(athleteList(rest.map(function (m) { return { model: m, signals: [] }; })));
      box.appendChild(other);
    }
    box.appendChild(simulatedNote());
  }

  function renderAthlete(box, id) {
    var m = state.byId[id];
    if (!m) {
      setHeader("Athlete not found", "");
      box.appendChild(backLink("#athletes", "Athletes"));
      box.appendChild(emptyCard("Athlete " + id + " is not one of your supervised athletes."));
      return;
    }
    setHeader(athleteName(m), m.group + " · " + m.goal + " · " + m.status);
    box.appendChild(backLink("#athletes", "Athletes"));
    var prof = proCard("Last 28 days", null);
    if (m.signals.length) {
      var chips = el("div", "chips");
      m.signals.forEach(function (s) { chips.appendChild(signalChip(s)); });
      prof.appendChild(chips);
    }
    var r = m.recent, row = el("div", "stat-row");
    row.appendChild(statEl("Runs", String(r.runs), "", r.runsPerWeek.toFixed(1) + " per week"));
    row.appendChild(statEl("Distance", km1(r.kmPerWeek), "km/wk", km1(r.km) + " km in total"));
    row.appendChild(statEl("Pace", r.pace ? RS.fmtPace(r.pace) : "–", r.pace ? "/km" : ""));
    row.appendChild(statEl("Avg. HR", r.hr ? String(Math.round(r.hr)) : "–", r.hr ? "bpm" : ""));
    row.appendChild(statEl("Load ratio", m.acwr.ratio === null ? "–" : m.acwr.ratio.toFixed(2), "", m.acwr.status === "n/a" ? "no load in 28 days" : m.acwr.status + " (7 d / 28 d)"));
    row.appendChild(statEl("Latest run", shortDate(m.last.day), "", m.daysSince === 0 ? "on the last data day" : m.daysSince + (m.daysSince === 1 ? " day" : " days") + " before " + shortDate(END_DAY)));
    prof.appendChild(row);
    box.appendChild(prof);

    var two = el("div", "ov-row ov-row--even");
    box.appendChild(two);
    two.appendChild(weeklyKmCard(m));
    var zc = proCard("Time in heart-rate zones", "Last 28 days against the whole 12-week window.", "intensity");
    var zr = [];
    if (r.zones) zr.push({ label: "Last 28 days", low: r.zones.low, mod: r.zones.mod, high: r.zones.high });
    if (m.windowZones) zr.push({ label: "12 weeks", low: m.windowZones.low, mod: m.windowZones.mod, high: m.windowZones.high });
    if (zr.length) zc.appendChild(zonesEl(zr)); else zc.appendChild(el("p", "card__text", "No runs in the last 12 weeks."));
    zc.appendChild(el("p", "cmp-note", "Share of max heart rate (" + Math.round(m.ref) + " bpm): low < 80 %, moderate 80–90 %, high ≥ 90 %. Mostly estimated from run averages."));
    two.appendChild(zc);

    var sc = proCard("Heart rate against speed", "Each dot is a run. The line is this athlete's usual heart rate at each speed, " + baselineText(m) + ". Only runs of the last 12 weeks are flagged.", "baseline");
    box.appendChild(sc);
    var pts = m.metrics.filter(function (x) { return x.day > WINDOW_START - 52 * 7; }).map(function (x) {
      return { id: x.id, date: x.date, speed: x.speed, pace: x.pace, hr: x.hrMean, expected: x.expected, resid: x.resid,
        group: x.inWindow ? "latest" : "earlier", flag: x.flag };
    });
    if (pts.length >= 2) {
      var chart = strainScatterChart({ model: m.baseline.model, fit: m.baseline.fit, baseHr: m.baseline.baseHr, flagBpm: FLAG_BPM, points: pts }, innerWidth(sc), " ");
      var dup = chart.querySelector(".chart-note");
      if (dup) dup.remove();
      sc.appendChild(chart);
    }

    var ac = proCard("Activities", "Newest first. Select a run for the full analysis.");
    box.appendChild(ac);
    var o = state.athleteAct;
    var bar = el("div", "run-filters");
    bar.appendChild(selectEl("Period", [["4w", "Last 28 days"], ["12w", "Last 12 weeks"], ["all", "All runs"]], o.period, function (v) { o.period = v; o.limit = LIST_STEP; rerender(); }));
    bar.appendChild(selectEl("Show", [["all", "All runs"], ["flagged", "Heart-rate flags only"], ["series", "With time series"]], o.show, function (v) { o.show = v; o.limit = LIST_STEP; rerender(); }));
    ac.appendChild(bar);
    var rows = activityRows([m], { period: o.period, show: o.show });
    ac.appendChild(activityTable(rows, { athlete: true, limit: o.limit, more: function () { o.limit += LIST_STEP; rerender(); } }));
  }

  function weeklyKmCard(m) {
    var card = proCard("Weekly distance", "Kilometres per week, last 12 weeks. A dot marks a week with a run ≥ +" + FLAG_BPM + " bpm above baseline.");
    var max = 0;
    m.weeks.forEach(function (w) { if (w.km > max) max = w.km; });
    var chart = el("div", "km-cols");
    chart.style.gridTemplateColumns = "repeat(" + WEEKS + ", minmax(0, 1fr))";
    chart.setAttribute("role", "img");
    chart.setAttribute("aria-label", "Kilometres per week: " + m.weeks.map(function (w) { return shortDate(w.monday) + " " + km1(w.km) + " km"; }).join(", "));
    m.weeks.forEach(function (w, i) {
      var col = el("div", "km-col");
      col.title = "Week of " + fmtDate(w.monday) + ": " + km1(w.km) + " km" + (w.runs ? " in " + w.runs + (w.runs === 1 ? " run" : " runs") : " (no runs)") +
        (w.flags ? ", " + w.flags + " flagged" : "");
      var val = el("span", "km-val", w.runs ? String(Math.round(w.km)) : "–");
      if (w.flags) val.appendChild(el("i", "km-flag"));
      col.appendChild(val);
      var track = el("div", "km-track"), fill = el("div", "km-fill");
      fill.style.height = (max > 0 ? Math.max(w.km / max * 100, w.km > 0 ? 3 : 0) : 0) + "%";
      track.appendChild(fill);
      col.appendChild(track);
      col.appendChild(el("span", "km-week", i % 2 === (WEEKS - 1) % 2 ? shortDate(w.monday) : ""));
      chart.appendChild(col);
    });
    card.appendChild(chart);
    return card;
  }

  function renderActivities(box, query) {
    var o = state.act;
    if (query.show) { o.show = query.show; o.period = query.period || "all"; o.limit = LIST_STEP; }
    if (query.athlete) o.athlete = query.athlete;
    setHeader("Activities", "The runs of your athletes as one collection. Select a run for the full analysis.");
    var groups = groupsFor(state.role);
    if (o.athlete && o.athlete.indexOf("g:") !== 0 && !state.byId[o.athlete]) o.athlete = "";
    var who = [["", "All athletes"]].concat(groups.map(function (g) { return ["g:" + g.id, g.name]; }));
    groups.forEach(function (g) {
      who.push({ group: g.name, options: filterModels(state.models, { group: g.id }).map(function (m) { return [m.id, athleteName(m)]; }) });
    });
    var bar = el("div", "run-filters pro-toolbar");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Filter runs");
    function set(k) { return function (v) { o[k] = v; o.limit = LIST_STEP; rerender(); }; }
    bar.appendChild(selectEl("Athletes", who, o.athlete, set("athlete")));
    bar.appendChild(selectEl("Period", [["4w", "Last 28 days"], ["12w", "Last 12 weeks"], ["all", "All runs"]], o.period, set("period")));
    bar.appendChild(selectEl("Show", [["all", "All runs"], ["flagged", "Heart-rate flags only"], ["series", "With time series"]], o.show, set("show")));
    box.appendChild(bar);
    var ms = !o.athlete ? state.models : o.athlete.indexOf("g:") === 0 ? filterModels(state.models, { group: o.athlete.slice(2) }) : [state.byId[o.athlete]];
    var card = proCard("Runs", "Newest first. FLAG: heart rate at least " + FLAG_BPM + " bpm above the athlete's usual for that speed.");
    box.appendChild(card);
    var rows = activityRows(ms, { period: o.period, show: o.show });
    card.appendChild(activityTable(rows, { limit: o.limit, more: function () { o.limit += LIST_STEP; rerender(); } }));
  }

  function activityTable(rows, opts) {
    var wrap = el("div");
    if (!rows.length) { wrap.appendChild(el("p", "run-list__msg pro-empty-list", "No runs match these filters.")); return wrap; }
    wrap.appendChild(el("p", "activity-count", rows.length + (rows.length === 1 ? " run" : " runs") + (rows.length > opts.limit ? ", showing the newest " + opts.limit : "")));
    var scroll = el("div", "table-scroll"), table = el("table", "data-table pro-table"), thead = el("thead"), tr = el("tr");
    var cols = [["Date", ""]].concat(opts.athlete ? [] : [["Athlete", ""]]).concat([["Distance", "num"], ["Duration", "num"], ["Pace", "num"], ["Avg. HR", "num"], ["vs baseline", "num"], ["", ""]]);
    cols.forEach(function (c) { tr.appendChild(el("th", c[1], c[0])); });
    thead.appendChild(tr);
    table.appendChild(thead);
    var tbody = el("tbody");
    rows.slice(0, opts.limit).forEach(function (it) {
      var m = it.m, row = el("tr", "data-row"), a = el("a", "", fmtDate(m.day));
      a.href = "#activity/" + m.id;
      a.setAttribute("aria-label", "Open run of " + fmtDate(m.day) + " by athlete " + it.model.id);
      var td = el("td");
      td.appendChild(a);
      row.appendChild(td);
      if (!opts.athlete) row.appendChild(el("td", "", it.model.id));
      row.appendChild(el("td", "num", km1(m.km) + " km"));
      row.appendChild(el("td", "num", Math.round(m.minutes) + " min"));
      row.appendChild(el("td", "num", RS.fmtPace(m.pace) + " /km"));
      row.appendChild(el("td", "num", Math.round(m.hrMean) + " bpm"));
      var rc = el("td", "num" + (m.flag ? " pro-flagged" : " pro-muted"), signed1(m.resid) + " bpm");
      if (m.flag) { rc.appendChild(document.createTextNode(" ")); rc.appendChild(el("em", "badge", "FLAG")); }
      if (!m.inWindow) rc.title = "Before the 12-week window: not flagged";
      row.appendChild(rc);
      var dc = el("td");
      if (m.hasSeries) dc.appendChild(el("span", "chip chip--positive", "Time series"));
      row.appendChild(dc);
      row.addEventListener("click", function (e) { if (!e.target.closest("a")) location.hash = "#activity/" + m.id; });
      tbody.appendChild(row);
    });
    table.appendChild(tbody);
    scroll.appendChild(table);
    wrap.appendChild(scroll);
    if (rows.length > opts.limit) {
      var more = el("button", "btn btn--ghost pro-more", "Show " + Math.min(LIST_STEP, rows.length - opts.limit) + " more");
      more.type = "button";
      more.addEventListener("click", opts.more);
      wrap.appendChild(more);
    }
    return wrap;
  }

  function renderActivity(box, id) {
    var hit = state.runById[id];
    if (!hit) {
      setHeader("Run not found", "");
      box.appendChild(backLink("#activities", "Activities"));
      box.appendChild(emptyCard("Run " + id + " is not in your athletes' activities."));
      return;
    }
    var model = hit.model, m = hit.m;
    setHeader("Run on " + fmtDate(m.day), athleteName(model) + " · " + model.group + " · " + model.goal + " · " + model.status);
    box.appendChild(backLink("#athlete/" + model.id, athleteName(model)));

    var top = proCard("Summary", null);
    var chips = el("div", "chips");
    chips.appendChild(runFocusChip(m));
    if (m.flag) chips.appendChild(el("span", "chip chip--flag", "Heart rate " + signed1(m.resid) + " bpm above baseline"));
    if (!m.inWindow) chips.appendChild(el("span", "chip", "Before the 12-week window"));
    top.appendChild(chips);
    var row = el("div", "stat-row");
    row.appendChild(statEl("Distance", km1(m.km), "km"));
    row.appendChild(statEl("Duration", String(Math.round(m.minutes)), "min"));
    row.appendChild(statEl("Pace", RS.fmtPace(m.pace), "/km"));
    row.appendChild(statEl("Avg. HR", String(Math.round(m.hrMean)), "bpm"));
    row.appendChild(statEl("Max HR", isNaN(m.hrMax) ? "–" : String(Math.round(m.hrMax)), "bpm"));
    row.appendChild(statEl("Ascent", String(Math.round(m.ascent)), "m"));
    top.appendChild(row);
    box.appendChild(top);

    var two = el("div", "ov-row ov-row--even");
    box.appendChild(two);
    var bc = proCard("Heart rate against baseline", "The athlete's usual heart rate at this speed, " + baselineText(model) + ".", "baseline");
    var zc = proCard("Time in heart-rate zones", "This run against the athlete's 12-week average.", "intensity");
    two.appendChild(bc);
    two.appendChild(zc);
    bc.appendChild(baselineBullet(m, innerWidth(bc)));
    bc.appendChild(el("p", "card__text pro-baseline-text", "Usually about " + Math.round(m.expected) + " bpm at " + RS.fmtPace(m.pace) + " /km; this run averaged " +
      Math.round(m.hrMean) + " bpm (" + signed1(m.resid) + " bpm)." + (m.inWindow ? "" : " Runs before the 12-week window are not flagged.")));

    var zr = [{ label: "This run", low: m.zones.low, mod: m.zones.mod, high: m.zones.high }];
    if (model.windowZones) zr.push({ label: "12-week average", low: model.windowZones.low, mod: model.windowZones.mod, high: model.windowZones.high });
    zc.appendChild(zonesEl(zr));
    zc.appendChild(el("p", "cmp-note", "Share of max heart rate (" + Math.round(model.ref) + " bpm)" +
      (m.zoneSource === "TimeSeriesZones" ? ", measured from the time series." : ", estimated from the run's average.")));

    var series = m.hasSeries && state.ts ? state.ts[m.id] : null;
    var tc = proCard("Pace, heart rate and elevation", series ? "One time axis. Hover, or use the arrow keys, to read all three at one moment." : null, series ? "timeline" : null);
    box.appendChild(tc);
    if (!series) {
      tc.appendChild(el("p", "card__text", "This run has only summary values. 120 of the 69,992 runs in this prototype carry a recorded time series; those show the timeline and per-kilometre splits."));
      var link = el("a", "btn btn--ghost pro-series-link", "Show runs with a time series");
      link.href = "#activities?show=series&period=all";
      tc.appendChild(link);
      return;
    }
    tc.appendChild(timelineChart(series, model.ref, innerWidth(tc), m));
    var sp = proCard("Splits", "Time per kilometre and the two halves of the run.", "splits");
    box.appendChild(sp);
    drawSplits(sp, splitsOf(series), m);
  }

  function baselineBullet(m, W) {
    var wrap = el("div", "chart pro-bullet"), H = 74, ml = 12, mr = 12, y = 34;
    var lo = Math.min(m.expected - 15, m.hrMean - 5), hi = Math.max(m.expected + 15, m.hrMean + 5);
    var t = niceTicks(lo, hi, 6);
    function X(v) { return ml + (v - t.lo) / (t.hi - t.lo) * (W - ml - mr); }
    var svg = svgEl("svg", { width: W, height: H, viewBox: "0 0 " + W + " " + H, role: "img",
      "aria-label": "Usual heart rate at this speed " + Math.round(m.expected) + " bpm; this run " + Math.round(m.hrMean) + " bpm (" + signed1(m.resid) + " bpm)" + (m.flag ? ", flagged." : ".") });
    svg.appendChild(svgEl("rect", { x: X(m.expected + FLAG_BPM), y: y - 14, width: Math.max(X(t.hi) - X(m.expected + FLAG_BPM), 0), height: 28, rx: 4 }, "flag-zone"));
    svg.appendChild(svgEl("line", { x1: X(t.lo), x2: X(t.hi), y1: y, y2: y }, "axis"));
    t.ticks.forEach(function (v) {
      svg.appendChild(svgEl("line", { x1: X(v), x2: X(v), y1: y + 14, y2: y + 18 }, "axis"));
      svg.appendChild(svgText(X(v), y + 31, String(v), "middle"));
    });
    svg.appendChild(svgEl("line", { x1: X(m.expected), x2: X(m.expected), y1: y - 14, y2: y + 14 }, "trend"));
    svg.appendChild(svgText(X(m.expected), y - 19, "usual " + Math.round(m.expected), "middle", "strong halo"));
    svg.appendChild(svgEl("circle", { cx: X(m.hrMean), cy: y, r: 7 }, "dot " + (m.flag ? "dot--flag" : "dot--latest")));
    var right = X(m.hrMean) > W / 2;
    svg.appendChild(svgText(X(m.hrMean) + (right ? -12 : 12), y + 4, "this run " + Math.round(m.hrMean), right ? "end" : "start", "strong halo"));
    svg.appendChild(svgText(X(t.hi) - 4, y - 19 + (Math.abs(X(t.hi) - X(m.expected)) < 90 ? 46 : 0), "flag ≥ +" + FLAG_BPM, "end"));
    wrap.appendChild(svg);
    wrap.appendChild(legendEl([
      { cls: "line key-trend", label: "Usual HR at this speed" },
      { cls: "dot " + (m.flag ? "key-flag" : "key-latest"), label: "This run (bpm)" },
      { cls: "zone key-flag-zone", label: "Flag band (≥ +" + FLAG_BPM + " bpm)" }
    ]));
    return wrap;
  }

  function binSeries(s, nBins) {
    var t0 = s[0][0], size = (s[s.length - 1][0] - t0) / nBins || 1, bins = [], out = [];
    for (var b = 0; b < nBins; b++) bins.push({ n: 0, t: 0, hn: 0, hr: 0, sp: 0, al: 0 });
    s.forEach(function (q) {
      var bin = bins[Math.min(nBins - 1, Math.floor((q[0] - t0) / size))];
      bin.n++; bin.t += q[0]; bin.sp += q[2]; bin.al += q[3];
      if (q[1] !== null && !isNaN(q[1])) { bin.hn++; bin.hr += q[1]; }
    });
    bins.forEach(function (bin) { if (bin.n) out.push([bin.t / bin.n, bin.hn ? bin.hr / bin.hn : null, bin.sp / bin.n, bin.al / bin.n]); });
    return out;
  }

  function timelineChart(raw, ref, W, m) {
    var s = binSeries(raw, Math.min(48, Math.max(12, Math.round(W / 22))));
    var wrap = el("div", "chart pro-timeline");
    var ml = 54, mr = 16, top = 6, titleH = 18, ph = 92, gap = 14, axisH = 34;
    var panels = [
      { title: "Pace (min/km, faster is higher)", cls: "tl-pace", get: function (p) { return p[2] >= MIN_RUN_KMH ? 60 / p[2] : null; }, invert: true, fmt: function (v) { return RS.fmtPace(v); }, robust: true, avg: m && m.speed >= MIN_RUN_KMH ? 60 / m.speed : null },
      { title: "Heart rate (bpm)", cls: "tl-hr", get: function (p) { return p[1]; }, fmt: function (v) { return String(Math.round(v)); }, refs: [[0.8 * ref, "80 % HRmax"], [0.9 * ref, "90 % HRmax"]], avg: m ? m.hrMean : null },
      { title: "Elevation (m)", cls: "tl-alt", get: function (p) { return p[3]; }, fmt: function (v) { return String(Math.round(v)); }, area: true, minSpan: 10 }
    ];
    var H = top + panels.length * (titleH + ph) + (panels.length - 1) * gap + axisH;
    var t0 = s[0][0], t1 = s[s.length - 1][0], span = Math.max(t1 - t0, 1), xt = niceTicks(0, span, 6);
    function X(t) { return ml + (t - t0) / span * (W - ml - mr); }
    var svg = svgEl("svg", { width: W, height: H, viewBox: "0 0 " + W + " " + H, role: "img",
      "aria-label": "Pace, heart rate and elevation over " + Math.round(t1 - t0) + " minutes; table view below." });
    var hoverDots = [];
    panels.forEach(function (p, k) {
      var py = top + k * (titleH + ph + gap) + titleH;
      var vals = s.map(p.get).filter(function (v) { return v !== null && !isNaN(v); }).sort(function (x, y) { return x - y; });
      var lo = vals[0], hi = vals[vals.length - 1];
      if (p.robust) { lo = vals[Math.floor(0.03 * (vals.length - 1))]; hi = vals[Math.ceil(0.97 * (vals.length - 1))]; }
      if (p.refs) p.refs.forEach(function (r) { if (r[0] > hi && r[0] - hi < 15) hi = r[0]; });
      if (p.minSpan && hi - lo < p.minSpan) { var c = (hi + lo) / 2; lo = c - p.minSpan / 2; hi = c + p.minSpan / 2; }
      var yt = niceTicks(lo, hi === lo ? lo + 1 : hi, 3);
      p.lo = yt.lo; p.hi = yt.hi; p.py = py;
      p.Y = function (v) {
        var f = (Math.min(Math.max(v, yt.lo), yt.hi) - yt.lo) / (yt.hi - yt.lo);
        return py + (p.invert ? f : 1 - f) * ph;
      };
      svg.appendChild(svgText(ml, py - 6, p.title, "start", "strong"));
      yt.ticks.forEach(function (v) {
        svg.appendChild(svgEl("line", { x1: ml, x2: W - mr, y1: p.Y(v), y2: p.Y(v) }, "grid"));
        svg.appendChild(svgText(ml - 6, p.Y(v) + 4, p.fmt(v), "end"));
      });
      if (p.refs) p.refs.forEach(function (r) {
        if (r[0] < yt.lo || r[0] > yt.hi) return;
        svg.appendChild(svgEl("line", { x1: ml, x2: W - mr, y1: p.Y(r[0]), y2: p.Y(r[0]) }, "zone-ref"));
        svg.appendChild(svgText(W - mr - 2, p.Y(r[0]) - 3, r[1], "end", "halo"));
      });
      if (p.avg !== null && p.avg !== undefined && p.avg >= yt.lo && p.avg <= yt.hi) {
        svg.appendChild(svgEl("line", { x1: ml, x2: W - mr, y1: p.Y(p.avg), y2: p.Y(p.avg) }, "tl-avg"));
        svg.appendChild(svgText(ml + 4, p.Y(p.avg) - 3, "run avg " + p.fmt(p.avg), "start", "halo"));
      }
      var d = "", area = "", open = false, firstX = null, lastX = null;
      s.forEach(function (q) {
        var v = p.get(q);
        if (v === null || isNaN(v)) { open = false; return; }
        var x = X(q[0]), y = p.Y(v);
        d += (open ? "L" : "M") + x.toFixed(1) + "," + y.toFixed(1);
        if (p.area) { area += (firstX === null ? "M" + x.toFixed(1) + "," + (py + ph) + "L" : "L") + x.toFixed(1) + "," + y.toFixed(1); if (firstX === null) firstX = x; lastX = x; }
        open = true;
      });
      if (p.area && firstX !== null) svg.appendChild(svgEl("path", { d: area + "L" + lastX.toFixed(1) + "," + (py + ph) + "Z" }, "tl-area"));
      svg.appendChild(svgEl("path", { d: d }, "tl-line " + p.cls));
      var dot = svgEl("circle", { cx: 0, cy: 0, r: 4.5 }, "dot tl-dot " + p.cls + "-dot");
      dot.style.display = "none";
      hoverDots.push(dot);
    });
    var baseY = top + panels.length * (titleH + ph) + (panels.length - 1) * gap;
    svg.appendChild(svgEl("line", { x1: ml, x2: W - mr, y1: baseY, y2: baseY }, "axis"));
    xt.ticks.forEach(function (v) { if (v <= span + 1e-9) svg.appendChild(svgText(X(t0 + v), baseY + 15, String(v), "middle")); });
    svg.appendChild(svgText(ml + (W - ml - mr) / 2, H - 3, "Time (min)", "middle"));
    var xhair = svgEl("line", { x1: 0, x2: 0, y1: top + titleH, y2: baseY }, "xhair");
    xhair.style.display = "none";
    svg.appendChild(xhair);
    hoverDots.forEach(function (dd) { svg.appendChild(dd); });
    var overlay = svgEl("rect", { x: ml, y: top, width: W - ml - mr, height: baseY - top, tabindex: 0,
      "aria-label": "Timeline. Use the left and right arrow keys to move through the run." }, "hit tl-hit");
    svg.appendChild(overlay);
    wrap.appendChild(svg);
    var tip = el("div", "chart-tip");
    tip.hidden = true;
    wrap.appendChild(tip);
    var idx = -1;
    function show(i) {
      idx = Math.max(0, Math.min(s.length - 1, i));
      var q = s[idx], x = X(q[0]);
      xhair.setAttribute("x1", x); xhair.setAttribute("x2", x); xhair.style.display = "";
      panels.forEach(function (p, k) {
        var v = p.get(q), dd = hoverDots[k];
        if (v === null || isNaN(v)) { dd.style.display = "none"; return; }
        dd.setAttribute("cx", x); dd.setAttribute("cy", p.Y(v)); dd.style.display = "";
      });
      tip.textContent = "";
      tip.appendChild(el("b", "", fmtClock(q[0] - t0)));
      tip.appendChild(el("div", "", "Pace " + (q[2] >= MIN_RUN_KMH ? RS.fmtPace(60 / q[2]) + " /km (" + km1(q[2]) + " km/h)" : "– (" + km1(q[2]) + " km/h: pause, walk or GPS gap)")));
      tip.appendChild(el("div", "", "Heart rate " + Math.round(q[1]) + " bpm (" + Math.round(q[1] / ref * 100) + " % HRmax)"));
      tip.appendChild(el("div", "", "Elevation " + Math.round(q[3]) + " m"));
      tip.hidden = false;
      var flip = x > W / 2;
      tip.style.left = (flip ? x - 12 : x + 12) + "px";
      tip.style.top = (top + titleH) + "px";
      tip.style.transform = flip ? "translateX(-100%)" : "none";
    }
    function hide() { tip.hidden = true; xhair.style.display = "none"; hoverDots.forEach(function (dd) { dd.style.display = "none"; }); }
    function nearest(t) {
      var lo = 0, hi = s.length - 1;
      while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (s[mid][0] < t) lo = mid; else hi = mid; }
      return t - s[lo][0] <= s[hi][0] - t ? lo : hi;
    }
    overlay.addEventListener("pointermove", function (e) {
      var box = svg.getBoundingClientRect(), x = (e.clientX - box.left) * (W / box.width);
      show(nearest(t0 + (x - ml) / (W - ml - mr) * span));
    });
    overlay.addEventListener("pointerleave", hide);
    overlay.addEventListener("focus", function () { show(idx < 0 ? 0 : idx); });
    overlay.addEventListener("blur", hide);
    overlay.addEventListener("keydown", function (e) {
      var step = Math.max(1, Math.round(s.length / 60));
      if (e.key === "ArrowRight") { e.preventDefault(); show(idx + step); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); show(idx - step); }
      else if (e.key === "Home") { e.preventDefault(); show(0); }
      else if (e.key === "End") { e.preventDefault(); show(s.length - 1); }
    });
    var rows = [], nextT = t0;
    raw.forEach(function (q) {
      if (q[0] + 1e-9 < nextT) return;
      rows.push([fmtClock(q[0] - t0), q[2] >= MIN_RUN_KMH ? RS.fmtPace(60 / q[2]) : "–", String(Math.round(q[1])), String(Math.round(q[3]))]);
      nextT = q[0] + 1;
    });
    wrap.appendChild(el("p", "chart-note", "The " + raw.length + " recorded samples are averaged into " + s.length + " time steps; the dashed line is the run average. A gap in the pace line is a pause, a walk or a GPS dropout. The table lists the raw samples."));
    wrap.appendChild(tableView(["Time", "Pace /km", "HR bpm", "Elevation m"], rows));
    return wrap;
  }
  function fmtClock(min) {
    var tot = Math.round(min * 60), h = Math.floor(tot / 3600), m = Math.floor((tot % 3600) / 60), sec = tot % 60;
    return (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (sec < 10 ? "0" : "") + sec;
  }

  function drawSplits(card, sp, m) {
    var h = sp.halves;
    var row = el("div", "stat-row");
    if (h[0].pace && h[1].pace) {
      var diff = Math.round((h[1].pace - h[0].pace) * 60);
      row.appendChild(statEl("First half", RS.fmtPace(h[0].pace), "/km", Math.round(h[0].hr) + " bpm avg."));
      row.appendChild(statEl("Second half", RS.fmtPace(h[1].pace), "/km", Math.round(h[1].hr) + " bpm avg."));
      row.appendChild(statEl("Split", Math.abs(diff) < 3 ? "Even" : diff < 0 ? "Negative" : "Positive", "",
        Math.abs(diff) < 3 ? "within 3 s/km" : "second half " + Math.abs(diff) + " s/km " + (diff < 0 ? "faster" : "slower")));
    }
    row.appendChild(statEl("Cardiac drift", m.drift === null ? "–" : signed1(m.drift), m.drift === null ? "" : "%", m.drift === null ? "needs 20+ min" : "HR per km/h, 2nd vs 1st half"));
    card.appendChild(row);
    var kms = sp.kms.filter(function (k) { return k.pace > 0 && isFinite(k.pace); });
    if (!kms.length) { card.appendChild(el("p", "card__text", "The run is shorter than one kilometre, so there are no splits.")); return; }
    var full = kms.filter(function (k) { return !k.partial; }), best = null, worst = null;
    full.forEach(function (k) { if (!best || k.pace < best.pace) best = k; if (!worst || k.pace > worst.pace) worst = k; });
    var max = Math.max.apply(null, kms.map(function (k) { return k.pace; }));
    var wrap = el("div", "kpi-bars pro-splits");
    wrap.appendChild(el("div", "kpi-sub", "Time per kilometre (longer bar = slower) · average heart rate"));
    kms.forEach(function (k) {
      var r = el("div", "bar-row");
      r.appendChild(el("span", "", k.partial ? km1(k.dist) + " km" : "Km " + k.km));
      var track = el("div", "bar-track"), fill = el("div", "bar-fill" + (k === best ? " good" : k === worst && full.length > 1 ? " warn" : " mute"));
      fill.style.width = (k.pace / max * 100) + "%";
      track.appendChild(fill);
      r.appendChild(track);
      r.appendChild(el("span", "", RS.fmtPace(k.pace) + " · " + Math.round(k.hr) + " bpm" + (k === best ? " fastest" : k === worst && full.length > 1 ? " slowest" : "")));
      wrap.appendChild(r);
    });
    card.appendChild(wrap);
    var off = m.km > 0 ? (sp.totalKm - m.km) / m.km : 0;
    if (Math.abs(off) > 0.05) card.appendChild(el("p", "why-caveat pro-split-warn", "Distance from the GPS speed is " + km1(sp.totalKm) + " km against " + km1(m.km) + " km recorded (" +
      Math.round(Math.abs(off) * 100) + " % apart), probably a GPS glitch: treat these splits with care."));
  }

  var PRO_REASONS = {
    heatmap: {
      why: [
        "Monitoring training load lets coaches and medical staff check that training fits what an athlete can handle and spot sudden changes (Bourdon et al., 2017).",
        "The workspace opens with an overview of the whole group before any details, following Shneiderman's (1996) 'overview first, zoom and filter, then details on demand'. Each row leads to that athlete.",
        "A calendar-style grid of weeks makes rhythms and gaps in training visible at a glance (van Wijk & van Selow, 1999)."
      ],
      caveat: "Distance is external load only: it does not show how hard the runs were. The data ends on 1 Jan 2016, so the last week includes the holidays.",
      sources: ["Bourdon2017", "Shneiderman1996", "vanWijk1999", "Ni2019"]
    },
    attention: {
      why: [
        "Halson (2014) lists a heart rate that is higher than usual for the same workload among the signs of fatigue, and Bourdon et al. (2017) advise comparing each athlete with their own normal values.",
        "A load ratio above 1.3 means the last 7 days held much more training load than an average week of the last 28 days: a sudden jump (Bourdon et al., 2017).",
        "Coaches and support staff interpret monitoring data with their own knowledge of the athlete (Timmerman et al., 2024), so the list points to athletes and gives no advice. The coach sees missed training first, the physician heart-rate flags first."
      ],
      caveat: "The +5 bpm, 1.3 and 10-day cut-offs are our choices and are not validated against the literature for this dataset. There are no notifications or adjustable thresholds in this prototype.",
      sources: ["halson2014", "Bourdon2017", "Timmerman2024"]
    },
    intensity: {
      why: [
        "Successful endurance athletes do about 80 % of their training at low intensity (Seiler, 2010). An athlete far below that may be running hard too often.",
        "Heart rate from a wearable is a practical way to measure how hard a run was outside the lab (Seshadri et al., 2019)."
      ],
      caveat: "Zones are shares of the highest heart rate recorded for each athlete (at least 170 bpm), not lab-tested thresholds. Most runs have no time series, so their zones are estimated; that estimate was off by about 6 to 10 percentage points in our check.",
      sources: ["seiler2010", "Seshadri2019", "Ni2019"]
    },
    baseline: {
      why: [
        "Heart rate at a given running speed is a practical marker of training status: a clearly higher heart rate at the same speed can point to fatigue, illness or heat (Buchheit, 2014; Halson, 2014).",
        "The baseline is this athlete's own: a line of heart rate against speed fitted on their runs in the 26 weeks before the 12-week window, because monitoring works best against an athlete's own recent normal values (Bourdon et al., 2017). Runs in the window that are at least 5 bpm above it are flagged."
      ],
      caveat: "This is a training signal, not a medical diagnosis. Hills, heat, wind, caffeine, poor sleep or a loose chest strap also raise heart rate. The +5 bpm flag line is our choice, not a value from the literature.",
      sources: ["Buchheit2014", "halson2014", "Bourdon2017", "Ni2019"]
    },
    timeline: {
      why: [
        "Pace, heart rate and elevation share one time axis so they can be compared moment by moment. Charts stacked on a shared axis support this kind of comparison of several time series (Javed et al., 2010).",
        "A climb explains a slower pace and a higher heart rate at the same moment, which the run's averages hide."
      ],
      caveat: "Speed comes from the GPS track (haversine distance over time, clipped to 0–40 km/h, smoothed), so it is derived, not measured.",
      sources: ["Javed2010", "Ni2019"]
    },
    splits: {
      why: [
        "How effort is spread over a run influences performance (Abbiss & Laursen, 2008). Per-kilometre splits and the two halves show whether the athlete started too fast (positive split) or finished stronger (negative split).",
        "Cardiac drift, heart rate rising against speed during a run, is a sign of reduced durability (Smyth et al., 2022)."
      ],
      caveat: "Splits use the GPS-derived speed, so their total distance can differ a little from the recorded distance. Hills change pace without a change in effort.",
      sources: ["Abbiss2008", "Smyth2022", "Ni2019"]
    }
  };

  if (typeof window !== "undefined" && window.addEventListener) {
    var resizeTimer = null;
    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        var box = document.getElementById("pro-root");
        if (box && !box.hidden && state.models) {
          var r = parseHash();
          if (r.name === "athlete" || r.name === "activity") render(r);
        }
      }, 150);
    });
  }

  var api = {
    DATA_END: DATA_END, WEEKS: WEEKS, FLAG_BPM: FLAG_BPM, GROUPS: GROUPS, GOALS: GOALS, STATUSES: STATUSES,
    END_DAY: END_DAY, WINDOW_START: WINDOW_START, PRO_REASONS: PRO_REASONS,
    athleteModel: athleteModel, buildModels: buildModels, filterModels: filterModels, groupSummary: groupSummary,
    attentionList: attentionList, activityRows: activityRows, splitsOf: splitsOf, binSeries: binSeries, kmLevel: kmLevel, loadStatus: loadStatus,
    route: route, reset: reset
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ProWorkspace = api;
})(typeof window !== "undefined" ? window : this);
