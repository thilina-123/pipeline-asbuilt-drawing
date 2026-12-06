/* Pipeline As-Built Drawing System - core library
   Shapefile parsing, projection (proj4), line geometry, drawing entities, Athimale-style symbol blocks,
   DXF R12 writer and jsPDF vector renderer.  No server needed. */
"use strict";
const PD = (window.PD = window.PD || {});

/* ------------------------------------------------------------ shapefile */
PD.readShp = function (buf) {
  const dv = new DataView(buf);
  const parts = [];
  let off = 100;
  while (off + 8 <= buf.byteLength) {
    const len = dv.getInt32(off + 4, false) * 2;
    const c = off + 8;
    off = c + len;
    if (len < 4) continue;
    const t = dv.getInt32(c, true);
    if ([3, 13, 23, 5, 15, 25].includes(t)) {
      const np = dv.getInt32(c + 36, true), npt = dv.getInt32(c + 40, true);
      const idx = [];
      for (let i = 0; i < np; i++) idx.push(dv.getInt32(c + 44 + 4 * i, true));
      idx.push(npt);
      const p0 = c + 44 + 4 * np;
      const xy = [];
      for (let i = 0; i < npt; i++) xy.push([dv.getFloat64(p0 + 16 * i, true), dv.getFloat64(p0 + 16 * i + 8, true)]);
      for (let k = 0; k < np; k++) { const s = xy.slice(idx[k], idx[k + 1]); if (s.length >= 2) parts.push(s); }
    }
  }
  return parts;
};

/* load File list (zip and/or .shp/.prj) -> [{name, parts(lonlat or native), prj}] */
PD.loadShapefiles = async function (files) {
  const shp = {}, prj = {};
  async function addEntry(name, getBuf, getText) {
    const low = name.toLowerCase(), base = name.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
    if (low.endsWith(".shp")) shp[base] = await getBuf();
    else if (low.endsWith(".prj")) prj[base] = await getText();
  }
  const kmlLayers = [];
  for (const f of files) {
    const low = f.name.toLowerCase();
    if (low.endsWith(".kml")) { kmlLayers.push(...PD.readKml(await f.text(), f.name)); continue; }
    if (low.endsWith(".kmz")) {
      const z = await JSZip.loadAsync(f);
      for (const n of Object.keys(z.files)) if (n.toLowerCase().endsWith(".kml")) kmlLayers.push(...PD.readKml(await z.files[n].async("string"), f.name));
      continue;
    }
    if (low.endsWith(".zip")) {
      const z = await JSZip.loadAsync(f);
      for (const n of Object.keys(z.files)) {
        if (z.files[n].dir || n.startsWith("__MACOSX")) continue;
        await addEntry(n, () => z.files[n].async("arraybuffer"), () => z.files[n].async("string"));
      }
    } else await addEntry(f.name, () => f.arrayBuffer(), () => f.text());
  }
  const out = kmlLayers.slice();
  for (const base of Object.keys(shp)) {
    const parts = PD.readShp(shp[base]);
    if (parts.length) out.push({ name: base, parts, prj: prj[base] || "" });
  }
  return out;
};

