/* Tempo settings page (settings.html). Runner: profile, display, training and heart-rate zones (Figma 5 "Settings user").
   Coach / Medical professional: workspace units and language only (Figma 5 "Settings-monitor").
   Everything is stored in this browser's localStorage; nothing is sent anywhere. */
(function () {
  "use strict";
  var SESSION_KEY = "runtracker_session", RUNNER_KEY = "tempo_settings_runner", PRO_KEY = "tempo_settings_pro";
  var ATHLETE_KEY = "runtracker_athlete"; // written by index.html for the runner shown there
  var RUNNER_ROLES = ["Beginner runner", "Advanced runner"];
  var ZONE_PCT = [0.5, 0.6, 0.7, 0.8, 0.9, 1.0]; // zone edges as a share of max HR (Figma example: 192 -> 96-115 ... 173-192)
  var ZONE_NAMES = ["Very light", "Easy", "Moderate", "Hard", "Very hard"];

  function read(key) { try { return JSON.parse(localStorage.getItem(key)) || null; } catch (e) { return null; } }
  function write(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function intOr(v, d) { var n = parseInt(v, 10); return isNaN(n) ? d : n; }
  function radio(form, name) { var r = form.querySelector('input[name="' + name + '"]:checked'); return r ? r.value : null; }
  function setRadio(form, name, value) { form.querySelectorAll('input[name="' + name + '"]').forEach(function (r) { r.checked = r.value === value; }); }

  var session = read(SESSION_KEY);
  var role = session && session.role;
  var runner = RUNNER_ROLES.indexOf(role) !== -1;
  document.querySelectorAll("[data-crumb-role]").forEach(function (s) { s.textContent = runner ? "Runner" : role ? "Professional" : "Tempo"; });
  if (!role) { $("set-none").hidden = false; return; }
  if (runner) initRunner(); else initPro();

  // Zones from a maximum heart rate: [lower, upper] per zone, as in the Figma example.
  function zonesFromMax(max) {
    var out = [];
    for (var i = 0; i < 5; i++) {
      var lo = i === 0 ? Math.round(max * ZONE_PCT[0]) : Math.floor(max * ZONE_PCT[i]) + 1;
      out.push([lo, i === 4 ? max : Math.floor(max * ZONE_PCT[i + 1])]);
    }
    return out;
  }

  function initRunner() {
    var form = $("set-runner");
    form.hidden = false;
    var athlete = null;
    try { athlete = localStorage.getItem(ATHLETE_KEY); } catch (e) {}
    var saved = read(RUNNER_KEY) || {};
    var s = {
      name: saved.name || (athlete ? "Runner " + athlete : "Runner"),
      age: saved.age || "", language: saved.language || "en", units: saved.units || "metric",
      goal: saved.goal || "fitness", weeklyKm: saved.weeklyKm || "", raceDate: saved.raceDate || "", status: saved.status || "active",
      hrMethod: saved.hrMethod || "age", maxHr: saved.maxHr || "", zones: saved.zones || null
    };
    $("s-name").value = s.name;
    $("s-athlete").value = athlete || "Open the overview first";
    $("s-age").value = s.age;
    $("s-lang").value = s.language;
    $("s-units").value = s.units;
    $("s-goal").value = s.goal;
    $("s-weekly").value = s.weeklyKm;
    $("s-race").value = s.raceDate;
    setRadio(form, "status", s.status);
    setRadio(form, "hrMethod", s.hrMethod);
    $("s-max").value = s.maxHr;
    var ownZones = s.zones; // only used with "Set my own heart rate zones"

    function currentMax() {
      var method = radio(form, "hrMethod"), age = intOr($("s-age").value, null);
      if (method === "age") return age && age >= 10 && age <= 99 ? 220 - age : null;
      if (method === "max") { var m = intOr($("s-max").value, null); return m && m >= 120 && m <= 230 ? m : null; }
      return ownZones ? ownZones[4][1] : null;
    }

    function drawUnits() {
      var imp = $("s-units").value === "imperial", row = $("s-preview");
      row.textContent = "";
      // Example run from the design: 10.6 km, 5:45 /km, 132 m.
      var items = imp ? [["6.6 mi", "Distance"], ["9:15/mi", "Pace"], ["433 ft", "Ascent"]] : [["10.6 km", "Distance"], ["5:45/km", "Pace"], ["132 m", "Ascent"]];
      items.forEach(function (it) { var d = el("div"); d.appendChild(el("b", "", it[0])); d.appendChild(el("span", "", it[1])); row.appendChild(d); });
    }

    function drawHr() {
      var method = radio(form, "hrMethod");
      $("s-max-edit").hidden = method !== "max";
      if (method === "zones" && !ownZones) ownZones = zonesFromMax(currentMaxFallback());
      var max = currentMax();
      $("s-max-label").textContent = method === "age" ? "Estimated maximum heart rate" : method === "max" ? "Your maximum heart rate" : "Top of your zone 5";
      $("s-max-out").textContent = max === null ? "—" : String(max);
      $("s-max-note").textContent = method === "age" ? (max === null ? "Enter your age in Personal profile to estimate it." : "220 − age (" + $("s-age").value + "). A rough population estimate.")
        : method === "max" ? (max === null ? "Enter a value between 120 and 230 bpm." : "From your own test or a hard race effort.")
        : "Edit the ranges in the table below.";
      var zones = method === "zones" ? ownZones : max === null ? null : zonesFromMax(max);
      var body = $("s-zones");
      body.textContent = "";
      for (var i = 0; i < 5; i++) {
        var tr = el("tr"), th = el("th"), td = el("td", "num");
        th.scope = "row";
        th.appendChild(el("i", "set-zone-dot set-zone-dot--" + (i + 1)));
        th.appendChild(el("b", "", "Zone " + (i + 1)));
        th.appendChild(el("span", "", ZONE_NAMES[i]));
        if (method === "zones") {
          td.appendChild(zoneInput(i, 0)); td.appendChild(document.createTextNode("–")); td.appendChild(zoneInput(i, 1));
        } else td.textContent = zones ? zones[i][0] + "–" + zones[i][1] : "—";
        tr.appendChild(th); tr.appendChild(td); body.appendChild(tr);
      }
    }
    function currentMaxFallback() {
      var age = intOr($("s-age").value, null), m = intOr($("s-max").value, null);
      return m && m >= 120 && m <= 230 ? m : age && age >= 10 && age <= 99 ? 220 - age : 190;
    }
    function zoneInput(i, j) {
      var inp = el("input", "text-input set-zone-input");
      inp.type = "number"; inp.min = 40; inp.max = 230; inp.value = ownZones[i][j];
      inp.setAttribute("aria-label", "Zone " + (i + 1) + (j ? " upper" : " lower") + " limit (bpm)");
      inp.addEventListener("change", function () {
        ownZones[i][j] = intOr(inp.value, ownZones[i][j]);
        // Keep the zones joined: the next zone starts one beat above this one's top.
        if (j === 1 && i < 4) ownZones[i + 1][0] = ownZones[i][1] + 1;
        if (j === 0 && i > 0) ownZones[i - 1][1] = ownZones[i][0] - 1;
        drawHr();
      });
      return inp;
    }

    form.addEventListener("input", function (e) {
      if (e.target.classList.contains("set-zone-input")) return;
      $("s-status").textContent = "Unsaved changes.";
      if (e.target.id === "s-units") drawUnits();
      if (e.target.name === "hrMethod" || e.target.id === "s-age" || e.target.id === "s-max") drawHr();
    });
    form.addEventListener("change", function () { if ($("s-status").textContent !== "Unsaved changes.") $("s-status").textContent = "Unsaved changes."; });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var method = radio(form, "hrMethod");
      var out = {
        name: $("s-name").value.trim() || s.name, age: $("s-age").value, language: $("s-lang").value, units: $("s-units").value,
        goal: $("s-goal").value, weeklyKm: $("s-weekly").value, raceDate: $("s-race").value, status: radio(form, "status") || "active",
        hrMethod: method, maxHr: $("s-max").value, zones: method === "zones" ? ownZones : null, maxHrUsed: currentMax(),
        savedAt: new Date().toISOString()
      };
      $("s-status").textContent = write(RUNNER_KEY, out) ? "Saved in this browser." : "Could not save: this browser blocks local storage.";
    });

    drawUnits();
    drawHr();
  }

  function initPro() {
    var form = $("set-pro"), saved = read(PRO_KEY) || {};
    form.hidden = false;
    $("p-units").value = saved.units || "metric";
    $("p-lang").value = saved.language || "en";
    form.addEventListener("change", function () { $("p-status").textContent = "Unsaved changes."; });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var ok = write(PRO_KEY, { units: $("p-units").value, language: $("p-lang").value, savedAt: new Date().toISOString() });
      $("p-status").textContent = ok ? "Saved in this browser." : "Could not save: this browser blocks local storage.";
    });
  }
})();
