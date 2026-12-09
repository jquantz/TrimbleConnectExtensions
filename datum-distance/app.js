/* Datum Distance — Trimble Connect 3D Viewer extension
 * Colors objects by their distance from a datum along X, Y or Z and labels them.
 * All geometry is kept internally in METERS (Workspace API bounding boxes are meters);
 * markups are sent in MILLIMETERS, as the Markup API requires.
 */
(function () {
  "use strict";

  // ---------- state ----------
  const state = {
    api: null,
    datum: null,            // {x,y,z} in meters
    axis: "z",
    picking: false,
    results: [],            // [{modelId,id,name,p:{x,y,z},d,color}]
    colored: new Map(),     // modelId -> Set(runtimeIds) colored by us
    markupIds: [],          // ids of markups we created
    sort: { key: "d", dir: -1 },
  };

  const $ = (id) => document.getElementById(id);
  const AXES = ["x", "y", "z"];
  const CHUNK = 500;

  // ---------- settings persistence (best effort) ----------
  const SETTINGS = ["datumRef", "targets", "objRef", "units", "decimals", "colorMode", "range", "tol", "maxLabels", "leader", "pfFormat", "pfUnits"];
  const CHECKS = ["labels", "showAbs"];
  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem("datumDistance.settings") || "{}");
      SETTINGS.forEach((k) => { if (s[k] !== undefined) $(k).value = s[k]; });
      CHECKS.forEach((k) => { if (s[k] !== undefined) $(k).checked = s[k]; });
      if (s.axis) state.axis = s.axis;
    } catch (e) { /* storage unavailable */ }
  }
  function saveSettings() {
    try {
      const s = { axis: state.axis };
      SETTINGS.forEach((k) => (s[k] = $(k).value));
      CHECKS.forEach((k) => (s[k] = $(k).checked));
      localStorage.setItem("datumDistance.settings", JSON.stringify(s));
    } catch (e) { /* ignore */ }
  }

  // ---------- units ----------
  const M_PER = { m: 1, mm: 0.001, ft: 0.3048, in: 0.0254, ftin: 0.3048 };
  const unit = () => $("units").value;
  const decimals = () => Math.max(0, Math.min(6, parseInt($("decimals").value, 10) || 0));
  const toUnit = (m) => m / M_PER[unit()];
  const fromUnit = (v) => v * M_PER[unit()];
  const inputUnitLabel = () => (unit() === "ftin" ? "ft" : unit());

  function fmt(m, signed) {
    // treat values that round to zero at the shown precision as exactly zero (no "−0.000")
    const step = unit() === "ftin" ? 0.0254 / 16 : M_PER[unit()] * Math.pow(10, -decimals());
    if (Math.abs(m) < step / 2) m = 0;
    const sign = signed ? (m > 0 ? "+" : m < 0 ? "−" : "±") : (m < 0 ? "−" : "");
    const a = Math.abs(m);
    if (unit() === "ftin") {
      const totalIn = a / 0.0254;
      let ft = Math.floor(totalIn / 12);
      const denom = 16; // nearest 1/16"
      let inch = Math.round((totalIn - ft * 12) * denom) / denom;
      if (inch >= 12) { ft += 1; inch -= 12; }
      const whole = Math.floor(inch);
      const frac = Math.round((inch - whole) * denom);
      let fracStr = "";
      if (frac) { let n = frac, d = denom; while (n % 2 === 0) { n /= 2; d /= 2; } fracStr = ` ${n}/${d}`; }
      return `${sign}${ft}'-${whole}${fracStr}"`;
    }
    return `${sign}${toUnit(a).toFixed(decimals())} ${unit()}`;
  }

  // ---------- messages ----------
  function msg(text, kind) {
    const el = $("msg");
    el.textContent = text || "";
    el.className = kind || "";
  }

  // ---------- colors ----------
  function lerp(a, b, t) { return a + (b - a) * t; }
  function ramp(stops, t) {
    t = Math.max(0, Math.min(1, t));
    const n = stops.length - 1;
    const i = Math.min(n - 1, Math.floor(t * n));
    const f = t * n - i;
    const a = stops[i], b = stops[i + 1];
    return { r: Math.round(lerp(a[0], b[0], f)), g: Math.round(lerp(a[1], b[1], f)), b: Math.round(lerp(a[2], b[2], f)) };
  }
  const DIVERGING = [[33, 102, 172], [103, 169, 207], [209, 229, 240], [247, 247, 247], [253, 219, 199], [239, 138, 98], [178, 24, 43]];
  const RAINBOW = [[48, 18, 59], [70, 107, 227], [40, 187, 236], [50, 241, 152], [164, 252, 60], [237, 208, 58], [251, 128, 34], [210, 49, 5], [122, 4, 3]];
  const STEPS = 24; // quantize so objects can be colored in a few batched calls
  const quant = (t) => Math.round(Math.max(0, Math.min(1, t)) * STEPS) / STEPS;
  const hex = (c) => "#" + [c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("");

  function buildColorizer(values) {
    const mode = $("colorMode").value;
    const rangeIn = parseFloat($("range").value);
    if (mode === "tolerance") {
      const tol = Math.abs(fromUnit(parseFloat($("tol").value) || 0));
      const below = { r: 33, g: 102, b: 172 }, ok = { r: 30, g: 160, b: 70 }, above = { r: 200, g: 30, b: 40 };
      return {
        color: (d) => (d > tol ? above : d < -tol ? below : ok),
        legend: { css: `linear-gradient(90deg, ${hex(below)} 0 33%, ${hex(ok)} 33% 67%, ${hex(above)} 67%)`,
                  ticks: [`< −${fmt(tol)}`, `within ±${fmt(tol)}`, `> +${fmt(tol)}`] },
      };
    }
    if (mode === "sequential") {
      let lo = values.reduce((a, b) => Math.min(a, b), Infinity), hi = values.reduce((a, b) => Math.max(a, b), -Infinity);
      if (!isNaN(rangeIn) && rangeIn > 0) { const r = fromUnit(rangeIn); lo = -r; hi = r; }
      if (hi - lo < 1e-9) { hi = lo + 1e-9; }
      return {
        color: (d) => ramp(RAINBOW, quant((d - lo) / (hi - lo))),
        legend: { css: `linear-gradient(90deg, ${RAINBOW.map((c) => `rgb(${c})`).join(",")})`,
                  ticks: [fmt(lo, true), fmt((lo + hi) / 2, true), fmt(hi, true)] },
      };
    }
    // diverging, symmetric around the datum
    let r = values.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
    if (!isNaN(rangeIn) && rangeIn > 0) r = fromUnit(rangeIn);
    if (r < 1e-9) r = 1e-9;
    return {
      color: (d) => ramp(DIVERGING, quant((d / r + 1) / 2)),
      legend: { css: `linear-gradient(90deg, ${DIVERGING.map((c) => `rgb(${c})`).join(",")})`,
                ticks: [fmt(-r, true), "datum", fmt(r, true)] },
    };
  }

  // ---------- helpers ----------
  function chunks(arr, n) { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; }

  async function boundingBoxes(modelId, ids) {
    const out = [];
    for (const part of chunks(ids, CHUNK)) {
      const res = await state.api.viewer.getObjectBoundingBoxes(modelId, part);
      out.push(...(res || []));
    }
    return out;
  }

  async function objectNames(modelId, ids) {
    const names = new Map();
    for (const part of chunks(ids, CHUNK)) {
      try {
        const props = await state.api.viewer.getObjectProperties(modelId, part);
        (props || []).forEach((p) => names.set(p.id, (p.product && p.product.name) || p.class || `#${p.id}`));
      } catch (e) { /* names are optional */ }
    }
    return names;
  }

  function refPoint(box, ref, axis) {
    const c = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 };
    if (ref === "min") c[axis] = box.min[axis];
    if (ref === "max") c[axis] = box.max[axis];
    return c;
  }

  function validBox(b) {
    return b && b.min && b.max && AXES.every((a) => isFinite(b.min[a]) && isFinite(b.max[a])) && b.max.x >= b.min.x;
  }

  async function getTargetIds() {
    if ($("targets").value === "visible") {
      const mo = await state.api.viewer.getObjects(undefined, { visible: true });
      return (mo || []).map((m) => ({ modelId: m.modelId, ids: (m.objects || []).map((o) => o.id) })).filter((m) => m.ids.length);
    }
    const sel = await state.api.viewer.getSelection();
    return (sel || []).map((s) => ({ modelId: s.modelId, ids: s.objectRuntimeIds || [] })).filter((m) => m.ids.length);
  }

  // ---------- datum ----------
  function setDatum(p, source) {
    state.datum = { x: p.x, y: p.y, z: p.z };
    renderDatum();
    $("datumSrc").textContent = source;
    drawDatumMarker().catch(() => {});
  }

  function renderDatum() {
    const p = state.datum;
    const dp = Math.max(decimals(), unit() === "mm" ? 1 : 3);
    ["x", "y", "z"].forEach((a) => {
      const el = $("d" + a.toUpperCase());
      el.value = p ? +toUnit(p[a]).toFixed(dp) : "";
    });
    document.querySelectorAll("#datumXYZ b").forEach((b, i) => {
      const on = AXES[i] === state.axis;
      b.style.color = on ? "var(--blue)" : "";
      b.nextElementSibling.style.borderColor = on ? "var(--blue)" : "";
      b.textContent = AXES[i].toUpperCase();
    });
    document.querySelectorAll(".unitLbl").forEach((e) => (e.textContent = inputUnitLabel()));
  }

  function datumFromInputs() {
    const v = AXES.map((a) => parseFloat($("d" + a.toUpperCase()).value));
    if (v.some((n) => isNaN(n))) return;
    state.datum = { x: fromUnit(v[0]), y: fromUnit(v[1]), z: fromUnit(v[2]) };
    $("datumSrc").textContent = `Typed coordinates (${inputUnitLabel()}).`;
    drawDatumMarker().catch(() => {});
  }

  async function startPick() {
    if (state.picking) return stopPick();
    state.picking = true;
    $("btnPick").textContent = "Cancel pick";
    $("btnPick").classList.add("active");
    msg("Click a point on the model to set the datum.");
    try {
      await state.api.viewer.activateTool("picking", {
        instruction: { title: "Datum Distance", text: "Click a point to set the datum", timeout: 5000 },
      });
    } catch (e) { /* tool may already be active */ }
  }

  async function stopPick() {
    state.picking = false;
    $("btnPick").textContent = "Pick point";
    $("btnPick").classList.remove("active");
    try { await state.api.viewer.activateTool("reset"); } catch (e) { /* ignore */ }
  }

  // The pick event doesn't document its units. Cross-check against the picked object's
  // bounding box (documented as meters) and convert from millimeters if needed.
  async function onPicked(d) {
    if (!state.picking || !d || !d.position) return;
    await stopPick();
    let p = { x: d.position.x, y: d.position.y, z: d.position.z };
    let note = "";
    if (d.modelId && d.objectRuntimeId !== undefined && d.objectRuntimeId !== null) {
      try {
        const [bb] = await state.api.viewer.getObjectBoundingBoxes(d.modelId, [d.objectRuntimeId]);
        if (bb && validBox(bb.boundingBox)) {
          const b = bb.boundingBox;
          const size = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
          const tol = size * 0.05 + 0.05;
          const inside = (q) => AXES.every((a) => q[a] >= b.min[a] - tol && q[a] <= b.max[a] + tol);
          const mm = { x: p.x / 1000, y: p.y / 1000, z: p.z / 1000 };
          if (!inside(p) && inside(mm)) { p = mm; note = " (converted from mm)"; }
        }
      } catch (e) { /* keep as-is */ }
    }
    setDatum(p, `Picked point${note}.`);
    msg("Datum set. Choose a direction and press Color & measure.", "ok");
  }

  async function datumFromSelection() {
    try {
      const sel = await state.api.viewer.getSelection();
      const groups = (sel || []).filter((s) => s.objectRuntimeIds && s.objectRuntimeIds.length);
      if (!groups.length) return msg("Select one or more objects first.", "err");
      const u = { min: { x: Infinity, y: Infinity, z: Infinity }, max: { x: -Infinity, y: -Infinity, z: -Infinity } };
      let n = 0;
      for (const g of groups) {
        for (const bb of await boundingBoxes(g.modelId, g.objectRuntimeIds)) {
          if (!validBox(bb.boundingBox)) continue;
          n++;
          AXES.forEach((a) => {
            u.min[a] = Math.min(u.min[a], bb.boundingBox.min[a]);
            u.max[a] = Math.max(u.max[a], bb.boundingBox.max[a]);
          });
        }
      }
      if (!n) return msg("Couldn't read the geometry of the selection.", "err");
      const ref = $("datumRef").value;
      const label = { center: "center", min: "low side", max: "high side" }[ref];
      setDatum(refPoint(u, ref, state.axis), `From ${n} selected object${n > 1 ? "s" : ""} (${label} in ${state.axis.toUpperCase()}).`);
      msg("Datum set from selection.", "ok");
    } catch (e) {
      msg("Couldn't read the selection: " + (e && e.message ? e.message : e), "err");
    }
  }

  // ---------- points from file ----------
  // Raw values are kept in file units so changing units/format/shift re-applies without re-uploading.
  const FILE_M = { m: 1, mm: 0.001, ft: 0.3048, usft: 1200 / 3937, in: 0.0254 };
  const NUM = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
  const file = { name: "", text: "", raw: [], markupIds: [], format: "" };

  function parsePoints(text, format) {
    const pts = [];
    let skipped = 0, neHeader = false, used = format === "auto" ? null : format;
    const lines = text.replace(/^﻿/, "").split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || /^(#|\/\/|;|%)/.test(line)) continue;
      const t = line.split(/[\s,;]+/).filter(Boolean);
      if (!used) { // decide from the first data line, then apply it to the whole file
        if (t.length >= 4 && NUM.test(t[1]) && NUM.test(t[2]) && NUM.test(t[3]) && (!NUM.test(t[0]) || /^\d+$/.test(t[0]))) used = neHeader ? "pnez" : "ixyz";
        else if (t.length >= 3 && NUM.test(t[0]) && NUM.test(t[1]) && NUM.test(t[2])) used = neHeader ? "nez" : "xyz";
        else {
          // a header row: northing listed before easting means N,E order (e.g. "Point,Northing,Easting,Elevation")
          const h = t.map((x) => x.toLowerCase());
          const iN = h.findIndex((x) => /^(n|north|northing|y)$/.test(x)), iE = h.findIndex((x) => /^(e|east|easting|x)$/.test(x));
          if (iN >= 0 && iE >= 0) neHeader = iN < iE;
          skipped++; continue;
        }
      }
      const hasId = used === "ixyz" || used === "pnez";
      const o = hasId ? 1 : 0;
      const v = [t[o], t[o + 1], t[o + 2]];
      if (t.length < o + 3 || !v.every((s) => NUM.test(s))) { skipped++; continue; }
      const [a, b, c] = v.map(Number);
      const ne = used === "nez" || used === "pnez"; // northing = Y, easting = X
      const id = hasId ? t[0] : String(pts.length + 1);
      const desc = t.slice(o + 3).join(" ");
      pts.push({ id, desc, x: ne ? b : a, y: ne ? a : b, z: c });
    }
    return { pts, skipped, used: used || format };
  }

  function filePoints() {
    const f = FILE_M[$("pfUnits").value] || 1;
    const s = ["pfDX", "pfDY", "pfDZ"].map((id) => parseFloat($(id).value) || 0);
    return file.raw.map((r) => ({
      name: `Pt ${r.id}${r.desc ? " · " + r.desc : ""}`,
      p: { x: (r.x + s[0]) * f, y: (r.y + s[1]) * f, z: (r.z + s[2]) * f },
    }));
  }

  async function removeFileMarkers() {
    if (file.markupIds.length) { try { await state.api.markup.removeMarkups(file.markupIds); } catch (e) {} }
    file.markupIds = [];
  }

  // rows: optional [{p,color}] to color; otherwise neutral grey
  async function drawFileMarkers(rows) {
    if (!state.api) return;
    await removeFileMarkers();
    const list = rows || filePoints().map((fp) => ({ p: fp.p, color: { r: 80, g: 86, b: 94 } }));
    const markups = list.map((r) => ({ color: { ...r.color, a: 255 }, start: mmPick(r.p) }));
    for (const part of chunks(markups, 200)) {
      const res = await state.api.markup.addSinglePointMarkups(part);
      (res || []).forEach((m) => m.id !== undefined && file.markupIds.push(m.id));
    }
  }

  function pointsExtent(pts) {
    const mn = { x: Infinity, y: Infinity, z: Infinity }, mx = { x: -Infinity, y: -Infinity, z: -Infinity };
    pts.forEach(({ p }) => AXES.forEach((a) => { mn[a] = Math.min(mn[a], p[a]); mx[a] = Math.max(mx[a], p[a]); }));
    return { min: mn, max: mx };
  }

  // dir: unit-ish vector from the target toward the camera (default: a SW three-quarter view)
  async function lookAtPoint(c, size, dir) {
    const s = Math.max(size, 2), d = dir || { x: -0.6, y: -0.9, z: 0.7 };
    try {
      await state.api.viewer.setCamera(
        { position: { x: c.x + d.x * s, y: c.y + d.y * s, z: c.z + d.z * s }, lookAt: c, upDirection: { x: 0, y: 0, z: 1 } },
        { animationTime: 400 }
      );
    } catch (e) { /* camera move is a convenience */ }
  }

  async function zoomToPoints() {
    const pts = filePoints();
    if (!pts.length) return;
    const e = pointsExtent(pts);
    const c = { x: (e.min.x + e.max.x) / 2, y: (e.min.y + e.max.y) / 2, z: (e.min.z + e.max.z) / 2 };
    const dx = e.max.x - e.min.x, dy = e.max.y - e.min.y;
    // long, narrow sets (a wall line, a curb, a row of anchors) read best from the side
    let dir;
    if (dx > 3 * dy) dir = { x: 0, y: -0.75, z: 0.35 };
    else if (dy > 3 * dx) dir = { x: -0.75, y: 0, z: 0.35 };
    await lookAtPoint(c, Math.max(dx, dy, e.max.z - e.min.z), dir);
  }

  function describeFile() {
    const info = $("pfInfo");
    if (!file.raw.length) { info.className = "hint"; return; }
    const pts = filePoints(), e = pointsExtent(pts);
    const rng = (a) => `${a.toUpperCase()} ${fmt(e.min[a])} to ${fmt(e.max[a])}`;
    const fmtName = { xyz: "X, Y, Z", ixyz: "ID, X, Y, Z", nez: "N, E, Z", pnez: "ID, N, E, Z" }[file.format] || file.format;
    info.className = "hint ok";
    info.innerHTML = `<b>${esc(file.name)}</b>: ${pts.length.toLocaleString()} points (${esc(fmtName)})` +
      (file.skipped ? `, ${file.skipped} line${file.skipped > 1 ? "s" : ""} skipped` : "") +
      `<br>${esc(rng("x"))}<br>${esc(rng("y"))}<br>${esc(rng("z"))}`;
  }

  async function applyFile(rezoom) {
    const r = parsePoints(file.text, $("pfFormat").value);
    file.raw = r.pts; file.skipped = r.skipped; file.format = r.used;
    $("btnPtsZoom").disabled = $("btnPtsRemove").disabled = !file.raw.length;
    if (!file.raw.length) {
      await removeFileMarkers();
      $("pfInfo").className = "hint err";
      $("pfInfo").textContent = `No points found in ${file.name}. Each line needs at least three numbers (X, Y, Z), optionally after a point ID.`;
      return;
    }
    describeFile();
    await clearOutput(true);
    await drawFileMarkers();
    if (rezoom) await zoomToPoints();
  }

  async function loadPointFile(f) {
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) return msg("That file is over 20 MB; split it into smaller files.", "err");
    file.name = f.name;
    file.text = await f.text();
    $("targets").value = "file";
    syncTargets();
    await applyFile(true);
    if (file.raw.length) msg(`Loaded ${file.raw.length.toLocaleString()} points. Set a datum, choose X, Y or Z, then Color & measure.`, "ok");
  }

  async function removeFile() {
    await clearOutput(true);
    await removeFileMarkers();
    Object.assign(file, { name: "", text: "", raw: [], format: "" });
    $("pointFile").value = "";
    $("btnPtsZoom").disabled = $("btnPtsRemove").disabled = true;
    $("pfInfo").className = "hint";
    $("pfInfo").textContent = "Point file removed.";
  }

  function syncTargets() {
    const isFile = $("targets").value === "file";
    $("fileBox").classList.toggle("hidden", !isFile);
    $("objRefWrap").style.display = isFile ? "none" : "contents";
  }

  // ---------- markups ----------
  const mmPick = (p) => ({ positionX: p.x * 1000, positionY: p.y * 1000, positionZ: p.z * 1000 });
  let datumMarkupIds = [];

  async function drawDatumMarker() {
    if (!state.api || !state.datum) return;
    if (datumMarkupIds.length) { try { await state.api.markup.removeMarkups(datumMarkupIds); } catch (e) {} datumMarkupIds = []; }
    const p = state.datum;
    const end = { x: p.x, y: p.y, z: p.z + leaderM() * 1.5 };
    const res = await state.api.markup.addTextMarkup([{
      color: { r: 0, g: 99, b: 163, a: 255 },
      start: mmPick(p), end: mmPick(end),
      text: `DATUM ${state.axis.toUpperCase()} = ${fmt(p[state.axis])}`,
    }]);
    datumMarkupIds = (res || []).map((m) => m.id).filter((id) => id !== undefined);
  }

  const leaderM = () => Math.max(0, parseFloat($("leader").value) || 0.5);

  async function addLabels(rows) {
    const max = Math.max(1, parseInt($("maxLabels").value, 10) || 150);
    // label the farthest objects first so the extremes are always visible
    const pick = [...rows].sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, max);
    const unsigned = $("showAbs").checked;
    const L = leaderM();
    const markups = pick.map((r) => ({
      color: { ...r.color, a: 255 },
      start: r.modelId === null ? mmPick(r.p) : { ...mmPick(r.p), modelId: r.modelId, objectId: r.id },
      end: mmPick({ x: r.p.x, y: r.p.y, z: r.p.z + L }),
      text: unsigned ? fmt(Math.abs(r.d)) : fmt(r.d, true),
    }));
    for (const part of chunks(markups, 100)) {
      const res = await state.api.markup.addTextMarkup(part);
      (res || []).forEach((m) => m.id !== undefined && state.markupIds.push(m.id));
    }
    return pick.length;
  }

  // ---------- run ----------
  async function run() {
    if (!state.api) return msg("Not connected to Trimble Connect.", "err");
    if (!state.datum) datumFromInputs();
    if (!state.datum) return msg("Set a datum first.", "err");
    saveSettings();
    $("btnRun").disabled = true;
    msg("Measuring…");
    try {
      await clearOutput(false);
      const fromFile = $("targets").value === "file";
      if (fromFile && !file.raw.length) { $("btnRun").disabled = false; return msg("Choose a point file first.", "err"); }
      const groups = fromFile ? [] : await getTargetIds();
      const total = fromFile ? file.raw.length : groups.reduce((s, g) => s + g.ids.length, 0);
      if (!total) {
        $("btnRun").disabled = false;
        return msg($("targets").value === "selected" ? "Select the objects to measure first." : "No visible objects found.", "err");
      }
      if (total > 20000 && !confirm(`Measure ${total.toLocaleString()} objects? This may take a while.`)) {
        $("btnRun").disabled = false; return msg("");
      }

      const axis = state.axis, ref = $("objRef").value, datumV = state.datum[axis];
      const rows = [];
      if (fromFile) filePoints().forEach((fp, i) => rows.push({ modelId: null, id: i, name: fp.name, p: fp.p, d: fp.p[axis] - datumV }));
      for (const g of groups) {
        const boxes = await boundingBoxes(g.modelId, g.ids);
        const names = await objectNames(g.modelId, boxes.map((b) => b.id));
        for (const bb of boxes) {
          if (!validBox(bb.boundingBox)) continue;
          const p = refPoint(bb.boundingBox, ref, axis);
          rows.push({ modelId: g.modelId, id: bb.id, name: names.get(bb.id) || `#${bb.id}`, p, d: p[axis] - datumV });
        }
        msg(`Measuring… ${rows.length.toLocaleString()} / ${total.toLocaleString()}`);
      }
      if (!rows.length) { $("btnRun").disabled = false; return msg("None of the objects returned geometry.", "err"); }

      // color
      const cz = buildColorizer(rows.map((r) => r.d));
      const batches = new Map(); // modelId|hex -> {modelId, color, ids}
      rows.forEach((r) => {
        r.color = cz.color(r.d);
        if (r.modelId === null) return; // file points are colored as markers below
        const k = r.modelId + "|" + hex(r.color);
        if (!batches.has(k)) batches.set(k, { modelId: r.modelId, color: r.color, ids: [] });
        batches.get(k).ids.push(r.id);
      });
      msg("Coloring…");
      for (const b of batches.values()) {
        for (const part of chunks(b.ids, 2000)) {
          await state.api.viewer.setObjectState(
            { modelObjectIds: [{ modelId: b.modelId, objectRuntimeIds: part }] },
            { color: { ...b.color, a: 255 } }
          );
        }
        if (!state.colored.has(b.modelId)) state.colored.set(b.modelId, new Set());
        b.ids.forEach((id) => state.colored.get(b.modelId).add(id));
      }

      if (fromFile) await drawFileMarkers(rows);

      let labeled = 0;
      if ($("labels").checked) { msg("Adding labels…"); labeled = await addLabels(rows); }
      await drawDatumMarker().catch(() => {});

      state.results = rows;
      renderResults(cz.legend);
      const lblNote = $("labels").checked ? (labeled < rows.length ? ` Labeled the ${labeled} farthest.` : " All labeled.") : "";
      msg(`Measured ${rows.length.toLocaleString()} ${fromFile ? "point" : "object"}${rows.length > 1 ? "s" : ""} along ${axis.toUpperCase()}.${lblNote}`, "ok");
    } catch (e) {
      console.error(e);
      msg("Something went wrong: " + (e && e.message ? e.message : e), "err");
    }
    $("btnRun").disabled = false;
  }

  async function clearOutput(all, dropPoints) {
    const api = state.api;
    if (!api) return;
    for (const [modelId, set] of state.colored) {
      for (const part of chunks([...set], 2000)) {
        try { await api.viewer.setObjectState({ modelObjectIds: [{ modelId, objectRuntimeIds: part }] }, { color: "reset" }); } catch (e) {}
      }
    }
    state.colored.clear();
    if (state.markupIds.length) { try { await api.markup.removeMarkups(state.markupIds); } catch (e) {} }
    state.markupIds = [];
    if (all) {
      if (datumMarkupIds.length) { try { await api.markup.removeMarkups(datumMarkupIds); } catch (e) {} }
      datumMarkupIds = [];
      const hadColoredPoints = state.results.some((r) => r.modelId === null);
      state.results = [];
      $("results").classList.add("hidden");
      if (dropPoints) await removeFileMarkers();
      else if (hadColoredPoints && file.raw.length) await drawFileMarkers();
    }
  }

  // ---------- results UI ----------
  let lastLegend = null;
  function renderResults(legend) {
    if (legend) lastLegend = legend;
    const rows = state.results;
    if (!rows.length) return $("results").classList.add("hidden");
    $("results").classList.remove("hidden");
    if (lastLegend) {
      $("legendBar").style.background = lastLegend.css;
      $("legendTicks").innerHTML = lastLegend.ticks.map((t) => `<span>${esc(t)}</span>`).join("");
    }
    const ds = rows.map((r) => r.d);
    const mean = ds.reduce((a, b) => a + b, 0) / ds.length;
    $("stats").innerHTML = [
      ["Count", rows.length.toLocaleString()],
      ["Min", fmt(ds.reduce((a, b) => Math.min(a, b), Infinity), true)],
      ["Max", fmt(ds.reduce((a, b) => Math.max(a, b), -Infinity), true)],
      ["Mean", fmt(mean, true)],
    ].map(([k, v]) => `<div><span>${k}</span>${esc(v)}</div>`).join("");

    const { key, dir } = state.sort;
    const sorted = [...rows].sort((a, b) => (key === "name" ? a.name.localeCompare(b.name) : a.d - b.d) * dir);
    const shown = sorted.slice(0, 2000);
    $("tbody").innerHTML = shown.map((r, i) =>
      `<tr data-i="${i}"><td><span class="sw" style="background:${hex(r.color)}"></span>${esc(r.name)}</td><td class="num">${esc(fmt(r.d, true))}</td></tr>`
    ).join("") + (sorted.length > shown.length ? `<tr><td colspan="2" class="hint">…and ${sorted.length - shown.length} more (see CSV)</td></tr>` : "");
    $("tbody").onclick = (ev) => {
      const tr = ev.target.closest("tr[data-i]");
      if (tr) focusObject(shown[+tr.dataset.i]);
    };
  }

  async function focusObject(r) {
    if (!r) return;
    if (r.modelId === null) return lookAtPoint(r.p, 6);
    const sel = { modelObjectIds: [{ modelId: r.modelId, objectRuntimeIds: [r.id] }] };
    try { await state.api.viewer.setSelection(sel, "set"); await state.api.viewer.setCamera(sel); } catch (e) {}
  }

  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  function csv() {
    const u = inputUnitLabel(), axis = state.axis.toUpperCase();
    const lines = [[`Object`, `Model`, `RuntimeId`, `X (${u})`, `Y (${u})`, `Z (${u})`, `Distance ${axis} (${u})`, `Color`].join(",")];
    const dp = unit() === "ftin" ? 4 : decimals();
    state.results.forEach((r) => lines.push([
      `"${r.name.replace(/"/g, '""')}"`, r.modelId === null ? `"${file.name.replace(/"/g, '""')}"` : r.modelId, r.modelId === null ? "" : r.id,
      toUnit(r.p.x).toFixed(dp), toUnit(r.p.y).toFixed(dp), toUnit(r.p.z).toFixed(dp), toUnit(r.d).toFixed(dp), hex(r.color),
    ].join(",")));
    const d = state.datum;
    lines.unshift(`# Datum ${axis} = ${toUnit(d[state.axis]).toFixed(dp)} ${u}; datum XYZ = ${toUnit(d.x).toFixed(dp)}, ${toUnit(d.y).toFixed(dp)}, ${toUnit(d.z).toFixed(dp)}`);
    return lines.join("\n");
  }

  // ---------- events ----------
  function onEvent(event, args) {
    switch (event) {
      case "viewer.onPicked": onPicked(args && args.data); break;
      case "extension.closing": clearOutput(true, true); break;
      default: break;
    }
  }

  function wireUI() {
    $("targets").onchange = () => { syncTargets(); saveSettings(); };
    $("pointFile").onchange = (e) => loadPointFile(e.target.files && e.target.files[0]).catch((err) => msg("Couldn't read the file: " + (err.message || err), "err"));
    $("btnPtsZoom").onclick = zoomToPoints;
    $("btnPtsRemove").onclick = removeFile;
    ["pfFormat", "pfUnits", "pfDX", "pfDY", "pfDZ"].forEach((id) => ($(id).onchange = () => { saveSettings(); if (file.text) applyFile(false); }));

    $("btnPick").onclick = startPick;
    $("btnFromSel").onclick = datumFromSelection;
    $("btnRun").onclick = run;
    $("btnClear").onclick = async () => { await clearOutput(true); msg("Cleared colors and labels."); };
    ["dX", "dY", "dZ"].forEach((id) => ($(id).onchange = datumFromInputs));

    document.querySelectorAll("#axisSeg button").forEach((b) => {
      b.classList.toggle("on", b.dataset.axis === state.axis);
      b.onclick = () => {
        state.axis = b.dataset.axis;
        document.querySelectorAll("#axisSeg button").forEach((x) => x.classList.toggle("on", x === b));
        renderDatum();
        saveSettings();
        if (state.results.length) run(); // re-measure in the new direction
        else drawDatumMarker().catch(() => {});
      };
    });

    $("colorMode").onchange = () => {
      const tol = $("colorMode").value === "tolerance";
      $("rowTol").classList.toggle("hidden", !tol);
      $("rowRange").classList.toggle("hidden", tol);
      saveSettings();
    };
    $("colorMode").onchange();

    const onFormatChange = () => {
      renderDatum(); saveSettings(); describeFile();
      if (state.results.length) run(); // refresh 3D labels in the new format
    };
    $("units").onchange = onFormatChange;
    $("decimals").onchange = onFormatChange;

    document.querySelectorAll("th[data-sort]").forEach((th) => {
      th.onclick = () => {
        const k = th.dataset.sort;
        state.sort = { key: k, dir: state.sort.key === k ? -state.sort.dir : (k === "d" ? -1 : 1) };
        renderResults();
      };
    });

    $("btnCsv").onclick = () => {
      try {
        const blob = new Blob([csv()], { type: "text/csv" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `datum-distance-${state.axis}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      } catch (e) { msg("Download blocked here — use Copy instead.", "err"); }
    };
    $("btnCopy").onclick = async () => {
      try { await navigator.clipboard.writeText(csv()); msg("Copied results to the clipboard.", "ok"); }
      catch (e) {
        const ta = document.createElement("textarea"); ta.value = csv(); document.body.appendChild(ta); ta.select();
        try { document.execCommand("copy"); msg("Copied results to the clipboard.", "ok"); } catch (e2) { msg("Copy blocked by the browser.", "err"); }
        ta.remove();
      }
    };
  }

  // ---------- boot ----------
  async function init() {
    loadSettings();
    if ($("targets").value === "file") $("targets").value = "selected"; // no file is loaded on a fresh open
    wireUI();
    syncTargets();
    renderDatum();
    const WS = window.__demoHost || window.TrimbleConnectWorkspace;
    if (!WS) {
      $("conn").textContent = "API not loaded"; $("conn").className = "err";
      return msg("Couldn't load the Trimble Connect Workspace API script.", "err");
    }
    try {
      state.api = await WS.connect(window.parent, onEvent, 30000);
      $("conn").textContent = window.__demoHost ? "Demo viewer" : "Connected"; $("conn").className = "ok";
    } catch (e) {
      $("conn").textContent = "Not connected"; $("conn").className = "err";
      msg("Open this page as an extension inside the Trimble Connect 3D Viewer.", "err");
    }
  }

  // Lets the demo page hand the panel a sample file without a file picker.
  window.DatumDistance = { loadPointText: (name, text) => loadPointFile({ name, size: text.length, text: async () => text }) };

  window.addEventListener("beforeunload", () => { clearOutput(true, true); });
  init();
})();