/* KML / KMZ (Google Earth): every Placemark with a LineString, polygon ring or gx:Track becomes one line layer (WGS84) */
PD.readKml = function (txt, fileName = "kml") {
  const doc = new DOMParser().parseFromString(txt, "text/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error(fileName + " is not a valid KML file");
  const coords = el => el.textContent.trim().split(/\s+/).map(t => t.split(",").map(Number)).filter(c => c.length >= 2 && isFinite(c[0]) && isFinite(c[1])).map(c => [c[0], c[1]]);
  const tag = (el, n) => [...el.getElementsByTagName(n), ...el.getElementsByTagNameNS("*", n)].filter((v, i, a) => a.indexOf(v) === i);
  const out = [], used = {};
  tag(doc, "Placemark").forEach((pm, i) => {
    const parts = [];
    tag(pm, "LineString").forEach(ls => tag(ls, "coordinates").forEach(c => { const p = coords(c); if (p.length > 1) parts.push(p); }));
    tag(pm, "LinearRing").forEach(lr => tag(lr, "coordinates").forEach(c => { const p = coords(c); if (p.length > 1) parts.push(p); }));
    tag(pm, "Track").forEach(tr => { const p = tag(tr, "coord").map(c => c.textContent.trim().split(/\s+/).map(Number)).filter(c => c.length >= 2 && isFinite(c[0])).map(c => [c[0], c[1]]); if (p.length > 1) parts.push(p); });
    if (!parts.length) return;
    const nmEl = [...pm.children].find(c => c.localName === "name");
    let name = (nmEl && nmEl.textContent.trim()) || fileName.replace(/\.[^.]+$/, "") + "_" + (i + 1);
    name = name.replace(/[^\w\- .]/g, "_").slice(0, 40); if (used[name]) name += "_" + (++used[name]); else used[name] = 1;
    out.push({ name, parts, prj: 'GEOGCS["WGS84"]', kml: true });
  });
  return out;
};

/* ------------------------------------------------------------ projection */
PD.isGeographic = function (prj, parts) {
  if (prj && prj.includes("GEOGCS") && !prj.includes("PROJCS")) return true;
  if (prj && prj.includes("PROJCS")) return false;
  return parts.every(p => p.every(q => Math.abs(q[0]) <= 180 && Math.abs(q[1]) <= 90));
};
PD.setupProjection = function (layers) {
  /* returns {toLL([x,y])->[lat,lng], toM([lng,lat])->[x,y], zone} and adds .ll and .m to each layer */
  let lonSum = 0, n = 0;
  const projs = layers.map(L => {
    const geo = PD.isGeographic(L.prj, L.parts);
    let toWgs = null;
    if (!geo) {
      try { toWgs = proj4(L.prj, "EPSG:4326"); } catch (e) { toWgs = null; }
    }
    return { geo, toWgs };
  });
  layers.forEach((L, i) => {
    const P = projs[i];
    L.lonlat = L.parts.map(p => p.map(q => (P.geo ? q : P.toWgs ? P.toWgs.forward(q) : q)));
    if (!P.geo && !P.toWgs) L.noCRS = true;
    L.lonlat.forEach(p => p.forEach(q => { lonSum += q[0]; n++; }));
  });
  const lon0 = lonSum / Math.max(n, 1);
  const zone = Math.floor((lon0 + 180) / 6) + 1;
  const lat0 = layers[0].lonlat[0][0][1];
  const utm = `+proj=utm +zone=${zone} ${lat0 < 0 ? "+south " : ""}+datum=WGS84 +units=m +no_defs`;
  const T = proj4("EPSG:4326", utm);
  layers.forEach(L => {
    L.m = L.lonlat.map(p => p.map(q => T.forward(q)));
    L.joined = PD.chainParts(L.m);
  });
  return {
    zone, utm,
    toLL: xy => { const q = T.inverse(xy); return [q[1], q[0]]; },
    toM: ll => T.forward([ll[1], ll[0]]),
  };
};

/* ------------------------------------------------------------ geometry */
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
PD.dist = dist;
PD.chainParts = function (parts) {
  parts = parts.filter(p => p.length >= 2).map(p => p.slice());
  if (!parts.length) return [];
  const xs = parts.flat().map(p => p[0]), ys = parts.flat().map(p => p[1]);
  const ax = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? 0 : 1;
  let best = null;
  parts.forEach((q, i) => {
    [[q[0][ax], i, false], [q[q.length - 1][ax], i, true]].forEach(c => { if (!best || c[0] < best[0]) best = c; });
  });
  let cur = parts.splice(best[1], 1)[0];
  if (best[2]) cur.reverse();
  const out = cur.slice();
  while (parts.length) {
    const end = out[out.length - 1];
    let bb = null;
    parts.forEach((q, i) => {
      [[dist(end, q[0]), i, false], [dist(end, q[q.length - 1]), i, true]].forEach(c => { if (!bb || c[0] < bb[0]) bb = c; });
    });
    const q = parts.splice(bb[1], 1)[0];
    if (bb[2]) q.reverse();
    out.push(...(bb[0] < 0.05 ? q.slice(1) : q));
  }
  return out;
};
class Line {
  constructor(p) {
    this.p = p; this.cum = [0];
    for (let i = 1; i < p.length; i++) this.cum.push(this.cum[i - 1] + dist(p[i - 1], p[i]));
    this.L = this.cum[this.cum.length - 1];
  }
  at(d) {
    let i;
    if (d <= 0) i = 0;
    else if (d >= this.L) i = this.p.length - 2;
    else { let lo = 0, hi = this.cum.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.cum[m] <= d) lo = m; else hi = m; } i = lo; }
    const a = this.p[i], b = this.p[i + 1], s = dist(a, b) || 1e-9;
    const u = [(b[0] - a[0]) / s, (b[1] - a[1]) / s];
    return { p: [a[0] + u[0] * (d - this.cum[i]), a[1] + u[1] * (d - this.cum[i])], u };
  }
  near(pt) {
    let best = { d: 1e18, s: 0, q: null };
    for (let i = 0; i < this.p.length - 1; i++) {
      const a = this.p[i], b = this.p[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1e-9;
      const t = Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / L2));
      const q = [a[0] + dx * t, a[1] + dy * t], d = dist(pt, q);
      if (d < best.d) best = { d, s: this.cum[i] + t * Math.sqrt(L2), q };
    }
    return best;
  }
  reversed() { return new Line(this.p.slice().reverse()); }
}
PD.Line = Line;
PD.rightN = u => [u[1], -u[0]];
PD.leftN = u => [-u[1], u[0]];

