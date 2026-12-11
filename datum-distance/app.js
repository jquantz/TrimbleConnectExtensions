/* MT_Surveyor — Trimble Connect 3D Viewer extension
 * Loads a file of points, measures each point's distance from a datum along X, Y or Z,
 * and draws every point in the 3D view as a small marker with a distance label, colored by band.
 * Geometry is kept internally in METERS (Workspace API positions are meters);
 * markups are sent in MILLIMETERS, as the Markup API requires.
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const AXES = ["x", "y", "z"];

  // ---------- state ----------
  const state = {
    api: null,
    datum: null,          // {x,y,z} meters
    axis: "z",
    picking: false,
    results: [],          // [{id,name,p,d,color}]
    labelIds: [],         // text markups on the points
    pointIds: [],         // wireframe markups at the points (fallback style)
    icons: [],            // shaded sphere icons at the points
    ptSize: 0.0127,       // marker diameter, meters (1/2")
    leader: 0.3048,       // label leader length, meters (1')
    datumIds: [],         // datum marker markups
    extreme: null,        // "max" | "min" when the datum follows the file's high/low point
    normal: null,         // unit normal of the picked face, used when axis === "n"
    sort: { key: "d", dir: -1 },
    bands: [0.0015875, 0.003175, 0.00635], // tolerance band limits, meters (1/16", 1/8", 1/4")
    range: null,          // meters, or null for auto
  };
  const file = { name: "", text: "", raw: [], skipped: 0, format: "" };

  // ---------- settings persistence (best effort) ----------
  const KEY = "datumDistance.v3";
  const SELECTS = ["units", "colorMode", "pointStyle", "pfFormat", "pfUnits"];
  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || "{}");
      SELECTS.forEach((k) => { if (s[k] !== undefined) $(k).value = s[k]; });
      if (s.showAbs !== undefined) $("showAbs").checked = s.showAbs;
      if (s.axis) state.axis = s.axis === "n" ? "z" : s.axis; // Normal needs a face picked this session
      if (Array.isArray(s.bands) && s.bands.length === 3 && s.bands.every((v) => isFinite(v) && v > 0)) state.bands = s.bands;
      if (s.range === null || isFinite(s.range)) state.range = s.range ?? null;
      if (isFinite(s.ptDia) && s.ptDia > 0) state.ptSize = s.ptDia;
      if (isFinite(s.leaderLen) && s.leaderLen >= 0) state.leader = s.leaderLen;
      if (s.showLabels !== undefined) $("showLabels").checked = s.showLabels;
      return s;
    } catch (e) { return {}; }
  }
  function saveSettings() {
    try {
      const s = { axis: state.axis, bands: state.bands, range: state.range, ptDia: state.ptSize, leaderLen: state.leader, showAbs: $("showAbs").checked, showLabels: $("showLabels").checked, precision: $("precision").value };
      SELECTS.forEach((k) => (s[k] = $(k).value));
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch (e) { /* storage unavailable */ }
  }

  // ---------- units & precision ----------
  const M_PER = { m: 1, mm: 0.001, ft: 0.3048, in: 0.0254, ftin: 0.3048 };
  const PRECISION = {
    decimal: [["0", "0"], ["1", "0.0"], ["2", "0.00"], ["3", "0.000"], ["4", "0.0000"]],
    ftin: [["1", '1"'], ["2", '1/2"'], ["4", '1/4"'], ["8", '1/8"'], ["16", '1/16"'], ["32", '1/32"']],
  };
  const DEFAULT_PREC = { m: "3", mm: "0", ft: "3", in: "2", ftin: "16" };
  const unit = () => $("units").value;
  const isFtIn = () => unit() === "ftin";
  const prec = () => parseInt($("precision").value, 10) || 0;
  const toUnit = (m) => m / M_PER[unit()];
  const fromUnit = (v) => v * M_PER[unit()];
  // datum coordinates are typed in decimal ft when showing ft-in (they are large numbers)
  const coordUnitLabel = () => (isFtIn() ? "ft" : unit());

  // Lengths typed by the user (tolerances, range, marker size) use the same units as the distances.
  // For ft-in they accept 1/4", -3/8", 1 1/2", 0'-1/2", 1'-2 1/2" or a bare number of inches.
  function parseFtIn(str) {
    let s = String(str).trim().replace(/[−–—]/g, "-").replace(/[”″]/g, '"').replace(/[’′]/g, "'");
    if (!s) return NaN;
    let sign = 1;
    if (s[0] === "-") { sign = -1; s = s.slice(1).trim(); } else if (s[0] === "+") s = s.slice(1).trim();
    const m = s.match(/^(?:(\d+(?:\.\d+)?)\s*')?\s*-?\s*(\d+(?:\.\d+)?(?![\d/]))?\s*(?:(\d+)\s*\/\s*(\d+))?\s*"?$/);
    if (!m || (!m[1] && !m[2] && !m[3]) || (m[4] !== undefined && +m[4] === 0)) return NaN;
    return sign * ((m[1] ? +m[1] : 0) * 12 + (m[2] ? +m[2] : 0) + (m[3] ? +m[3] / +m[4] : 0)) * 0.0254;
  }
  function parseLen(str) {
    if (isFtIn()) return parseFtIn(str);
    const v = parseFloat(String(str).replace(/[−–—]/g, "-"));
    return isFinite(v) ? v * M_PER[unit()] : NaN;
  }
  // shows a typed length back without losing what was typed (finer than the label precision)
  function lenStr(m, signed) {
    if (isFtIn()) return ftinStr(m, 64, signed);
    const v = +toUnit(m).toFixed(6);
    return (signed && v > 0 ? "+" : "") + String(v).replace("-", "−");
  }
  const lenUnitLabel = () => (isFtIn() ? "" : unit());

  function fillPrecision(want) {
    const opts = isFtIn() ? PRECISION.ftin : PRECISION.decimal;
    $("precision").innerHTML = opts.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
    $("precision").value = opts.some(([v]) => v === want) ? want : DEFAULT_PREC[unit()];
  }

  // size of one step at the chosen precision, in meters
  const stepM = () => (isFtIn() ? 0.0254 / prec() : M_PER[unit()] * Math.pow(10, -prec()));

  function ftinStr(m, denom, signed) {
    const totalIn = Math.round((Math.abs(m) / 0.0254) * denom) / denom;
    const sign = totalIn === 0 ? (signed ? "±" : "") : m > 0 ? (signed ? "+" : "") : "−";
    const ft = Math.floor(totalIn / 12 + 1e-9);
    const inch = totalIn - ft * 12;
    const whole = Math.floor(inch + 1e-9);
    let n = Math.round((inch - whole) * denom), d = denom, frac = "";
    if (n) { while (n % 2 === 0) { n /= 2; d /= 2; } frac = `${whole ? " " : ""}${n}/${d}`; }
    const inS = `${whole || !frac ? whole : ""}${frac}"`;
    return ft ? `${sign}${ft}'-${inS}` : `${sign}${inS}`;
  }

  function fmt(m, signed) {
    if (Math.abs(m) < stepM() / 2) m = 0; // no "−0.000"
    if (isFtIn()) return ftinStr(m, prec(), signed);
    const sign = signed ? (m > 0 ? "+" : m < 0 ? "−" : "±") : (m < 0 ? "−" : "");
    return `${sign}${toUnit(Math.abs(m)).toFixed(prec())} ${unit()}`;
  }

  // ---------- messages ----------
  function msg(text, kind) { const el = $("msg"); el.textContent = text || ""; el.className = kind || ""; }
  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
  function chunks(arr, n) { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; }

  // ---------- colors ----------
  const lerp = (a, b, t) => a + (b - a) * t;
  function ramp(stops, t) {
    t = Math.max(0, Math.min(1, t));
    const n = stops.length - 1, i = Math.min(n - 1, Math.floor(t * n)), f = t * n - i, a = stops[i], b = stops[i + 1];
    return { r: Math.round(lerp(a[0], b[0], f)), g: Math.round(lerp(a[1], b[1], f)), b: Math.round(lerp(a[2], b[2], f)) };
  }
  const DIVERGING = [[33, 102, 172], [103, 169, 207], [209, 229, 240], [247, 247, 247], [253, 219, 199], [239, 138, 98], [178, 24, 43]];
  const RAINBOW = [[48, 18, 59], [70, 107, 227], [40, 187, 236], [50, 241, 152], [164, 252, 60], [237, 208, 58], [251, 128, 34], [210, 49, 5], [122, 4, 3]];
  const hex = (c) => "#" + [c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("");
  // Tolerance bands by distance from the datum, either direction: green, yellow, orange, then red beyond.
  const BAND_COLORS = [{ r: 30, g: 160, b: 70 }, { r: 240, g: 200, b: 0 }, { r: 245, g: 130, b: 20 }, { r: 200, g: 30, b: 40 }];
  const BAND_NAMES = ["Green", "Yellow", "Orange", "Red"];
  const bandOf = (d) => { const a = Math.abs(d) - 1e-12; const i = state.bands.findIndex((t) => a <= t); return i < 0 ? 3 : i; };

  function buildColorizer(values) {
    const mode = $("colorMode").value;
    if (mode === "tolerance") {
      const counts = [0, 0, 0, 0];
      values.forEach((d) => counts[bandOf(d)]++);
      const b = state.bands, u = lenUnitLabel() ? " " + lenUnitLabel() : "";
      return {
        color: (d) => BAND_COLORS[bandOf(d)],
        counts,
        legend: { css: `linear-gradient(90deg, ${BAND_COLORS.map((c, i) => `${hex(c)} ${i * 25}% ${(i + 1) * 25}%`).join(", ")})`,
                  ticks: [`≤ ${lenStr(b[0])}${u} (${counts[0]})`, `≤ ${lenStr(b[1])}${u} (${counts[1]})`, `≤ ${lenStr(b[2])}${u} (${counts[2]})`, `> ${lenStr(b[2])}${u} (${counts[3]})`] },
      };
    }
    if (mode === "sequential") {
      let lo = values.reduce((a, b) => Math.min(a, b), Infinity), hi = values.reduce((a, b) => Math.max(a, b), -Infinity);
      if (state.range) { lo = -state.range; hi = state.range; }
      if (hi - lo < 1e-9) hi = lo + 1e-9;
      return {
        color: (d) => ramp(RAINBOW, (d - lo) / (hi - lo)),
        legend: { css: `linear-gradient(90deg, ${RAINBOW.map((c) => `rgb(${c})`).join(",")})`, ticks: [fmt(lo, true), fmt((lo + hi) / 2, true), fmt(hi, true)] },
      };
    }
    let r = state.range || values.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
    if (r < 1e-9) r = 1e-9;
    return {
      color: (d) => ramp(DIVERGING, (d / r + 1) / 2),
      legend: { css: `linear-gradient(90deg, ${DIVERGING.map((c) => `rgb(${c})`).join(",")})`, ticks: [fmt(-r, true), "datum", fmt(r, true)] },
    };
  }

  // ---------- tolerance, range & marker size inputs (same units as distances, stored in meters) ----------
  function renderLimits() {
    state.bands.forEach((t, i) => ($("band" + i).value = lenStr(t)));
    $("range").value = state.range ? lenStr(state.range) : "";
    $("ptSize").value = lenStr(state.ptSize);
    $("leader").value = lenStr(state.leader);
    document.querySelectorAll(".tolUnit").forEach((e) => (e.textContent = lenUnitLabel()));
    $("bandBeyond").textContent = `more than ${lenStr(state.bands[2])} ${lenUnitLabel()}`.trim();
  }
  function readLimits() {
    // band limits are distances from the datum (no sign); kept in increasing order
    const vals = [0, 1, 2].map((i) => Math.abs(parseLen($("band" + i).value)));
    let bad = false;
    if (vals.every((v) => isFinite(v) && v > 0)) state.bands = vals.sort((a, b) => a - b);
    else bad = true;
    const rs = $("range").value.trim(), r = parseLen(rs);
    state.range = rs && isFinite(r) && r > 0 ? r : null;
    const ps = parseLen($("ptSize").value);
    if (isFinite(ps) && ps > 0) state.ptSize = ps;
    const ld = parseLen($("leader").value);
    if (isFinite(ld) && ld >= 0) state.leader = ld;
    renderLimits();
    if (bad) msg(isFtIn() ? `Couldn't read a tolerance. Use forms like 1/16", 1/8" or 0'-1 1/4".` : "Couldn't read a tolerance; each band needs a number above 0.", "err");
    return !bad;
  }

  // ---------- point file ----------
  const FILE_M = { m: 1, mm: 0.001, ft: 0.3048, usft: 1200 / 3937, in: 0.0254 };
  const NUM = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

  function parsePoints(text, format) {
    const pts = [];
    let skipped = 0, neHeader = false, used = format === "auto" ? null : format;
    for (const rawLine of text.replace(/^﻿/, "").split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || /^(#|\/\/|;|%)/.test(line)) continue;
      const t = line.split(/[\s,;]+/).filter(Boolean);
      if (!used) { // decide from the first data line, then apply it to the whole file
        if (t.length >= 4 && NUM.test(t[1]) && NUM.test(t[2]) && NUM.test(t[3]) && (!NUM.test(t[0]) || /^\d+$/.test(t[0]))) used = neHeader ? "pnez" : "ixyz";
        else if (t.length >= 3 && NUM.test(t[0]) && NUM.test(t[1]) && NUM.test(t[2])) used = neHeader ? "nez" : "xyz";
        else {
          // header row: northing listed before easting means N,E order (e.g. "Point,Northing,Easting,Elevation")
          const h = t.map((x) => x.toLowerCase());
          const iN = h.findIndex((x) => /^(n|north|northing|y)$/.test(x)), iE = h.findIndex((x) => /^(e|east|easting|x)$/.test(x));
          if (iN >= 0 && iE >= 0) neHeader = iN < iE;
          skipped++; continue;
        }
      }
      const hasId = used === "ixyz" || used === "pnez", o = hasId ? 1 : 0;
      const v = [t[o], t[o + 1], t[o + 2]];
      if (t.length < o + 3 || !v.every((s) => NUM.test(s))) { skipped++; continue; }
      const [a, b, c] = v.map(Number);
      const ne = used === "nez" || used === "pnez"; // northing = Y, easting = X
      pts.push({ id: hasId ? t[0] : String(pts.length + 1), desc: t.slice(o + 3).join(" "), x: ne ? b : a, y: ne ? a : b, z: c });
    }
    return { pts, skipped, used: used || format };
  }

  function filePoints() {
    const f = FILE_M[$("pfUnits").value] || 1;
    const s = ["pfDX", "pfDY", "pfDZ"].map((id) => parseFloat($(id).value) || 0);
    return file.raw.map((r) => ({ id: r.id, name: `Pt ${r.id}${r.desc ? " · " + r.desc : ""}`, p: { x: (r.x + s[0]) * f, y: (r.y + s[1]) * f, z: (r.z + s[2]) * f } }));
  }

  function extent(pts) {
    const mn = { x: Infinity, y: Infinity, z: Infinity }, mx = { x: -Infinity, y: -Infinity, z: -Infinity };
    pts.forEach(({ p }) => AXES.forEach((a) => { mn[a] = Math.min(mn[a], p[a]); mx[a] = Math.max(mx[a], p[a]); }));
    return { min: mn, max: mx };
  }

  function describeFile() {
    const info = $("pfInfo");
    if (!file.raw.length) return;
    const pts = filePoints(), e = extent(pts);
    const nice = (m) => `${toUnit(m).toFixed(isFtIn() ? 3 : Math.min(3, prec() + 1))} ${coordUnitLabel()}`;
    const rng = (a) => `${a.toUpperCase()} ${nice(e.min[a])} to ${nice(e.max[a])}`;
    const fmtName = { xyz: "X, Y, Z", ixyz: "ID, X, Y, Z", nez: "N, E, Z", pnez: "ID, N, E, Z" }[file.format] || file.format;
    info.className = "hint ok";
    info.innerHTML = `<b>${esc(file.name)}</b>: ${pts.length.toLocaleString()} points (${esc(fmtName)})` +
      (file.skipped ? `, ${file.skipped} line${file.skipped > 1 ? "s" : ""} skipped` : "") +
      `<br>${esc(rng("x"))}<br>${esc(rng("y"))}<br>${esc(rng("z"))}`;
  }

  async function applyFile(rezoom) {
    const r = parsePoints(file.text, $("pfFormat").value);
    Object.assign(file, { raw: r.pts, skipped: r.skipped, format: r.used });
    $("btnPtsZoom").disabled = $("btnPtsRemove").disabled = !file.raw.length;
    if (!file.raw.length) {
      await removeLabels();
      state.results = []; renderResults();
      $("pfInfo").className = "hint err";
      $("pfInfo").textContent = `No points found in ${file.name}. Each line needs at least three numbers (X, Y, Z), optionally after a point ID.`;
      return;
    }
    describeFile();
    if (rezoom) await zoomToPoints();
    resolveExtreme();
    if (state.datum) await run();
    else { await drawIdLabels(); state.results = []; renderResults(); }
  }

  async function loadPointFile(f) {
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) return msg("That file is over 20 MB; split it into smaller files.", "err");
    file.name = f.name;
    file.text = await f.text();
    await applyFile(true);
    if (file.raw.length && !state.datum) msg(`Loaded ${file.raw.length.toLocaleString()} points. Now set a datum.`, "ok");
  }

  async function removeFile() {
    await removeLabels();
    Object.assign(file, { name: "", text: "", raw: [], format: "" });
    $("pointFile").value = "";
    $("btnPtsZoom").disabled = $("btnPtsRemove").disabled = true;
    state.results = []; renderResults();
    $("pfInfo").className = "hint";
    $("pfInfo").textContent = "Point file removed.";
    msg("");
  }

  // ---------- camera ----------
  async function lookAt(c, size, dir) {
    const s = Math.max(size, 2), d = dir || { x: -0.6, y: -0.9, z: 0.7 };
    try {
      await state.api.viewer.setCamera(
        { position: { x: c.x + d.x * s, y: c.y + d.y * s, z: c.z + d.z * s }, lookAt: c, upDirection: { x: 0, y: 0, z: 1 } },
        { animationTime: 400 }
      );
    } catch (e) { /* convenience only */ }
  }
  async function zoomToPoints() {
    const pts = filePoints();
    if (!pts.length || !state.api) return;
    const e = extent(pts), dx = e.max.x - e.min.x, dy = e.max.y - e.min.y;
    const c = { x: (e.min.x + e.max.x) / 2, y: (e.min.y + e.max.y) / 2, z: (e.min.z + e.max.z) / 2 };
    // long, narrow sets (a wall line, a row of anchors) read best from the side
    const dir = dx > 3 * dy ? { x: 0, y: -0.75, z: 0.35 } : dy > 3 * dx ? { x: -0.75, y: 0, z: 0.35 } : undefined;
    await lookAt(c, Math.max(dx, dy, e.max.z - e.min.z), dir);
  }

  // ---------- markups ----------
  const mmPick = (p) => ({ positionX: p.x * 1000, positionY: p.y * 1000, positionZ: p.z * 1000 });
  const leaderM = () => Math.max(0, state.leader);

  async function removeLabels() {
    const ids = state.labelIds.concat(state.pointIds);
    if (ids.length && state.api) { try { await state.api.markup.removeMarkups(ids); } catch (e) {} }
    if (state.icons.length && state.api) { try { await state.api.viewer.removeIcon(state.icons); } catch (e) {} }
    state.labelIds = []; state.pointIds = []; state.icons = [];
  }

  // Shaded sphere image (lit from the upper left) in a given color, cached per color.
  // Icons always face the camera, so the image reads as a solid ball from every direction.
  const iconCache = new Map();
  function sphereIcon(c) {
    const key = hex(c);
    if (iconCache.has(key)) return iconCache.get(key);
    const S = 64, cv = document.createElement("canvas");
    cv.width = cv.height = S;
    const g = cv.getContext("2d");
    const mix = (t, k) => `rgb(${[c.r, c.g, c.b].map((v) => Math.round(v + (t - v) * k)).join(",")})`;
    const grad = g.createRadialGradient(S * 0.36, S * 0.32, S * 0.03, S * 0.5, S * 0.5, S * 0.5);
    grad.addColorStop(0, mix(255, 0.75));
    grad.addColorStop(0.3, mix(255, 0.2));
    grad.addColorStop(0.75, key);
    grad.addColorStop(1, mix(0, 0.55));
    g.fillStyle = grad;
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 1, 0, Math.PI * 2); g.fill();
    g.lineWidth = 1.5; g.strokeStyle = mix(0, 0.6); g.stroke();
    const url = cv.toDataURL("image/png");
    iconCache.set(key, url);
    return url;
  }
  let iconSeq = 910000;

  // A small wireframe sphere: three circles at right angles plus three axis lines,
  // so it reads as a dot from any viewing direction. Sized in model units.
  function sphereLines(c, r, color) {
    const N = 10, out = [], P = (x, y, z) => mmPick({ x: c.x + x, y: c.y + y, z: c.z + z });
    for (let k = 0; k < N; k++) {
      const a0 = (2 * Math.PI * k) / N, a1 = (2 * Math.PI * (k + 1)) / N;
      const c0 = Math.cos(a0) * r, s0 = Math.sin(a0) * r, c1 = Math.cos(a1) * r, s1 = Math.sin(a1) * r;
      out.push({ color, start: P(c0, s0, 0), end: P(c1, s1, 0) });
      out.push({ color, start: P(c0, 0, s0), end: P(c1, 0, s1) });
      out.push({ color, start: P(0, c0, s0), end: P(0, c1, s1) });
    }
    out.push({ color, start: P(-r, 0, 0), end: P(r, 0, 0) }, { color, start: P(0, -r, 0), end: P(0, r, 0) }, { color, start: P(0, 0, -r), end: P(0, 0, r) });
    return out;
  }

  // Each point gets a marker and (optionally) a text label, both in the point's color.
  async function drawLabels(items) {
    if (!state.api) return;
    await removeLabels();
    const r = state.ptSize / 2;
    if ($("pointStyle").value === "shaded") {
      const icons = items.map((it) => ({ id: ++iconSeq, iconPath: sphereIcon(it.color), position: { ...it.p }, size: state.ptSize }));
      for (const part of chunks(icons, 100)) {
        await state.api.viewer.addIcon(part);
        state.icons.push(...part);
      }
    } else {
      const points = items.map((it) => { const color = { ...it.color, a: 255 }; return { color, lines: sphereLines(it.p, r, color) }; });
      for (const part of chunks(points, 25)) {
        const res = await state.api.markup.addFreelineMarkups(part);
        (res || []).forEach((m) => m.id !== undefined && state.pointIds.push(m.id));
      }
    }
    if (!$("showLabels").checked) return;
    const L = Math.max(leaderM(), 0.001);
    const labels = items.map((it) => ({
      color: { ...it.color, a: 255 },
      start: mmPick({ x: it.p.x, y: it.p.y, z: it.p.z + r }), // leader starts at the top of the marker
      end: mmPick({ x: it.p.x, y: it.p.y, z: it.p.z + r + L }),
      text: it.text,
    }));
    for (const part of chunks(labels, 100)) {
      const res = await state.api.markup.addTextMarkup(part);
      (res || []).forEach((m) => m.id !== undefined && state.labelIds.push(m.id));
    }
  }

  // before measuring: grey labels with the point IDs, so you can see where the file landed
  const drawIdLabels = () => drawLabels(filePoints().map((fp) => ({ p: fp.p, text: `Pt ${fp.id}`, color: { r: 80, g: 86, b: 94 } })));

  async function drawDatumMarker() {
    if (!state.api || !state.datum) return;
    if (state.datumIds.length) { try { await state.api.markup.removeMarkups(state.datumIds); } catch (e) {} state.datumIds = []; }
    const p = state.datum;
    const res = await state.api.markup.addTextMarkup([{
      color: { r: 0, g: 99, b: 163, a: 255 },
      start: mmPick(p), end: mmPick({ x: p.x, y: p.y, z: p.z + Math.max(leaderM(), 0.3) * 1.5 }),
      text: state.axis === "n" ? "DATUM FACE" : `DATUM ${state.axis.toUpperCase()} = ${fmt(p[state.axis])}`,
    }]);
    state.datumIds = (res || []).map((m) => m.id).filter((id) => id !== undefined);
  }

  // ---------- measuring direction: X, Y, Z or normal to a picked face ----------
  const dirVec = () => (state.axis === "n" ? state.normal : { x: +(state.axis === "x"), y: +(state.axis === "y"), z: +(state.axis === "z") });
  const along = (p) => { const v = dirVec(); return p.x * v.x + p.y * v.y + p.z * v.z; };
  const axisName = () => (state.axis === "n" ? "normal to face" : state.axis.toUpperCase());
  const vecStr = (v) => `(${[v.x, v.y, v.z].map((c) => (Math.abs(c) < 5e-4 ? 0 : c).toFixed(3)).join(", ")})`;

  function renderAxisUI() {
    const n = state.axis === "n";
    document.querySelectorAll("#axisSeg button").forEach((x) => x.classList.toggle("on", x.dataset.axis === state.axis));
    $("dirNote").classList.toggle("hidden", !n);
    $("btnNormal").classList.toggle("active", n && state.picking !== "normal");
    $("btnFlip").disabled = !n;
  }

  // ---------- datum ----------
  function setDatum(p, source, silent) {
    state.datum = { x: p.x, y: p.y, z: p.z };
    state.extreme = null; // any other way of setting the datum stops following the file's high/low point
    markExtreme();
    renderDatum();
    $("datumSrc").textContent = source;
    if (silent) return;
    if (file.raw.length) run(); else drawDatumMarker().catch(() => {});
  }

  function renderDatum() {
    const p = state.datum, dp = isFtIn() ? 4 : Math.max(prec(), 3);
    AXES.forEach((a, i) => {
      const el = $("d" + a.toUpperCase());
      el.value = p ? +toUnit(p[a]).toFixed(dp) : "";
      const on = a === state.axis, b = document.querySelectorAll("#datumXYZ b")[i];
      b.style.color = on ? "var(--blue)" : ""; el.style.borderColor = on ? "var(--blue)" : "";
    });
  }

  function datumFromInputs(silent) {
    const v = AXES.map((a) => parseFloat($("d" + a.toUpperCase()).value));
    // only the measured direction matters; fill blanks with 0 so a single typed elevation is enough.
    // Normal to a face uses all three coordinates.
    if (state.axis === "n" ? v.some((x) => isNaN(x)) : isNaN(v[AXES.indexOf(state.axis)])) return false;
    const p = { x: fromUnit(v[0] || 0), y: fromUnit(v[1] || 0), z: fromUnit(v[2] || 0) };
    setDatum(p, `Typed coordinates (${coordUnitLabel()}).${state.axis === "n" ? " Plane parallel to the picked face." : ""}`, silent === true);
    return true;
  }

  // ---- datum at the file's highest or lowest point in the chosen direction ----
  // While active, it follows changes of direction, file, file units and shift.
  function markExtreme() {
    $("btnHigh").classList.toggle("active", state.extreme === "max");
    $("btnLow").classList.toggle("active", state.extreme === "min");
  }

  // sets the datum without measuring; returns false if not following an extreme
  function resolveExtreme() {
    if (!state.extreme || !file.raw.length) return false;
    const pts = filePoints(), which = state.extreme;
    const best = pts.reduce((b, fp) => ((which === "max" ? along(fp.p) > along(b.p) : along(fp.p) < along(b.p)) ? fp : b), pts[0]);
    const what = state.axis === "n"
      ? `${which === "max" ? "Farthest in front of" : "Farthest behind"} the face: Pt ${best.id}. Plane parallel to the picked face.`
      : `${which === "max" ? "Highest" : "Lowest"} ${state.axis.toUpperCase()} in the file: Pt ${best.id}.`;
    setDatum(best.p, what, true);
    state.extreme = which; markExtreme();
    return true;
  }

  function datumFromExtreme(which) {
    if (!file.raw.length) return msg("Load a point file first.", "err");
    state.extreme = which;
    resolveExtreme();
    run();
  }

  // ---- datum from the model: a point, a face or a vertex, using the viewer's own snapping ----
  const PICK_MODES = {
    face: { btn: "btnFace", label: "Select Face", snap: ["surface"], text: "Click a face of an object" },
    vertex: { btn: "btnVertex", label: "Select Vertex", snap: ["point"], text: "Click near a corner of an object" },
    normal: { btn: "btnNormal", label: "Normal", snap: ["surface"], text: "Click the face to measure from" },
  };

  async function startPick(mode) {
    if (state.picking) { const was = state.picking; await stopPick(); if (was === mode) return msg(""); }
    const m = PICK_MODES[mode];
    state.picking = mode;
    $(m.btn).textContent = "Cancel"; $(m.btn).classList.add("active");
    msg(`${m.text} to set the datum.`);
    const opts = { instruction: { title: "MT_Surveyor", text: `${m.text} to set the datum`, timeout: 6000 } };
    if (m.snap) opts.snapTypes = m.snap;
    try { await state.api.viewer.activateTool("picking", opts); } catch (e) {}
  }
  async function stopPick() {
    state.picking = false;
    Object.values(PICK_MODES).forEach((m) => { $(m.btn).textContent = m.label; $(m.btn).classList.remove("active"); });
    renderAxisUI();
    try { await state.api.viewer.activateTool("reset"); } catch (e) {}
  }

  const validBox = (b) => b && b.min && b.max && AXES.every((a) => isFinite(b.min[a]) && isFinite(b.max[a]));

  async function objectName(modelId, id) {
    try {
      const [pr] = await state.api.viewer.getObjectProperties(modelId, [id]);
      return (pr && ((pr.product && pr.product.name) || pr.name || pr.class)) || "";
    } catch (e) { return ""; }
  }

  async function onPicked(d) {
    const mode = state.picking;
    if (!mode || !d || !d.position) return;
    await stopPick();
    let p = { x: d.position.x, y: d.position.y, z: d.position.z }, unitNote = "", name = "";
    const hasObj = d.modelId && d.objectRuntimeId !== undefined && d.objectRuntimeId !== null;
    if (hasObj) {
      // The pick event doesn't document its units; cross-check with the object's bounding box (meters).
      try {
        const [bb] = await state.api.viewer.getObjectBoundingBoxes(d.modelId, [d.objectRuntimeId]);
        if (bb && validBox(bb.boundingBox)) {
          const b = bb.boundingBox, size = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z), tol = size * 0.05 + 0.05;
          const inside = (q) => AXES.every((a) => q[a] >= b.min[a] - tol && q[a] <= b.max[a] + tol);
          const mm = { x: p.x / 1000, y: p.y / 1000, z: p.z / 1000 };
          if (!inside(p) && inside(mm)) { p = mm; unitNote = " (converted from mm)"; }
        }
      } catch (e) {}
      name = await objectName(d.modelId, d.objectRuntimeId);
    }
    const on = name ? ` of ${name}` : "";
    if (mode === "vertex") return setDatum(p, `Vertex${on}${unitNote}.${state.axis === "n" ? " Plane parallel to the picked face." : ""}`);
    // Normal: the face's normal becomes the measuring direction (also when re-picking a face while in Normal)
    if (mode === "normal" || (mode === "face" && state.axis === "n")) {
      const n = d.normal, len = n ? Math.hypot(n.x || 0, n.y || 0, n.z || 0) : 0;
      if (!(len > 1e-9)) return msg("The viewer didn't report a direction for that face. Try clicking it again.", "err");
      state.normal = { x: (n.x || 0) / len, y: (n.y || 0) / len, z: (n.z || 0) / len };
      state.axis = "n"; state.flipped = false;
      renderAxisUI(); saveSettings();
      return setDatum(p, `Face${on}${unitNote}. Measuring normal to it; + is in front of the face. Normal ${vecStr(state.normal)}.`);
    }
    if (mode === "face") {
      // A face square to the measuring direction gives the same datum wherever it is clicked.
      const n = d.normal, ax = state.axis, A = ax.toUpperCase();
      const len = n ? Math.hypot(n.x || 0, n.y || 0, n.z || 0) : 0;
      let note = "";
      if (len > 0) {
        const c = Math.abs(n[ax] || 0) / len;
        if (c < 0.999) {
          const deg = (Math.acos(Math.min(1, c)) * 180) / Math.PI;
          note = c < 0.01 ? ` This face runs parallel to ${A}, so the datum is the clicked spot.`
                          : ` This face is ${deg.toFixed(1)}° off square to ${A}, so the datum is the clicked spot on it.`;
        }
      }
      return setDatum(p, `Face${on}${unitNote}.${note}`);
    }
  }

  // ---------- measure ----------
  let running = false, rerun = false;
  async function run() {
    if (!state.api) return msg("Not connected to Trimble Connect.", "err");
    if (!file.raw.length) return msg("Choose a point file first.", "err");
    if (!state.datum && !datumFromInputs(true)) return msg("Set a datum first.", "err");
    if (running) { rerun = true; return; } // settings changed mid-run: run once more at the end
    running = true; $("btnRun").disabled = true;
    try {
      readLimits(); saveSettings();
      if (state.axis === "n" && !state.normal) state.axis = "z";
      const dv = along(state.datum);
      const rows = filePoints().map((fp) => ({ id: fp.id, name: fp.name, p: fp.p, d: along(fp.p) - dv }));
      const cz = buildColorizer(rows.map((r) => r.d));
      rows.forEach((r) => (r.color = cz.color(r.d)));
      msg("Labeling points…");
      const unsigned = $("showAbs").checked;
      await drawLabels(rows.map((r) => ({ p: r.p, color: r.color, text: unsigned ? fmt(Math.abs(r.d)) : fmt(r.d, true) })));
      await drawDatumMarker().catch(() => {});
      state.results = rows;
      renderResults(cz.legend);
      let note = "";
      if (cz.counts) note = " " + cz.counts.map((n, i) => `${BAND_NAMES[i]} ${n}`).join(" · ") + ".";
      msg(`Measured ${rows.length.toLocaleString()} point${rows.length > 1 ? "s" : ""} ${state.axis === "n" ? "normal to the face" : "along " + state.axis.toUpperCase()}.${note}`, "ok");
    } catch (e) {
      console.error(e);
      msg("Something went wrong: " + (e && e.message ? e.message : e), "err");
    }
    running = false; $("btnRun").disabled = false;
    if (rerun) { rerun = false; run(); }
  }

  async function clearColors() {
    state.results = []; renderResults();
    if (state.datumIds.length && state.api) { try { await state.api.markup.removeMarkups(state.datumIds); } catch (e) {} }
    state.datumIds = [];
    if (file.raw.length) await drawIdLabels(); else await removeLabels();
    msg("Cleared. Points show their IDs until you measure again.");
  }

  async function removeAll() {
    await removeLabels();
    if (state.datumIds.length && state.api) { try { await state.api.markup.removeMarkups(state.datumIds); } catch (e) {} }
    state.datumIds = [];
  }

  // ---------- results ----------
  let lastLegend = null;
  function renderResults(legend) {
    if (legend) lastLegend = legend;
    const rows = state.results;
    $("results").classList.toggle("hidden", !rows.length);
    if (!rows.length) return;
    if (lastLegend) {
      $("legendBar").style.background = lastLegend.css;
      $("legendTicks").innerHTML = lastLegend.ticks.map((t) => `<span>${esc(t)}</span>`).join("");
    }
    const ds = rows.map((r) => r.d);
    $("stats").innerHTML = [
      ["Count", rows.length.toLocaleString()],
      ["Min", fmt(ds.reduce((a, b) => Math.min(a, b), Infinity), true)],
      ["Max", fmt(ds.reduce((a, b) => Math.max(a, b), -Infinity), true)],
      ["Mean", fmt(ds.reduce((a, b) => a + b, 0) / ds.length, true)],
    ].map(([k, v]) => `<div><span>${k}</span>${esc(v)}</div>`).join("");
    const { key, dir } = state.sort;
    const sorted = [...rows].sort((a, b) => (key === "name" ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.d - b.d) * dir);
    const shown = sorted.slice(0, 2000);
    $("tbody").innerHTML = shown.map((r, i) =>
      `<tr data-i="${i}"><td><span class="sw" style="background:${hex(r.color)}"></span>${esc(r.name)}</td><td class="num">${esc(fmt(r.d, true))}</td></tr>`
    ).join("") + (sorted.length > shown.length ? `<tr><td colspan="2" class="hint">…and ${sorted.length - shown.length} more (see CSV)</td></tr>` : "");
    $("tbody").onclick = (ev) => { const tr = ev.target.closest("tr[data-i]"); if (tr) lookAt(shown[+tr.dataset.i].p, 6); };
  }

  function csv() {
    const cu = coordUnitLabel(), axis = state.axis === "n" ? "Normal" : state.axis.toUpperCase(), dp = isFtIn() ? 4 : Math.max(prec(), 3);
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const d = state.datum;
    const lines = [
      state.axis === "n"
        ? `# ${file.name}; datum face through ${toUnit(d.x).toFixed(dp)}, ${toUnit(d.y).toFixed(dp)}, ${toUnit(d.z).toFixed(dp)} ${cu}; normal ${vecStr(state.normal)}`
        : `# ${file.name}; datum ${axis} = ${toUnit(d[state.axis]).toFixed(dp)} ${cu}`,
      ["Point", `X (${cu})`, `Y (${cu})`, `Z (${cu})`, `Distance ${axis} (${cu})`, `Distance ${axis} (formatted)`, "Color"].join(","),
    ];
    state.results.forEach((r) => lines.push([q(r.name), toUnit(r.p.x).toFixed(dp), toUnit(r.p.y).toFixed(dp), toUnit(r.p.z).toFixed(dp),
      toUnit(r.d).toFixed(dp), q(fmt(r.d, true)), hex(r.color)].join(",")));
    return lines.join("\n");
  }

  // ---------- events ----------
  function onEvent(event, args) {
    if (event === "viewer.onPicked") onPicked(args && args.data);
    else if (event === "extension.closing") removeAll();
  }

  const rerunIfShown = () => { if (state.results.length) run(); };

  function wireUI() {
    $("pointFile").onchange = (e) => loadPointFile(e.target.files && e.target.files[0]).catch((err) => msg("Couldn't read the file: " + (err.message || err), "err"));
    $("btnPtsZoom").onclick = zoomToPoints;
    $("btnPtsRemove").onclick = removeFile;
    ["pfFormat", "pfUnits", "pfDX", "pfDY", "pfDZ"].forEach((id) => ($(id).onchange = () => { saveSettings(); if (file.text) applyFile(false); }));

    $("btnFace").onclick = () => startPick("face");
    $("btnVertex").onclick = () => startPick("vertex");
    $("btnNormal").onclick = () => startPick("normal");
    $("btnFlip").onclick = () => {
      if (state.axis !== "n" || !state.normal) return;
      state.normal = { x: -state.normal.x, y: -state.normal.y, z: -state.normal.z };
      state.flipped = !state.flipped;
      const FRONT = "+ is in front of the face", BACK = "+ is behind the face (flipped)";
      $("datumSrc").textContent = $("datumSrc").textContent
        .replace(/Normal \([^)]*\)\./, `Normal ${vecStr(state.normal)}.`)
        .replace(state.flipped ? FRONT : BACK, state.flipped ? BACK : FRONT);
      resolveExtreme();
      if (state.datum && file.raw.length) run();
      msg("Flipped: + and − have swapped sides of the face.", "ok");
    };
    $("btnHigh").onclick = () => datumFromExtreme("max");
    $("btnLow").onclick = () => datumFromExtreme("min");
    ["dX", "dY", "dZ"].forEach((id) => ($(id).onchange = () => datumFromInputs()));

    document.querySelectorAll("#axisSeg button").forEach((b) => {
      b.onclick = () => {
        state.axis = b.dataset.axis;
        renderAxisUI();
        resolveExtreme(); // a high/low datum moves to the extreme in the new direction
        renderDatum(); saveSettings();
        if (state.datum && file.raw.length) run(); else drawDatumMarker().catch(() => {});
      };
    });

    $("units").onchange = () => {
      fillPrecision(DEFAULT_PREC[unit()]);
      renderDatum(); renderLimits(); describeFile(); saveSettings(); rerunIfShown();
    };
    $("precision").onchange = () => { renderDatum(); renderLimits(); describeFile(); saveSettings(); rerunIfShown(); };
    $("showAbs").onchange = () => { saveSettings(); rerunIfShown(); };
    const redraw = () => { saveSettings(); if (state.results.length) run(); else if (file.raw.length) drawIdLabels(); };
    $("leader").onchange = () => { readLimits(); redraw(); };
    $("pointStyle").onchange = redraw;
    $("showLabels").onchange = redraw;
    $("ptSize").onchange = () => { readLimits(); redraw(); };

    $("colorMode").onchange = () => {
      const tol = $("colorMode").value === "tolerance";
      $("rowTol").classList.toggle("hidden", !tol);
      $("rowRange").classList.toggle("hidden", tol);
      saveSettings(); rerunIfShown();
    };
    $("colorMode").onchange();
    ["band0", "band1", "band2", "range"].forEach((id) => ($(id).onchange = () => { if (!readLimits()) return; saveSettings(); rerunIfShown(); }));

    $("btnRun").onclick = run;
    $("btnClear").onclick = clearColors;

    document.querySelectorAll("th[data-sort]").forEach((th) => {
      th.onclick = () => {
        const k = th.dataset.sort;
        state.sort = { key: k, dir: state.sort.key === k ? -state.sort.dir : (k === "d" ? -1 : 1) };
        renderResults();
      };
    });

    $("btnCsv").onclick = () => {
      try {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([csv()], { type: "text/csv" }));
        a.download = `MT_Surveyor-${(file.name || "points").replace(/\.[^.]+$/, "")}-${state.axis}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      } catch (e) { msg("Download blocked here; use Copy instead.", "err"); }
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
    const saved = loadSettings();
    fillPrecision(saved.precision || DEFAULT_PREC[unit()]);
    wireUI();
    renderAxisUI();
    renderDatum();
    renderLimits();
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

  window.addEventListener("beforeunload", removeAll);
  init();
})();
