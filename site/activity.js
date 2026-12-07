/* Tempo: the analysis page of one run, shared by the runner workspace (index.html#run/<id>, Basic and
   Advanced, Figma 2.1.1 and 3.1.1) and the professional workspace (index.html#activity/<id>, Figma 4.2.1).
   Also holds the heart-rate-versus-speed regression chart that both workspaces show.
   Plain browser script: exposes window.Activity. Needs RunSummary (summary.js). */
(function (root) {
  "use strict";
  var RS = root.RunSummary;
  var HR_FLAG_BPM = 5; // observation threshold vs the athlete's own HR~speed baseline (our choice)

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
  function num(v) { var n = parseFloat(v); return isNaN(n) ? null : n; }
  function fmt1(v) { return (Math.round(v * 10) / 10).toFixed(1); }
  function fmt0(v) { return String(Math.round(v)); }
  function signed(v, digits) { var s = digits ? v.toFixed(digits) : fmt0(v); return (v > 0 ? "+" : v < 0 ? "−" : "") + s.replace("-", ""); }
  function mean(a) { var s = 0; a.forEach(function (x) { s += x; }); return a.length ? s / a.length : null; }
  function median(a) {
    var b = a.slice().sort(function (x, y) { return x - y; }), n = b.length;
    return n ? (n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2) : null;
  }
  function quantile(sorted, q) { return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * q)))]; }
  function fmtPace(minPerKm) { return RS.fmtPace(minPerKm); }
  function fmtClock(min) { var s = Math.round(min * 60), h = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60;
    return (h ? h + ":" + (mm < 10 ? "0" : "") : "") + mm + ":" + (ss < 10 ? "0" : "") + ss; }
  function niceTicks(lo, hi, count) {
    if (!(hi > lo)) hi = lo + 1;
    var raw = (hi - lo) / count, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), n = raw / mag;
    var step = (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag, out = [];
    var dLo = Math.floor(lo / step) * step, dHi = Math.ceil(hi / step) * step;
    for (var v = dLo; v <= dHi + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
    return { ticks: out, lo: dLo, hi: dHi };
  }
  function link(text, href, cls) { var a = el("a", cls || "link-arrow", text); a.href = href; return a; }
  function card(title, sub, cls) {
    var c = el("section", "card pro-card" + (cls ? " " + cls : "")), head = el("div", "card__head"), box = el("div");
    box.appendChild(el("h2", "card__title", title));
    if (sub) box.appendChild(el("p", "card__sub", sub));
    head.appendChild(box);
    c.appendChild(head);
    return c;
  }
  function stat(label, value, unit) {
    var s = el("div", "stat");
    s.appendChild(el("span", "stat__label", label));
    var v = el("span", "stat__value");
    v.appendChild(document.createTextNode(value));
    if (unit) v.appendChild(el("small", "", unit));
    s.appendChild(v);
    return s;
  }

  // Least squares hr = a + b * speed; falls back to the mean when speeds hardly vary.
  function hrBaseline(runs) {
    var pts = runs.filter(function (r) { return r.hr !== null && r.speed > 0; });
    if (pts.length < 5) return null;
    var mx = mean(pts.map(function (r) { return r.speed; })), my = mean(pts.map(function (r) { return r.hr; })), sxx = 0, sxy = 0;
    pts.forEach(function (r) { sxx += (r.speed - mx) * (r.speed - mx); sxy += (r.speed - mx) * (r.hr - my); });
    var b = sxx > 1 ? sxy / sxx : 0;
    return { a: my - b * mx, b: b, n: pts.length, at: function (speed) { return this.a + this.b * speed; } };
  }

  // Run focus: the dataset says "Continuous" / "Stop-and-go"; the runner pages use the ontology key "StopAndGo".
  var FOCUS = {
    "Continuous": { cls: "chip--continuous", fill: "pro-fill--continuous", text: "Kept moving at an even pace, with hardly any slow stretches.",
      plain: "You kept moving at an even pace, with hardly any slow stretches." },
    "Stop-and-go": { cls: "chip--stopgo", fill: "pro-fill--stopgo", text: "Pace broken up by slow stretches, like walk breaks, traffic lights or a wandering route.",
      plain: "Your pace was broken up by slow stretches, like walk breaks, traffic lights or a wandering route." }
  };
  function focusName(f) { return f === "StopAndGo" ? "Stop-and-go" : f; }
  function focusChip(f) {
    f = focusName(f);
    return el("span", "chip " + (FOCUS[f] ? FOCUS[f].cls : "chip--unclassified"), f || "Unclassified");
  }
  // "Interval" tag, only for runs the interval detector (Analysis/labeling_interval/RunTags.ipynb) marked as intervals.
  var INTERVAL_TIP = "Interval session: repeated fast blocks with slower recovery in between, detected from the speed pattern.";
  function intervalTag() {
    var t = el("span", "chip chip--interval", "Interval");
    t.title = INTERVAL_TIP; t.tabIndex = 0; t.setAttribute("aria-label", INTERVAL_TIP);
    return t;
  }
  // Run focus chip, followed by the Interval tag when the run is an interval session.
  function runTags(r) {
    var g = el("span", "chip-group");
    g.appendChild(focusChip(r.focus));
    if (r.interval) g.appendChild(intervalTag());
    return g;
  }

  // ---------- data ----------
  // timeseries.csv -> { workout_id: [[t_min, hr|null, speed, altitude], ...] }. Unlike RunSummary.parseTimeseries
  // this keeps samples without a heart rate, so pace and elevation never depend on the HR sensor.
  function parseTrace(text) {
    var lines = text.split(/\r?\n/), head = lines[0].split(","), map = {};
    var iw = head.indexOf("workout_id"), it = head.indexOf("t_min"), ih = head.indexOf("heart_rate"), is = head.indexOf("speed"), ia = head.indexOf("altitude");
    for (var i = 1; i < lines.length; i++) {
      if (!lines[i]) continue;
      var c = lines[i].split(","), t = parseFloat(c[it]), sp = parseFloat(c[is]), hr = parseFloat(c[ih]), al = parseFloat(c[ia]);
      if (isNaN(t) || isNaN(sp)) continue;
      (map[c[iw]] = map[c[iw]] || []).push([t, isNaN(hr) ? null : hr, sp, isNaN(al) ? 0 : al]);
    }
    for (var k in map) map[k].sort(function (a, b) { return a[0] - b[0]; });
    return map;
  }
  var tracePromise = null;
  function loadTraces() {
    if (!tracePromise) {
      tracePromise = fetch("data/timeseries.csv")
        .then(function (r) { if (!r.ok) throw new Error("data/timeseries.csv: HTTP " + r.status); return r.text(); })
        .then(parseTrace)
        .catch(function (err) { tracePromise = null; throw err; });
    }
    return tracePromise;
  }

  // One workouts.csv row -> the run object both workspaces use.
  function runFromRow(w, traced) {
    var day = RS.parseDay(w.start_date), speed = num(w.speed_mean), dist = num(w.distance_km), dur = num(w.duration_min);
    return {
      id: String(w.workout_id), uid: String(w.user_id), date: w.start_date, day: day, week: RS.weekIndex(day),
      dur: dur, dist: dist, speed: speed, pace: speed > 0 ? 60 / speed : null,
      hr: num(w.hr_mean), hrStd: num(w.hr_std), hrMin: num(w.hr_min), hrMax: num(w.hr_max),
      ascent: num(w.altitude_gain), focus: w.run_focus || "", trace: !!(traced && traced[w.workout_id]),
      interval: String(w.interval) === "1" // interval tag from RunTags.ipynb
    };
  }
  function runsFromRows(rows, traced) {
    return rows.map(function (w) { return runFromRow(w, traced); })
      .filter(function (r) { return r.dist !== null && r.dur !== null; })
      .sort(function (a, b) { return a.day - b.day || (+a.id - +b.id); });
  }

  // ---------- trace figures ----------
  // Speed trace split at half the distance: pace of the first and the second half (no heart rate needed).
  function traceStats(series) {
    var dist = [0], maxSp = 0;
    for (var i = 1; i < series.length; i++) {
      var dt = series[i][0] - series[i - 1][0];
      dist.push(dist[i - 1] + (dt > 0 ? series[i - 1][2] * dt / 60 : 0)); // km
      if (series[i - 1][2] > maxSp) maxSp = series[i - 1][2];
    }
    var total = dist[dist.length - 1], tEnd = series[series.length - 1][0], tHalf = null;
    for (var j = 1; j < dist.length && tHalf === null; j++) {
      if (dist[j] >= total / 2) {
        var f = dist[j] > dist[j - 1] ? (total / 2 - dist[j - 1]) / (dist[j] - dist[j - 1]) : 0;
        tHalf = series[j - 1][0] + f * (series[j][0] - series[j - 1][0]);
      }
    }
    var halves = total > 0.2 && tHalf !== null ? [{ pace: (tHalf - series[0][0]) / (total / 2) }, { pace: (tEnd - tHalf) / (total / 2) }] : [null, null];
    return { halves: halves, maxSpeed: maxSp, minutes: tEnd };
  }

  // Three stacked area charts (pace, heart rate, elevation) sharing one cursor, as in Figma 4.2.1 / 3.1.1.
  // The trace is averaged into time bins so the lines read like the design instead of raw sensor noise.
  var gradSeq = 0;
  function binSeries(series, nBins) {
    var t0 = series[0][0], t1 = series[series.length - 1][0] || 1, size = (t1 - t0) / nBins, bins = [];
    for (var b = 0; b < nBins; b++) bins.push({ n: 0, t: 0, hn: 0, hr: 0, sp: 0, al: 0 });
    series.forEach(function (s) {
      var b = bins[Math.min(nBins - 1, Math.floor((s[0] - t0) / (size || 1)))];
      b.n++; b.t += s[0]; b.sp += s[2]; b.al += s[3];
      if (s[1] !== null) { b.hn++; b.hr += s[1]; }
    });
    return bins.filter(function (b) { return b.n; }).map(function (b) {
      var sp = b.sp / b.n;
      return { t: b.t / b.n, hr: b.hn ? b.hr / b.hn : null, speed: sp, pace: sp >= 3 ? 60 / sp : null, alt: b.al / b.n }; // below 3 km/h = standing
    });
  }

  // simple = Basic view (Figma 2.1.1): no readouts and no scrubber, the cursor still follows the pointer.
  function dynamics(series, r, width, simple) {
    var pts = binSeries(series, Math.min(48, Math.max(12, Math.round(width / 22)))), n = pts.length;
    var W = Math.max(280, width), padL = 44, padR = 4, t0 = pts[0].t, t1 = pts[n - 1].t || 1;
    var x = function (t) { return padL + (W - padL - padR) * (t - t0) / (t1 - t0 || 1); };
    var wrap = el("div", "pro-dyn");
    var read = el("div", "pro-readouts");
    var rp = el("div", "pro-readout pro-readout--pace"), rh = el("div", "pro-readout pro-readout--hr"), ra = el("div", "pro-readout pro-readout--alt");
    append(read, [rp, rh, ra]);
    if (!simple) wrap.appendChild(read);
    var hasHr = pts.some(function (p) { return p.hr !== null; });

    var cursors = [], dots = [];
    function chart(title, unit, key, invert, cls, avg, note) {
      var H = 118, padT = 6, padB = 6, vals = pts.map(function (p) { return p[key]; });
      // Axis from the middle 90 % of the values, so one stop or GPS glitch does not flatten the line; outliers sit on the edge.
      var ok = vals.filter(function (v) { return v !== null; }).sort(function (p, q) { return p - q; });
      var lo = ok[Math.floor(ok.length * 0.05)], hi = ok[Math.max(0, Math.ceil(ok.length * 0.95) - 1)], pad = (hi - lo) * 0.15 || 1;
      var tk = niceTicks(lo - pad, hi + pad, 3);
      var y = function (v) { var f = (Math.min(Math.max(v, tk.lo), tk.hi) - tk.lo) / (tk.hi - tk.lo || 1); return padT + (H - padT - padB) * (invert ? f : 1 - f); };
      var box = el("div", "pro-dyn__chart");
      var head = el("div", "pro-dyn__head");
      var tl = el("span"); tl.appendChild(el("b", "", title)); tl.appendChild(document.createTextNode(" · " + unit));
      append(head, [tl, el("span", "", note)]);
      box.appendChild(head);
      var s = svg("svg", { width: W, height: H, viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": title + " over the session" });
      var gid = "pro-grad-" + (++gradSeq), defs = svg("defs"), lg = svg("linearGradient", { id: gid, x1: 0, x2: 0, y1: 0, y2: 1 });
      lg.appendChild(svg("stop", { offset: "0%" }, "pro-stop-top " + cls));
      lg.appendChild(svg("stop", { offset: "100%" }, "pro-stop-bottom " + cls));
      defs.appendChild(lg); s.appendChild(defs);
      tk.ticks.forEach(function (v) {
        s.appendChild(svg("line", { x1: padL, x2: W - padR, y1: y(v), y2: y(v) }, "grid"));
        s.appendChild(svgText(padL - 10, y(v) + 3.5, unit === "min/km" ? fmtPace(v) : String(v), "end"));
      });
      // Line + area per run of consecutive values (pace has gaps while standing).
      var segs = [], cur = [];
      vals.forEach(function (v, i) { if (v === null) { if (cur.length) segs.push(cur); cur = []; } else cur.push([x(pts[i].t), y(v)]); });
      if (cur.length) segs.push(cur);
      var baseY = invert ? padT + (H - padT - padB) : H - padB;
      segs.forEach(function (sg) {
        var line = sg.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1); }).join("");
        s.appendChild(svg("path", { d: line + "L" + sg[sg.length - 1][0].toFixed(1) + "," + baseY + "L" + sg[0][0].toFixed(1) + "," + baseY + "Z", fill: "url(#" + gid + ")" }, "pro-area"));
        s.appendChild(svg("path", { d: line }, "pro-line " + cls));
      });
      if (avg !== null && avg >= tk.lo && avg <= tk.hi) s.appendChild(svg("line", { x1: padL, x2: W - padR, y1: y(avg), y2: y(avg) }, "pro-avg " + cls));
      var cl = svg("line", { x1: 0, x2: 0, y1: padT, y2: H - padB }, "pro-cursor");
      var dot = svg("circle", { r: 3.5, cx: 0, cy: 0 }, "pro-dot " + cls);
      append(s, [cl, dot]);
      cursors.push(cl); dots.push({ el: dot, vals: vals, y: y });
      box.appendChild(s);
      wrap.appendChild(box);
      return s;
    }
    // A trace without heart-rate samples still shows pace and elevation.
    var charts = [chart("Pace", "min/km", "pace", true, "pro-line--pace", r.pace, r.pace ? fmtPace(r.pace) + " /km" : "")];
    if (hasHr) charts.push(chart("Heart rate", "bpm", "hr", false, "pro-line--hr", r.hr, r.hr !== null ? fmt0(r.hr) + " bpm" : ""));
    charts.push(chart("Elevation", "m", "alt", false, "pro-line--alt", null, r.ascent !== null ? fmt0(r.ascent) + " m ascent" : ""));

    var scrub = el("div", "pro-scrub");
    var clock = el("b", "", "0:00");
    var range = el("input");
    range.type = "range"; range.min = 0; range.max = n - 1; range.step = 1;
    range.setAttribute("aria-label", "Move through the session");
    append(scrub, [clock, range, el("span", "", "Explore session")]);
    if (!simple) wrap.appendChild(scrub);
    wrap.appendChild(el("p", "pro-metric__note", simple
      ? "Measured during this run (" + series.length + " samples, averaged into " + n + " time steps). The flat line is your average."
      : "Recorded trace from the dataset (" + series.length + " samples, averaged into " + n +
        " time steps). The flat line marks the run average; pace is left out while speed is below 3 km/h."));

    function setIndex(i) {
      i = Math.max(0, Math.min(n - 1, i));
      var p = pts[i], px = x(p.t);
      cursors.forEach(function (c) { c.setAttribute("x1", px); c.setAttribute("x2", px); });
      dots.forEach(function (d) {
        var v = d.vals[i];
        d.el.style.display = v === null ? "none" : "";
        if (v !== null) { d.el.setAttribute("cx", px); d.el.setAttribute("cy", d.y(v)); }
      });
      clock.textContent = fmtClock(p.t);
      range.value = i;
      rp.textContent = ""; rh.textContent = ""; ra.textContent = "";
      append(rp, [el("span", "", "Pace at " + fmtClock(p.t)), el("b", "", p.pace ? fmtPace(p.pace) + " /km" : "standing")]);
      append(rh, [el("span", "", "Heart rate"), el("b", "", p.hr === null ? "—" : fmt0(p.hr) + " bpm")]);
      append(ra, [el("span", "", "Altitude"), el("b", "", fmt0(p.alt) + " m")]);
    }
    function nearest(clientX, svgNode) {
      var rect = svgNode.getBoundingClientRect(), px = (clientX - rect.left) * (W / rect.width), best = 0;
      pts.forEach(function (p, i) { if (Math.abs(x(p.t) - px) < Math.abs(x(pts[best].t) - px)) best = i; });
      return best;
    }
    charts.forEach(function (s) { s.addEventListener("pointermove", function (e) { setIndex(nearest(e.clientX, s)); }); });
    range.addEventListener("input", function () { setIndex(+range.value); });
    setIndex(Math.floor(n * 0.6));
    return wrap;
  }

  // ---------- heart rate versus speed (regression) ----------
  // Every run of one athlete with average HR and speed; the line is the least-squares fit through the OTHER runs,
  // the band is ± HR_FLAG_BPM around it, and the highlighted run is drawn on top. Returns null below 5 usable runs.
  function regressionChart(runs, highlightId, width, opts) {
    opts = opts || {};
    var pts = runs.filter(function (r) { return r.hr !== null && r.speed > 0; });
    var others = pts.filter(function (r) { return r.id !== highlightId; });
    var base = hrBaseline(others);
    if (!base) return null;
    var hl = pts.filter(function (r) { return r.id === highlightId; })[0] || null;
    var W = Math.max(280, width), H = 250, padL = 44, padR = 14, padT = 12, padB = 40;
    // Axes from the 2nd-98th percentile so one GPS glitch does not squash the cloud; outliers sit on the edge.
    var sp = pts.map(function (r) { return r.speed; }).sort(function (a, b) { return a - b; });
    var hr = pts.map(function (r) { return r.hr; }).sort(function (a, b) { return a - b; });
    var xLo = quantile(sp, 0.02), xHi = quantile(sp, 0.98), yLo = quantile(hr, 0.02), yHi = quantile(hr, 0.98);
    if (hl) { xLo = Math.min(xLo, hl.speed); xHi = Math.max(xHi, hl.speed); yLo = Math.min(yLo, hl.hr); yHi = Math.max(yHi, hl.hr); }
    var xt = niceTicks(xLo - 0.5, xHi + 0.5, 5), yt = niceTicks(yLo - 6, yHi + 6, 4);
    var cl = function (v, lo, hi) { return Math.min(Math.max(v, lo), hi); };
    var x = function (v) { return padL + (W - padL - padR) * (cl(v, xt.lo, xt.hi) - xt.lo) / (xt.hi - xt.lo || 1); };
    var y = function (v) { return padT + (H - padT - padB) * (1 - (cl(v, yt.lo, yt.hi) - yt.lo) / (yt.hi - yt.lo || 1)); };

    var wrap = el("div", "chart act-reg");
    var s = svg("svg", { width: "100%", viewBox: "0 0 " + W + " " + H, role: "img",
      "aria-label": "Heart rate versus speed for " + pts.length + " runs, with the fitted line" + (hl ? " and this run highlighted" : "") });
    yt.ticks.forEach(function (v) {
      s.appendChild(svg("line", { x1: padL, x2: W - padR, y1: y(v), y2: y(v) }, "grid"));
      s.appendChild(svgText(padL - 8, y(v) + 3.5, String(v), "end"));
    });
    xt.ticks.forEach(function (v) { s.appendChild(svgText(x(v), H - padB + 16, String(v), "middle")); });
    s.appendChild(svg("line", { x1: padL, x2: W - padR, y1: H - padB, y2: H - padB }, "axis"));
    var xl = svgText(padL + (W - padL - padR) / 2, H - 6, "Average speed (km/h)", "middle"); s.appendChild(xl);
    var yl = svgText(0, 0, "Average heart rate (bpm)", "middle");
    yl.setAttribute("transform", "translate(11," + (padT + (H - padT - padB) / 2) + ") rotate(-90)");
    s.appendChild(yl);

    // Band and line, clipped to the plot.
    var cid = "act-reg-clip-" + (++gradSeq), defs = svg("defs"), cp = svg("clipPath", { id: cid });
    cp.appendChild(svg("rect", { x: padL, y: padT, width: W - padL - padR, height: H - padT - padB }));
    defs.appendChild(cp); s.appendChild(defs);
    var g = svg("g", { "clip-path": "url(#" + cid + ")" });
    var a = xt.lo, b = xt.hi, yr = function (v) { return padT + (H - padT - padB) * (1 - (v - yt.lo) / (yt.hi - yt.lo || 1)); };
    var xr = function (v) { return padL + (W - padL - padR) * (v - xt.lo) / (xt.hi - xt.lo || 1); };
    g.appendChild(svg("path", { d: "M" + xr(a) + "," + yr(base.at(a) + HR_FLAG_BPM) + "L" + xr(b) + "," + yr(base.at(b) + HR_FLAG_BPM) +
      "L" + xr(b) + "," + yr(base.at(b) - HR_FLAG_BPM) + "L" + xr(a) + "," + yr(base.at(a) - HR_FLAG_BPM) + "Z" }, "act-reg-band"));
    g.appendChild(svg("line", { x1: xr(a), y1: yr(base.at(a)), x2: xr(b), y2: yr(base.at(b)) }, "trend"));
    s.appendChild(g);

    function dot(r, cls, rad) {
      var c = svg("circle", { cx: x(r.speed).toFixed(1), cy: y(r.hr).toFixed(1), r: rad }, "dot " + cls);
      var exp = base.at(r.speed), t = svg("title");
      t.textContent = RS.fmtDay(r.day) + " · " + fmt1(r.dist) + " km · " + fmt1(r.speed) + " km/h · " + fmt0(r.hr) + " bpm (" +
        signed(r.hr - exp) + " vs line)";
      c.appendChild(t);
      if (!opts.href || r.id === highlightId) return c;
      var lk = svg("a", { href: opts.href(r.id) }); lk.appendChild(c); return lk;
    }
    others.forEach(function (r) { s.appendChild(dot(r, "dot--earlier act-reg-dot", 3.5)); });
    if (hl) {
      s.appendChild(dot(hl, "dot--latest act-reg-this", 6.5));
      var lx = x(hl.speed), ly = y(hl.hr) - 11;
      var lab = svgText(lx > W - 90 ? lx - 10 : lx + 10, Math.max(padT + 10, ly), opts.highlightLabel || "This run", lx > W - 90 ? "end" : "start");
      lab.setAttribute("class", "strong halo");
      s.appendChild(lab);
    }
    wrap.appendChild(s);

    var lg = el("div", "chart-legend");
    [["key-earlier", opts.othersLabel || "Other runs"], hl ? ["key-latest", opts.highlightLabel || "This run"] : null,
      ["key-trend", "Fitted line (" + base.n + " runs)"], ["key-flag-zone", "± " + HR_FLAG_BPM + " bpm around the line"]]
      .forEach(function (it) { if (!it) return; var sp2 = el("span"); sp2.appendChild(el("i", it[0])); sp2.appendChild(document.createTextNode(it[1])); lg.appendChild(sp2); });
    wrap.insertBefore(lg, s);
    var slope = base.b;
    wrap.appendChild(el("p", "pro-metric__note", "Line: heart rate = " + fmt0(base.a) + " + " + slope.toFixed(1) + " × speed, fitted by least squares on " +
      base.n + " runs" + (hl ? " (this run left out)" : "") + ". About " + fmt1(slope) + " bpm more per extra km/h. " +
      (hl ? "This run sits " + signed(hl.hr - base.at(hl.speed)) + " bpm " + (hl.hr >= base.at(hl.speed) ? "above" : "below") + " the line." : "")));
    return wrap;
  }

  // ---------- metric cards ----------
  function metricCard(title, body) { var c = el("section", "card pro-metric"); c.appendChild(el("h3", "pro-metric__title", title)); append(c, body); return c; }
  function bigValue(v, unit, cls) { var p = el("p", "pro-metric__value" + (cls ? " " + cls : "")); p.appendChild(document.createTextNode(v)); if (unit) p.appendChild(el("small", "", unit)); return p; }
  function kv(label, value) { var r = el("div", "pro-kv"); append(r, [el("span", "", label), el("b", "", value)]); return r; }
  function halfBar(label, value, share, cls) {
    var w = el("div", "pro-half");
    var top = el("div", "pro-half__top"); append(top, [el("span", "", label), el("b", "", value)]);
    var track = el("div", "pro-half__track"), fill = el("i", cls || "");
    fill.style.width = Math.max(4, Math.min(100, share * 100)) + "%";
    track.appendChild(fill);
    append(w, [top, track]);
    return w;
  }

  // ---------- the page ----------
  /* o = {
       run, runs (all runs of the same athlete, including run), series (trace samples or null),
       mode: "pro" | "basic" | "advanced",
       name: "Runner 123" (pro) , detailHref(id), allHref, allLabel
     }
     Appends the sections to box and returns a redraw function for window resizes. */
  function render(box, o) {
    var r = o.run, mode = o.mode, pro = mode === "pro", basic = mode === "basic";
    var series = o.series && o.series.length > 2 ? o.series : null, st = series ? traceStats(series) : null;
    var whose = pro ? "this athlete's" : "your", Whose = pro ? "This athlete's" : "Your";
    var page = el("div", "act-page act-page--" + mode);
    box.appendChild(page);

    // Summary
    var hero = el("section", "pro-hero");
    var hh = el("div", "pro-hero__head"), hl = el("div");
    append(hl, [el("p", "eyebrow", "Activity summary"), el("h2", "pro-hero__title pro-hero__title--sm", pro ? "A look at the session" : "A look at your session")]);
    append(hh, [hl, runTags(r)]);
    hero.appendChild(hh);
    var g = el("div", "pro-hero__stats pro-hero__stats--5");
    append(g, [stat("Distance", fmt1(r.dist), "km"), stat("Duration", fmt0(r.dur), "min"),
      stat("Average pace", r.pace ? fmtPace(r.pace) : "—", "/km"), stat("Average heart rate", r.hr === null ? "—" : fmt0(r.hr), "bpm"),
      stat("Elevation gain", r.ascent === null ? "—" : fmt0(r.ascent), "m")]);
    hero.appendChild(g);
    page.appendChild(hero);

    // Shared figures
    var others = o.runs.filter(function (x) { return x.id !== r.id; });
    var withHr = others.filter(function (x) { return x.hr !== null && x.pace; });
    var bpk = r.hr !== null && r.pace ? r.hr * r.pace : null;
    var medBpk = median(withHr.map(function (x) { return x.hr * x.pace; }));
    var medPace = median(others.filter(function (x) { return x.pace; }).map(function (x) { return x.pace; }));
    var base = hrBaseline(withHr), expected = base && r.speed ? base.at(r.speed) : null;
    var resp = expected !== null && r.hr !== null ? r.hr - expected : null;
    var pacing = st && st.halves[0] && st.halves[1] && st.halves[0].pace && st.halves[1].pace ? st.halves : null;
    var draws = [];

    // Session dynamics: only when the run has a recorded trace (most runs in the dataset do not).
    var dynBody = null;
    function dynCard(title, sub) {
      var c = card(title, sub);
      c.querySelector(".card__head").appendChild(el("span", "tag", fmt0(r.dur) + " min"));
      dynBody = el("div");
      c.appendChild(dynBody);
      draws.push(function () { dynBody.textContent = ""; dynBody.appendChild(dynamics(series, r, dynBody.clientWidth || 700, basic)); });
      return c;
    }

    if (basic) {
      var side = el("div", "act-side");
      side.appendChild(insightsCard());
      side.appendChild(understandingCard());
      if (series) {
        var row0 = el("div", "act-row act-row--main");
        append(row0, [dynCard("Your run over time", "Three measurements · one shared time axis"), side]);
        page.appendChild(row0);
      } else {
        side.className = "act-row act-row--even";
        page.appendChild(side);
      }
    } else {
      if (series) page.appendChild(dynCard("Session dynamics", "Pace, heart rate and altitude on a synchronised timeline."));

      // Metric cards (Figma 3.1.1 / 4.2.1). Pacing needs the trace and is left out without one.
      var obs = [];
      var grid = el("div", "pro-metrics");
      grid.appendChild(metricCard("Cardiovascular cost", bpk === null ? [el("p", "pro-empty", "Needs average heart rate and speed.")] : [
        bigValue(fmt0(bpk), "beats/km"),
        el("p", "pro-metric__note", "Average heart rate × pace (min/km): heartbeats spent per kilometre."),
        medBpk ? kv(Whose + " median", fmt0(medBpk) + " beats/km") : null,
        medBpk ? el("p", "pro-metric__note", signed((bpk / medBpk - 1) * 100, 1) + "% versus " + whose + " other " + withHr.length + " runs. Relative to distance, not a direct measure of oxygen economy.") : null
      ]));
      if (medBpk && bpk > medBpk * 1.05) obs.push(["warn", "Higher cardiovascular cost than usual", "This run cost " + fmt0(bpk) + " beats/km, " + signed((bpk / medBpk - 1) * 100, 1) + "% above " + whose + " median. Heat, hills or fatigue can all play a part."]);
      if (medBpk && bpk < medBpk * 0.95) obs.push(["good", "Lower cardiovascular cost than usual", "This run cost " + fmt0(bpk) + " beats/km, " + signed((bpk / medBpk - 1) * 100, 1) + "% versus " + whose + " median."]);

      grid.appendChild(metricCard("Heart rate response", resp === null ? [el("p", "pro-empty", "Needs at least 5 other runs with heart rate to build " + whose + " baseline.")] : [
        bigValue(signed(resp), "bpm", Math.abs(resp) >= HR_FLAG_BPM ? (resp > 0 ? "is-warn" : "is-good") : ""),
        kv("Expected HR", fmt0(expected) + " bpm"), kv("Observed HR", fmt0(r.hr) + " bpm"),
        el("p", "pro-metric__note", "Expected from the line through " + whose + " other " + base.n + " runs (heart rate versus speed, chart below).")
      ]));
      if (resp !== null && resp >= HR_FLAG_BPM) obs.push(["warn", "Above expected heart rate", "Average HR was " + fmt0(resp) + " bpm above " + whose + " speed-based baseline. Investigate in context; this does not establish fatigue."]);
      if (resp !== null && resp <= -HR_FLAG_BPM) obs.push(["good", "Below expected heart rate", "Average HR was " + fmt0(-resp) + " bpm below " + whose + " speed-based baseline at this speed."]);

      if (pacing) {
        var diff = (pacing[1].pace - pacing[0].pace) * 60, slow = Math.max(pacing[0].pace, pacing[1].pace);
        grid.appendChild(metricCard("Pacing strategy", [
          halfBar("First half", fmtPace(pacing[0].pace) + " /km", slow / pacing[0].pace * 0.85, "pro-fill--steady"),
          halfBar("Second half", fmtPace(pacing[1].pace) + " /km", slow / pacing[1].pace * 0.85, "pro-fill--steady"),
          el("p", "pro-metric__note", Math.abs(diff) < 3 ? "Even pacing: both halves within 3 sec/km." :
            "Second half " + fmt0(Math.abs(diff)) + " sec/km " + (diff > 0 ? "slower (positive split)." : "faster (negative split)."))]));
        if (Math.abs(diff) >= 15) obs.push(["neutral", (diff > 0 ? "Positive" : "Negative") + " split",
          "The second half was " + fmt0(Math.abs(diff)) + " sec/km " + (diff > 0 ? "slower" : "faster") + " than the first."]);
      }

      grid.appendChild(metricCard("Session statistics", [
        kv("Minimum HR", r.hrMin === null ? "—" : fmt0(r.hrMin) + " bpm"), kv("Maximum HR", r.hrMax === null ? "—" : fmt0(r.hrMax) + " bpm"),
        kv("HR variation (sd)", r.hrStd === null ? "—" : fmt1(r.hrStd) + " bpm"),
        st ? kv("Maximum speed", fmt1(st.maxSpeed) + " km/h") : kv("Average speed", r.speed ? fmt1(r.speed) + " km/h" : "—"),
        el("p", "pro-metric__note", "Extremes from the recorded summary" + (st ? " and the trace." : "."))
      ]));
      grid.classList.add("pro-metrics--" + grid.children.length);
      page.appendChild(grid);

      // Heart rate versus speed, this run highlighted.
      var reg = card("Heart rate versus speed", "Each dot is one of " + whose + " runs. The line is the heart rate " + (pro ? "this athlete usually has" : "you usually have") + " at each speed.");
      var regBody = el("div");
      reg.appendChild(regBody);
      draws.push(function () {
        regBody.textContent = "";
        var ch = regressionChart(o.runs, r.id, regBody.clientWidth || 700, { href: o.detailHref, othersLabel: pro ? "Other runs of this athlete" : "Your other runs" });
        regBody.appendChild(ch || el("p", "pro-empty", "Needs at least 5 other runs with heart rate and speed to fit the line."));
      });
      page.appendChild(reg);

      // Observations
      var oc = card("Performance observations", "What stands out in this session.");
      if (!obs.length) obs.push(["neutral", "Nothing unusual", "Cost and heart-rate response are close to " + whose + " usual values."]);
      var ul = el("ul", "pro-observations");
      obs.forEach(function (ob) { var li = el("li", "pro-obs-" + ob[0]); append(li, [el("b", "", ob[1]), el("p", "", ob[2])]); ul.appendChild(li); });
      oc.appendChild(ul);
      page.appendChild(oc);
    }

    // Detected run focus + similar workouts
    var row = el("div", "act-row act-row--even");
    var fc = el("section", "card pro-pattern");
    var orb = el("img", "pro-pattern__orb"); orb.src = "img/orb-hero.svg"; orb.width = 180; orb.height = 180; orb.alt = "";
    var fname = focusName(r.focus), f = FOCUS[fname];
    append(fc, [orb, el("p", "eyebrow", "Detected run focus"), el("h3", "pro-pattern__title", fname || "Unclassified"),
      el("p", "pro-pattern__text", f ? (pro ? f.text : f.plain) : "This run has no run-focus label in the dataset.")]);
    var why = el("div", "insight");
    append(why, [el("b", "", "Why this classification?"), el("p", "", basic
      ? "Runs are grouped by how even the pace was. This describes what happened during the run, not what you planned to do."
      : "Run focus groups workouts by how even their pace was, using k-means on the dataset's per-run features (Analysis/RunFocus.ipynb). It describes the observed pattern, not the intended training.")]);
    fc.appendChild(why);

    var sim = card("Similar workouts", pro ? "Other sessions of " + o.name + " with the same run focus and a similar distance." : "Your other runs with the same run focus and a similar distance.");
    var cands = others.filter(function (x) { return x.focus === r.focus; })
      .sort(function (p, q) { return Math.abs(p.dist - r.dist) - Math.abs(q.dist - r.dist) || q.day - p.day; }).slice(0, 3);
    var sl = el("ul", "pro-similar");
    if (!cands.length) sl.appendChild(el("li", "pro-empty", "No other runs with this run focus."));
    cands.forEach(function (x) {
      var li = el("li"), info = el("div");
      append(info, [el("b", "", (focusName(x.focus) || "Unclassified") + " · " + fmt1(x.dist) + " km"),
        el("span", "", RS.fmtDay(x.day) + " · " + fmt0(x.dur) + " min" + (x.hr !== null ? " · " + fmt0(x.hr) + " bpm" : ""))]);
      append(li, [info, link("Details ↗", o.detailHref(x.id))]);
      sl.appendChild(li);
    });
    sim.appendChild(sl);
    if (o.allHref) sim.appendChild(link(o.allLabel + " ↗", o.allHref));
    if (basic) append(row, [fc, sim]); else append(row, [sim, fc]);
    page.appendChild(row);

    if (!basic) {
      var sci = card("Scientific background");
      sci.appendChild(el("p", "card__text", "Interpret heart rate and pace together: the same heart rate means something different at a different speed. These example metrics are not clinically validated."));
      sci.appendChild(link("Explore the research ↗", "technical.html"));
      page.appendChild(sci);
    }

    function redraw() { draws.forEach(function (d) { d(); }); }
    redraw();
    return redraw;

    // ----- Basic-only cards (Figma 2.1.1) -----
    function insightsCard() {
      var c = card("Run insights", "Your session in plain language");
      var parts = ["You covered " + fmt1(r.dist) + " km in " + fmt0(r.dur) + " minutes" +
        (r.hr !== null ? ", with an average heart rate of " + fmt0(r.hr) + " bpm" : "") +
        (r.ascent !== null ? (r.hr !== null ? " and " : ", with ") + fmt0(r.ascent) + " metres of climbing" : "") + "."];
      if (r.pace && medPace) {
        var d = (r.pace - medPace) * 60;
        parts.push(Math.abs(d) < 10 ? "Your pace was close to your usual pace." :
          "That is " + fmt0(Math.abs(d)) + " seconds per kilometre " + (d < 0 ? "faster" : "slower") + " than your usual pace.");
      }
      if (resp !== null) {
        parts.push(Math.abs(resp) < HR_FLAG_BPM ? "For this speed, your heart rate was about what it usually is." :
          "For this speed, your heart rate was about " + fmt0(Math.abs(resp)) + " beats per minute " + (resp > 0 ? "higher" : "lower") +
          " than usual." + (Math.abs(resp) >= 30 ? " That is so far from usual that the heart-rate sensor may not have measured well." :
          resp > 0 ? " Heat, hills, tiredness or a busy day can all do that." : ""));
      }
      if (pacing) {
        var dd = (pacing[1].pace - pacing[0].pace) * 60;
        parts.push(Math.abs(dd) < 10 ? "You ran both halves at about the same pace." :
          "You ran the second half " + (dd > 0 ? "slower" : "faster") + " than the first (" + fmtPace(pacing[0].pace) + " then " + fmtPace(pacing[1].pace) + " per km).");
      }
      if (FOCUS[fname]) parts.push(FOCUS[fname].plain);
      c.appendChild(el("p", "card__text", parts.join(" ")));
      return c;
    }
    function understandingCard() {
      var c = card("Understanding your run", "What the measurements mean");
      var dl = el("dl", "act-terms");
      [["Pace", "Minutes needed to run one kilometre. A lower value means a faster pace."],
       ["Heart rate", "How your body responds to exercise. It can change with speed, hills, heat and tiredness."],
       ["Elevation", "Altitude throughout the session. Elevation gain adds up all uphill climbing."]]
        .forEach(function (t) { append(dl, [el("dt", "", t[0]), el("dd", "", t[1])]); });
      c.appendChild(dl);
      return c;
    }
  }

  root.Activity = {
    render: render, regressionChart: regressionChart, hrBaseline: hrBaseline, parseTrace: parseTrace, loadTraces: loadTraces,
    runFromRow: runFromRow, runsFromRows: runsFromRows, traceStats: traceStats, FOCUS: FOCUS, focusChip: focusChip,
    intervalTag: intervalTag, runTags: runTags, HR_FLAG_BPM: HR_FLAG_BPM
  };
})(typeof window !== "undefined" ? window : this);