PD.fc = function (s) {
  if (typeof s === "number") return s;
  s = String(s || "").trim().replace(/\s/g, "");
  if (!s) return NaN;
  if (s.includes("+")) { const [k, m] = s.split("+"); return parseInt(k, 10) * 1000 + parseFloat(m); }
  return parseFloat(s);
};
PD.chs = function (c, dec = 2) {
  if (!isFinite(c)) return "";
  const neg = c < 0; c = Math.abs(c);
  const k = Math.floor(c / 1000 + 1e-9), m = c - k * 1000;
  return (neg ? "-" : "") + k + "+" + m.toFixed(dec).padStart(4 + dec, "0");
};

/* ------------------------------------------------------------ entities */
const E = {
  line: (l, a, b) => ({ t: "LINE", l, a, b }),
  pline: (l, pts, closed = false, w = 0) => ({ t: "PLINE", l, pts, closed, w }),
  circ: (l, c, r) => ({ t: "CIRCLE", l, c, r }),
  arc: (l, c, r, a0, a1) => ({ t: "ARC", l, c, r, a0, a1 }),
  solid: (l, pts) => ({ t: "SOLID", l, pts }),
  text: (l, p, h, s, rot = 0, style = "ARIAL", align = "L") => ({ t: "TEXT", l, p, h, s, rot, style, align }),
  ins: (l, name, p, sc = 1, rot = 0, attrs = {}) => ({ t: "INSERT", l, name, p, sc, rot, attrs }),
  attdef: (l, tag, p, h, def) => ({ t: "ATTDEF", l, tag, p, h, def }),
};
E.rect = (l, x0, y0, x1, y1) => E.pline(l, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true);
E.mtext = (l, p, h, s, rot = 0, gap = 1.45, align = "L") => {
  const a = rot * Math.PI / 180;
  return String(s).split("\\P").map((ln, k) => E.text(l, [p[0] + Math.sin(a) * h * gap * k, p[1] - Math.cos(a) * h * gap * k], h, ln, rot, "ARIAL", align));
};
E.halfdisc = (l, c, r, n = 10) => {
  const out = [];
  for (let i = 0; i < n; i++) {
    const t0 = Math.PI * (1 + i / n), t1 = Math.PI * (1 + (i + 1) / n);
    const p1 = [c[0] + r * Math.cos(t0), c[1] + r * Math.sin(t0)], p2 = [c[0] + r * Math.cos(t1), c[1] + r * Math.sin(t1)];
    out.push(E.solid(l, [c, p1, p2, p2]));
  }
  return out;
};
PD.E = E;

/* Athimale Zone legend symbols (paper mm) */
const L0 = "0";
const B = {
  WASHOUT_VALVE: [E.line(L0, [0, 0], [0, 2.6]), E.line(L0, [-.6, 0], [.6, 0]), E.circ(L0, [0, 4.4], 1.8), E.line(L0, [-1.8, 4.4], [1.8, 4.4]), ...E.halfdisc(L0, [0, 4.4], 1.8)],
  AIR_VALVE: [E.line(L0, [0, 0], [0, 2.6]), E.line(L0, [-.6, 0], [.6, 0]), E.circ(L0, [0, 4.4], 1.8)],
  SECTION_VALVE: [E.solid(L0, [[-1.6, 1], [-1.6, -1], [0, 0], [0, 0]]), E.solid(L0, [[1.6, 1], [1.6, -1], [0, 0], [0, 0]])],
  REDUCER: [E.solid(L0, [[-1, .6], [-1, -.6], [1, 1.3], [1, -1.3]])],
  PE_FLANGE_ADAPTOR: [E.pline(L0, [[-1.4, -1.2], [1.4, -1.2], [1.4, 1.2], [-.4, 1.2], [-.4, .6], [-1.4, .6]], true)],
  FLOW_METER: [E.line(L0, [-2.6, -1.6], [-2.6, 1.6]), E.line(L0, [-2.2, -1.6], [-2.2, 1.6]), E.line(L0, [2.4, -1.6], [2.4, 1.6]), E.circ(L0, [0, 0], 1.5),
    E.line(L0, [-1, -1], [1, 1]), E.solid(L0, [[1, 1], [.35, .75], [.75, .35], [.75, .35]])],
  JOINT_TICK: [E.line(L0, [-.3, -1.1], [-.3, 1.1]), E.line(L0, [.3, -1.1], [.3, 1.1])],
  TEE: [E.line(L0, [0, 0], [0, 3.2]), E.line(L0, [-1.4, 3.2], [1.4, 3.2]), E.line(L0, [-1.4, 3.7], [1.4, 3.7]), E.line(L0, [-1.2, -1.1], [-1.2, 1.1]), E.line(L0, [1.2, -1.1], [1.2, 1.1])],
  END_CAP: [E.line(L0, [0, -1], [0, 1]), E.line(L0, [.35, -1], [.35, 1]), E.line(L0, [0, -1], [.35, -1]), E.line(L0, [0, 1], [.35, 1])],
  WASHOUT_FILL_CHAMBER: [E.rect(L0, -1, -1, 1, 1)],
  JOINT_BALL: [E.circ(L0, [0, 0], .7), ...E.halfdisc(L0, [0, 0], .7)],
  /* Athimale plan symbols: "E" type culvert = bracket on each road edge, ends turned away from the road */
  E_CULVERT: [E.pline(L0, [[-3.2, 2.2], [-2.4, 1.2], [2.4, 1.2], [3.2, 2.2]]), E.pline(L0, [[-3.2, -2.2], [-2.4, -1.2], [2.4, -1.2], [3.2, -2.2]])],
  /* road crossing = sleeve box across the road with the pipe through it */
  ROAD_CROSSING: [E.rect(L0, -3, -1, 3, 1), E.line(L0, [-4, 0], [4, 0]), E.line(L0, [-3, -1], [-2, 1]), E.line(L0, [2, -1], [3, 1])],
  STUB_FLANGE: [E.rect(L0, -.25, -1.1, .25, 1.1), E.rect(L0, .25, -.7, .55, .7)],
  AIR_VALVE_TEE: [E.line(L0, [0, 0], [0, 2.2]), E.line(L0, [-1, 2.2], [1, 2.2]), E.circ(L0, [0, 3.4], 1.1)],
  WASHOUT_TEE: [E.line(L0, [0, 0], [0, -2.2]), E.line(L0, [-1, -2.2], [1, -2.2]), E.circ(L0, [0, -3.4], 1.1), ...E.halfdisc(L0, [0, -3.4], 1.1)],
  JD_TAG: [E.rect(L0, 0, 0, 11, 5.5), E.attdef(L0, "JD", [1.2, 1.3], 3.0, "JD 1")],
  NORTH_ARROW: [E.circ(L0, [0, 0], 4), E.text(L0, [-1.3, -1.6], 3.2, "N"), E.line(L0, [0, -16], [0, -4]), E.line(L0, [0, 4], [0, 16]),
    E.rect(L0, -1.2, 4, 1.2, 7), E.pline(L0, [[-1.2, -4], [1.2, -4], [1.6, -8], [-1.6, -8]], true),
    E.line(L0, [0, 16], [-2.2, 12]), E.arc(L0, [-1, 12.2], 1.2, 180, 330), E.line(L0, [-5.5, -3.5], [-8.5, -6.5]), E.line(L0, [5.5, 3.5], [8.5, 6.5])],
};
PD.B = B;
PD.FITTING_TYPES = {
  GATE_VALVE: { sym: "SECTION_VALVE", name: "Gate valve", rot: true },
  SECTION_VALVE: { sym: "SECTION_VALVE", name: "Section valve", rot: true },
  WASHOUT_VALVE: { sym: "WASHOUT_VALVE", name: "Washout valve", rot: false },
  AIR_VALVE: { sym: "AIR_VALVE", name: "Air valve", rot: false },
  REDUCER: { sym: "REDUCER", name: "Reducer", rot: true },
  FLANGE_ADAPTOR: { sym: "PE_FLANGE_ADAPTOR", name: "PE flange adaptor", rot: true },
  FLOW_METER: { sym: "FLOW_METER", name: "Flow meter", rot: true },
  BEND: { sym: "JOINT_TICK", name: "Bend", rot: true },
  COUPLING: { sym: "JOINT_TICK", name: "Coupling", rot: true },
  TEE: { sym: "TEE", name: "Tee", rot: true },
  STUB: { sym: "JOINT_TICK", name: "Stub / joint", rot: true },
  END_CAP: { sym: "END_CAP", name: "End cap", rot: true },
  WASHOUT_FILL_CHAMBER: { sym: "WASHOUT_FILL_CHAMBER", name: "Washout fill chamber", rot: true },
  REDUCING_TEE: { sym: "TEE", name: "Reducing tee", rot: true },
  STUB_FLANGE: { sym: "STUB_FLANGE", name: "Stub flange", rot: true },
  AIR_VALVE_TEE: { sym: "AIR_VALVE_TEE", name: "Air valve tee", rot: true },
  WASHOUT_TEE: { sym: "WASHOUT_TEE", name: "Washout tee", rot: true },
};
/* user-drawn symbols: shapes in paper mm, origin = insertion point on the pipe, +x = along the pipe */
PD.customToEnts = function (shapes) {
  const out = [];
  (shapes || []).forEach(sh => {
    if (sh.t === "line") out.push(E.line(L0, sh.a, sh.b));
    else if (sh.t === "circ") out.push(E.circ(L0, sh.c, sh.r));
    else if (sh.t === "disc") { out.push(E.circ(L0, sh.c, sh.r)); for (let i = 0; i < 16; i++) { const t0 = i * Math.PI / 8, t1 = (i + 1) * Math.PI / 8, p1 = [sh.c[0] + sh.r * Math.cos(t0), sh.c[1] + sh.r * Math.sin(t0)], p2 = [sh.c[0] + sh.r * Math.cos(t1), sh.c[1] + sh.r * Math.sin(t1)]; out.push(E.solid(L0, [sh.c, p1, p2, p2])); } }
    else if (sh.t === "rect") out.push(E.rect(L0, Math.min(sh.a[0], sh.b[0]), Math.min(sh.a[1], sh.b[1]), Math.max(sh.a[0], sh.b[0]), Math.max(sh.a[1], sh.b[1])));
    else if (sh.t === "frect") { const x0 = Math.min(sh.a[0], sh.b[0]), x1 = Math.max(sh.a[0], sh.b[0]), y0 = Math.min(sh.a[1], sh.b[1]), y1 = Math.max(sh.a[1], sh.b[1]); out.push(E.solid(L0, [[x0, y0], [x1, y0], [x0, y1], [x1, y1]])); }
    else if (sh.t === "tri") out.push(E.solid(L0, [sh.a, sh.b, sh.c, sh.c]));
    else if (sh.t === "text") out.push(E.text(L0, sh.p, sh.h || 1, sh.s || ""));
  });
  return out;
};
PD.blockName = n => "U_" + String(n || "SYMBOL").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 28);
PD.registerCustomSymbols = function (list) {
  Object.keys(PD.FITTING_TYPES).forEach(k => { if (PD.FITTING_TYPES[k].custom) delete PD.FITTING_TYPES[k]; });
  Object.keys(B).forEach(k => { if (k.startsWith("U_")) delete B[k]; });
  (list || []).forEach(cs => {
    if (!cs || !cs.shapes || !cs.shapes.length) return;
    const key = cs.key || PD.blockName(cs.name); cs.key = key;
    B[key] = PD.customToEnts(cs.shapes);
    PD.FITTING_TYPES[key] = { sym: key, name: cs.name || key, rot: cs.rot !== false, custom: true };
  });
};
PD.fittingType = function (s) {
  s = String(s || "").toUpperCase().replace(/[\s-]+/g, "_");
  const alias = { SLUICE_VALVE: "GATE_VALVE", PE_FLANGE_ADAPTOR: "FLANGE_ADAPTOR", WASHOUT: "WASHOUT_VALVE", CAP: "END_CAP", JOINT_TICK: "STUB", AIR_VALVE_TEE: "AIR_VALVE" };
  s = alias[s] || s;
  return PD.FITTING_TYPES[s] ? s : "STUB";
};

PD.BASE_LAYERS = [["BORDER", 7, "CONTINUOUS"], ["TITLE-BLOCK", 7, "CONTINUOUS"], ["ROAD-EDGE", 8, "CONTINUOUS"], ["PIPE-EXISTING", 4, "DASHED"],
  ["PIPE-BRANCH", 3, "CONTINUOUS"], ["FITTINGS", 6, "CONTINUOUS"], ["TEXT-LABEL", 7, "CONTINUOUS"], ["TEXT-CHAINAGE", 2, "CONTINUOUS"],
  ["LEADER", 7, "CONTINUOUS"], ["CHAINAGE-STRIP", 7, "CONTINUOUS"], ["JUNCTION-TAG", 7, "CONTINUOUS"], ["MATCH-LINE", 7, "CONTINUOUS"],
  ["NORTH-ARROW", 7, "CONTINUOUS"], ["LEGEND", 7, "CONTINUOUS"], ["KEY-PLAN", 7, "CONTINUOUS"], ["CULVERT", 8, "CONTINUOUS"],
  ["NOTES", 7, "CONTINUOUS"], ["TIE-MEASURE", 9, "CONTINUOUS"], ["CENTRE-LINE", 1, "CENTER"], ["ENG-LINE", 3, "DASHED"],
  ["ROAD-CROSSING", 4, "CONTINUOUS"], ["STRUCTURE", 8, "CONTINUOUS"], ["JD-DETAIL", 7, "CONTINUOUS"], ["CULVERT-DETAIL", 7, "CONTINUOUS"]];
const LTS = [["CONTINUOUS", "Solid line", []], ["DASHED", "__ __ __", [3, -1.5]], ["CENTER", "____ _ ____", [12, -2, 2, -2]], ["DASHDOT", "__ . __ .", [6, -1.5, 0, -1.5]], ["HIDDEN", "_ _ _", [1.5, -1]]];
PD.LTS = LTS;

/* ------------------------------------------------------------ DXF R12 writer */
const hasAtt = n => B[n].some(x => x.t === "ATTDEF");
PD.xf = (p, k) => {
  const a = k.rot * Math.PI / 180, x = p[0] * k.sc, y = p[1] * k.sc;
  return [k.p[0] + x * Math.cos(a) - y * Math.sin(a), k.p[1] + x * Math.sin(a) + y * Math.cos(a)];
};
function dxfEnt(e, o) {
  const g = (c, v) => o.push(c, v), f = v => (+v).toFixed(4);
  const enc = s => String(s).replace(/Ø/g, "%%c").replace(/°/g, "%%d");
  if (e.t === "LINE") { g(0, "LINE"); g(8, e.l); g(10, f(e.a[0])); g(20, f(e.a[1])); g(30, 0); g(11, f(e.b[0])); g(21, f(e.b[1])); g(31, 0); }
  else if (e.t === "CIRCLE") { g(0, "CIRCLE"); g(8, e.l); g(10, f(e.c[0])); g(20, f(e.c[1])); g(30, 0); g(40, f(e.r)); }
  else if (e.t === "ARC") { g(0, "ARC"); g(8, e.l); g(10, f(e.c[0])); g(20, f(e.c[1])); g(30, 0); g(40, f(e.r)); g(50, f(e.a0)); g(51, f(e.a1)); }
  else if (e.t === "SOLID") { g(0, "SOLID"); g(8, e.l); e.pts.forEach((p, i) => { g(10 + i, f(p[0])); g(20 + i, f(p[1])); g(30 + i, 0); }); }
  else if (e.t === "PLINE") {
    g(0, "POLYLINE"); g(8, e.l); g(66, 1); g(10, 0); g(20, 0); g(30, 0); g(70, e.closed ? 1 : 0);
    if (e.w) { g(40, f(e.w)); g(41, f(e.w)); }
    e.pts.forEach(p => { g(0, "VERTEX"); g(8, e.l); g(10, f(p[0])); g(20, f(p[1])); g(30, 0); });
    g(0, "SEQEND"); g(8, e.l);
  } else if (e.t === "TEXT") {
    g(0, "TEXT"); g(8, e.l); g(10, f(e.p[0])); g(20, f(e.p[1])); g(30, 0); g(40, f(e.h)); g(1, enc(e.s)); g(50, f(e.rot)); g(7, e.style);
    if (e.align === "C" || e.align === "R") { g(72, e.align === "C" ? 1 : 2); g(11, f(e.p[0])); g(21, f(e.p[1])); g(31, 0); }
  } else if (e.t === "ATTDEF") {
    g(0, "ATTDEF"); g(8, e.l); g(10, f(e.p[0])); g(20, f(e.p[1])); g(30, 0); g(40, f(e.h)); g(1, e.def); g(3, e.tag); g(2, e.tag); g(70, 0); g(7, "ARIAL");
  } else if (e.t === "INSERT") {
    g(0, "INSERT"); g(8, e.l); if (hasAtt(e.name)) g(66, 1); g(2, e.name); g(10, f(e.p[0])); g(20, f(e.p[1])); g(30, 0);
    g(41, e.sc); g(42, e.sc); g(43, e.sc); g(50, f(e.rot));
    if (hasAtt(e.name)) {
      B[e.name].filter(x => x.t === "ATTDEF").forEach(a => {
        const p = PD.xf(a.p, e);
        g(0, "ATTRIB"); g(8, e.l); g(10, f(p[0])); g(20, f(p[1])); g(30, 0); g(40, f(a.h * e.sc)); g(1, enc(e.attrs[a.tag] ?? a.def)); g(2, a.tag); g(70, 0); g(50, f(e.rot)); g(7, "ARIAL");
      });
      g(0, "SEQEND"); g(8, e.l);
    }
  }
}
PD.writeDXF = function (ents, layers, ext) {
  const o = [], g = (c, v) => o.push(c, v), f = v => (+v).toFixed(4);
  g(0, "SECTION"); g(2, "HEADER"); g(9, "$ACADVER"); g(1, "AC1009");
  g(9, "$EXTMIN"); g(10, f(ext[0])); g(20, f(ext[1])); g(30, 0); g(9, "$EXTMAX"); g(10, f(ext[2])); g(20, f(ext[3])); g(30, 0);
  g(9, "$LTSCALE"); g(40, 1); g(9, "$TEXTSTYLE"); g(7, "ARIAL"); g(0, "ENDSEC");
  g(0, "SECTION"); g(2, "TABLES");
  g(0, "TABLE"); g(2, "LTYPE"); g(70, LTS.length);
  LTS.forEach(([n, d, pat]) => { g(0, "LTYPE"); g(2, n); g(70, 0); g(3, d); g(72, 65); g(73, pat.length); g(40, f(pat.reduce((s, x) => s + Math.abs(x), 0))); pat.forEach(x => g(49, f(x))); });
  g(0, "ENDTAB");
  g(0, "TABLE"); g(2, "LAYER"); g(70, layers.length + 1); g(0, "LAYER"); g(2, "0"); g(70, 0); g(62, 7); g(6, "CONTINUOUS");
  layers.forEach(([n, c, lt]) => { g(0, "LAYER"); g(2, n); g(70, 0); g(62, c); g(6, lt); });
  g(0, "ENDTAB");
  g(0, "TABLE"); g(2, "STYLE"); g(70, 3);
  [["STANDARD", "txt", 0], ["ARIAL", "arial.ttf", 0], ["TITLE_ITALIC", "times.ttf", 15]].forEach(([n, fn, ob]) => {
    g(0, "STYLE"); g(2, n); g(70, 0); g(40, 0); g(41, 1); g(50, ob); g(71, 0); g(42, 2.5); g(3, fn); g(4, "");
  });
  g(0, "ENDTAB"); g(0, "ENDSEC");
  g(0, "SECTION"); g(2, "BLOCKS");
  Object.keys(B).forEach(n => {
    g(0, "BLOCK"); g(8, "0"); g(2, n); g(70, hasAtt(n) ? 2 : 0); g(10, 0); g(20, 0); g(30, 0); g(3, n);
    B[n].forEach(e => dxfEnt(e, o));
    g(0, "ENDBLK"); g(8, "0");
  });
  g(0, "ENDSEC"); g(0, "SECTION"); g(2, "ENTITIES");
  ents.forEach(e => dxfEnt(e, o));
  g(0, "ENDSEC"); g(0, "EOF");
  let s = "";
  for (let i = 0; i < o.length; i += 2) s += o[i] + "\r\n" + o[i + 1] + "\r\n";
  return s;
};

/* ------------------------------------------------------------ PDF renderer (jsPDF, A3 landscape, mm) */
PD.renderPDF = function (doc, ents, ox, oy, plotw, dashes, k = 1) {
  const Y = y => (297 - (y - oy)) * k, X = x => (x - ox) * k;
  const PT = 72 / 25.4;
  function setStyle(layer, w) {
    doc.setLineWidth((w || plotw[layer] || 0.18) * k);
    const d = dashes[layer];
    if (doc.setLineDashPattern) doc.setLineDashPattern(d ? d.map(v => v * k) : [], 0);
  }
  function draw(e, k0, lay) {
    const L = e.l === "0" ? lay : e.l;
    const T = k0 ? p => PD.xf(p, k0) : p => p;
    const sc = k0 ? k0.sc : 1, rr = k0 ? k0.rot : 0;
    if (e.t === "LINE") { setStyle(L); const a = T(e.a), b = T(e.b); doc.line(X(a[0]), Y(a[1]), X(b[0]), Y(b[1])); }
    else if (e.t === "PLINE") {
      const p = e.pts.map(T); if (e.closed) p.push(p[0]);
      if (p.length < 2) return;
      setStyle(L, e.w);
      if (doc.setLineCap) doc.setLineCap(e.w ? "butt" : "round");
      if (doc.setLineJoin) doc.setLineJoin("round");
      const segs = []; for (let i = 1; i < p.length; i++) segs.push([(p[i][0] - p[i - 1][0]) * k, -(p[i][1] - p[i - 1][1]) * k]);
      doc.lines(segs, X(p[0][0]), Y(p[0][1]), [1, 1], "S", false);
    } else if (e.t === "CIRCLE") { setStyle(L); const c = T(e.c); doc.circle(X(c[0]), Y(c[1]), e.r * sc * k, "S"); }
    else if (e.t === "ARC") {
      setStyle(L); const c = T(e.c); let a0 = e.a0 + rr, a1 = e.a1 + rr; if (a1 < a0) a1 += 360;
      const pts = []; for (let a = a0; a <= a1 + 1e-6; a += (a1 - a0) / 16) pts.push([c[0] + e.r * sc * Math.cos(a * Math.PI / 180), c[1] + e.r * sc * Math.sin(a * Math.PI / 180)]);
      for (let i = 1; i < pts.length; i++) doc.line(X(pts[i - 1][0]), Y(pts[i - 1][1]), X(pts[i][0]), Y(pts[i][1]));
    } else if (e.t === "SOLID") {
      const p = e.pts.map(T); doc.setFillColor(0, 0, 0);
      doc.triangle(X(p[0][0]), Y(p[0][1]), X(p[1][0]), Y(p[1][1]), X(p[2][0]), Y(p[2][1]), "F");
      if (dist(p[2], p[3]) > 1e-6) doc.triangle(X(p[1][0]), Y(p[1][1]), X(p[3][0]), Y(p[3][1]), X(p[2][0]), Y(p[2][1]), "F");
    } else if (e.t === "TEXT") {
      const s = String(e.s).replace(/%%c/g, "Ø").replace(/%%d/g, "°");
      doc.setFont("helvetica", e.style === "TITLE_ITALIC" ? "italic" : "normal");
      doc.setFontSize(e.h * sc * PT / 0.72 * k);
      const p = T(e.p), ang = e.rot + rr;
      const opt = { angle: ang, baseline: "alphabetic" };
      if (e.align === "C" && !ang) opt.align = "center";
      if (e.align === "R" && !ang) opt.align = "right";
      doc.text(s, X(p[0]), Y(p[1]), opt);
    } else if (e.t === "INSERT") {
      B[e.name].forEach(c => {
        if (c.t === "ATTDEF") {
          const p = PD.xf(c.p, e); doc.setFont("helvetica", "normal"); doc.setFontSize(c.h * e.sc * PT / 0.72 * k);
          doc.text(String(e.attrs[c.tag] ?? c.def), X(p[0]), Y(p[1]), { angle: e.rot });
        } else draw(c, e, e.l);
      });
    }
  }
  ents.forEach(e => draw(e));
};
