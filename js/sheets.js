/* Pipeline engine + drawing-sheet builder (Athimale Zone As-Built style). */
"use strict";
(function () {
  const PD = window.PD, E = PD.E, B = PD.B, fc = PD.fc, chs = PD.chs, dist = PD.dist;

  /* ---------------------------------------------------------------- engine
     cfg: { dirLine: Line (oriented in increasing chainage), s0, startCh, side: 'RHS'|'LHS', refIsEdge, halfWidth,
            others: [Line], roadLines: [[x,y]...], data: project json } */
  PD.buildPipeline = function (cfg) {
    PD.registerCustomSymbols(cfg.data && cfg.data.custom_symbols);
    const D = cfg.data, warn = [], info = [];
    const R = cfg.dirLine, NRM = cfg.side === "LHS" ? PD.leftN : PD.rightN;
    const chD = ch => cfg.s0 + (ch - cfg.startCh);
    const halfW = ch => {
      if (!cfg.refIsEdge) return cfg.halfWidth || 3.5;
      const p = R.at(chD(ch)).p; let best = 1e9;
      cfg.others.forEach(O => { best = Math.min(best, O.near(p).d); });
      return best < 1e8 ? best / 2 : (cfg.halfWidth || 3.5);
    };
    const segs = (D.segments || []).map(s => {
      const mat = String(s.material || "DI").toUpperCase(), dia = parseInt(s.dia, 10) || 0, suf = (s.suffix || "").replace(/\s/g, "");
      return { a: fc(s.from), b: fc(s.to), dia, mat, suf, layer: `PIPE-${dia}-${mat}` + (suf ? "-" + suf : ""),
        label: s.label || `${dia}mm %%c ${mat} PIPE`, legend: s.legend || `${dia}mm %%c ${mat} PIPE LINE` + (suf ? ` (${suf})` : ""), style: s.style || "continuous" };
    }).filter(s => isFinite(s.a) && isFinite(s.b) && s.b > s.a).sort((x, y) => x.a - y.a);
    if (!segs.length) warn.push("No pipe segments entered.");
    const first = segs.length ? Math.min(...segs.map(s => s.a)) : cfg.startCh, end = segs.length ? Math.max(...segs.map(s => s.b)) : cfg.startCh;
    for (let i = 1; i < segs.length; i++) if (Math.abs(segs[i - 1].b - segs[i].a) > 0.01) warn.push(`Pipe segments not continuous: ${chs(segs[i - 1].b)} -> ${chs(segs[i].a)}`);
    const raw = [];
    const sh = parseFloat(D.alignment?.shoulder_m) || 1.0;
    const nReview = ["fittings", "ties", "crossings"].reduce((n, k) => n + (D[k] || []).filter(x => x.review).length, 0);
    if (nReview) warn.push(`${nReview} DPR value(s) marked “check” are not drawn until you confirm them (✓ in the tables or the DPR report).`);
    const ties = (D.ties || []).filter(t => !t.review).map(t => {
      const c = fc(t.ch), d = parseFloat(t.dist), ref = String(t.ref || "E").toUpperCase()[0];
      if (!isFinite(c) || !isFinite(d)) return null;
      let o;
      if (cfg.refIsEdge) { o = ref === "C" ? d - halfW(c) : ref === "S" ? d + sh : d; }
      else { o = ref === "C" ? d : halfW(c) + (ref === "S" ? d + sh : d); }
      raw.push({ c, d, ref });
      if (cfg.refIsEdge && o < 0.3) { warn.push(`Tie at ${chs(c)}: ${d} m from centre falls inside the road - clamped`); o = 0.3; }
      return [c, o];
    }).filter(Boolean).sort((x, y) => x[0] - y[0]);
    const defOff = cfg.refIsEdge ? (parseFloat(D.alignment?.default_offset_m) || 1.5) : (cfg.halfWidth || 3.5) + (parseFloat(D.alignment?.default_offset_m) || 1.5);
    if (!ties.length) warn.push(`No tie measurements - pipe drawn at the default offset (${defOff.toFixed(1)} m from the reference line).`);
    const off = ch => {
      if (!ties.length) return defOff;
      if (ch <= ties[0][0]) return ties[0][1];
      if (ch >= ties[ties.length - 1][0]) return ties[ties.length - 1][1];
      let lo = 0, hi = ties.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ties[m][0] <= ch) lo = m; else hi = m; }
      const [a, oa] = ties[lo], [b, ob] = ties[hi];
      return b === a ? oa : oa + (ob - oa) * (ch - a) / (b - a);
    };
    const pipePt = (ch, extra = 0) => { const r = R.at(chD(ch)), n = NRM(r.u), o = off(ch) + extra; return { p: [r.p[0] + n[0] * o, r.p[1] + n[1] * o], u: r.u }; };
    const pipePoly = (c0, c1) => {
      const set = new Set([c0, c1]);
      R.cum.forEach(c => { const ch = c - cfg.s0 + cfg.startCh; if (ch > c0 && ch < c1) set.add(ch); });
      ties.forEach(([c]) => { if (c > c0 && c < c1) set.add(c); });
      return [...set].sort((a, b) => a - b).map(c => pipePt(c).p);
    };
    const fits = (D.fittings || []).map((f, idx) => {
      if (f.review) return null;
      const ty = PD.fittingType(f.symbol || f.type), FT = PD.FITTING_TYPES[ty];
      const ch = fc(f.ch);
      if (!isFinite(ch)) return null;
      return { ch, type: ty, sym: FT.sym, rot: f.rotate !== undefined ? !!f.rotate : FT.rot, label: f.label || FT.name.toUpperCase(),
        strip: f.strip || String(f.label || FT.name.toUpperCase()).split("\\P")[0], jd: f.jd || "", branch: parseFloat(f.branch_m) || 0, idx, rotation: f.rotation };
    }).filter(Boolean).sort((a, b) => a.ch - b.ch);
    fits.forEach(f => { if (f.ch < first - .01 || f.ch > end + .01) warn.push(`Fitting outside the pipe range: ${chs(f.ch)} ${f.strip}`); });
    /* reference offsets measured along NRM from the reference line R (positive = pipe side) */
    const edgeOff = ch => cfg.refIsEdge ? 0 : halfW(ch);            // near road edge
    const farOff = ch => cfg.refIsEdge ? -2 * halfW(ch) : -halfW(ch); // far road edge
    const centreOff = ch => cfg.refIsEdge ? -halfW(ch) : 0;           // road centre line
    const engOff = ch => edgeOff(ch) + sh;                            // road engineering (shoulder / presentation) line
    const offPt = (ch, o) => { const r = R.at(chD(ch)), n = NRM(r.u); return [r.p[0] + n[0] * o, r.p[1] + n[1] * o]; };
    const offLine = (fn, c0, c1) => {
      const set = new Set([c0, c1]);
      R.cum.forEach(c => { const ch = c - cfg.s0 + cfg.startCh; if (ch > c0 && ch < c1) set.add(ch); });
      for (let c = Math.ceil(c0 / 5) * 5; c < c1; c += 5) set.add(c);
      return [...set].sort((a, b) => a - b).map(c => offPt(c, fn(c)));
    };
    const measureAt = ch => {
      const o = off(ch), hw = halfW(ch);
      let dpr = null; raw.forEach(t => { if (!dpr || Math.abs(t.c - ch) < Math.abs(dpr.c - ch)) dpr = t; });
      return { ch, pipe: o, edge: o - edgeOff(ch), centre: o - centreOff(ch), eng: o - engOff(ch), roadW: 2 * hw, shoulder: sh, dpr: dpr && Math.abs(dpr.c - ch) < 0.51 ? dpr : null };
    };
    let cvn = 0;
    const culv = (D.culverts || []).map((c, idx) => {
      let a = fc(c.from), b = fc(c.to); if (!isFinite(b)) b = a; if (!isFinite(a)) a = b;
      if (!isFinite(a)) return null; if (b < a) [a, b] = [b, a];
      const lt = /"\s*([A-Z])\d*\s*"\s*TYPE/i.exec(String(c.label || ""));
      const type = String(c.type || (lt ? lt[1] : "E")).toUpperCase()[0] || "E"; cvn++;
      const label = c.label && c.label !== "CULVERT CROSSING" ? c.label : (type === "E" ? `" E " TYPE\\PCULVERT ${String(cvn).padStart(2, "0")}` : `CULVERT ${String(cvn).padStart(2, "0")}`);
      return { a, b, type, label, n: cvn, idx, detail: c.detail === undefined || c.detail === "" ? type === "E" : c.detail === true || c.detail === "yes", side: c.side || cfg.side, di: parseInt(c.di_dia, 10) || 100, di_set: !!parseInt(c.di_dia, 10), pe: parseInt(c.pe_dia, 10) || 0, washout: c.washout !== false && c.washout !== "no", airvalve: c.air_valve !== false && c.air_valve !== "no" };
    }).filter(Boolean);
    /* road crossings: the pipe (or a branch) crosses the road at an angle (90 = square) */
    const cross = (D.crossings || []).map((c, i) => {
      const ch = fc(c.ch); if (!isFinite(ch) || c.review) return null;
      const ang = Math.min(Math.max(parseFloat(c.angle) || 90, 15), 165) * Math.PI / 180;
      const r = R.at(chD(ch)), n = NRM(r.u), u = r.u, p0 = pipePt(ch).p;
      const dir = [u[0] * Math.cos(ang) - n[0] * Math.sin(ang), u[1] * Math.cos(ang) - n[1] * Math.sin(ang)];
      const perp = off(ch) - farOff(ch) + (parseFloat(c.beyond_m) || 1.5), len = perp / Math.sin(ang);
      const kIn = (off(ch) - edgeOff(ch)) / Math.sin(ang), kOut = (off(ch) - farOff(ch)) / Math.sin(ang);
      const P = k => [p0[0] + dir[0] * k, p0[1] + dir[1] * k];
      return { ch, idx: i, label: c.label || "ROAD CROSSING", sleeve: c.sleeve || "", dia: parseInt(c.dia, 10) || 0, angle: ang * 180 / Math.PI, dir, p0, p1: P(len), inPt: P(kIn), outPt: P(kOut),
        roadLen: kOut - kIn, pipeLen: len, edgeDist: off(ch) - edgeOff(ch), jd: c.jd || "" };
    }).filter(Boolean).sort((a, b) => a.ch - b.ch);
    const mch = (D.material_changes || []).map(m => ({ ch: fc(m.ch), label: m.label })).filter(m => isFinite(m.ch));
    if (chD(end) > R.L + 15) warn.push(`Pipe end ${chs(end)} is ${(chD(end) - R.L).toFixed(1)} m beyond the end of the road line (extrapolated).`);
    if (chD(first) < -15) warn.push(`Pipe start ${chs(first)} is ${(-chD(first)).toFixed(1)} m before the start of the road line (extrapolated).`);
    const reg = D.dpr_register || [];
    if (reg.length) {
      const rng = reg.filter(r => r.main !== false).map(r => [Math.min(fc(r.from), fc(r.to)), Math.max(fc(r.from), fc(r.to)), r.dpr]).filter(r => isFinite(r[0])).sort((a, b) => a[0] - b[0]);
      let cur = first;
      rng.forEach(([a, b, n]) => { if (a > cur + .05) warn.push(`DPR coverage gap ${chs(cur)} - ${chs(a)} (before DPR ${n})`); cur = Math.max(cur, b); });
      if (rng.length && cur < end - .05) warn.push(`DPR coverage ends at ${chs(cur)}, pipe ends at ${chs(end)}`);
    }
    info.push(`Pipe ${chs(first)} - ${chs(end)} = ${(end - first).toFixed(2)} m; road line length ${R.L.toFixed(1)} m; ${fits.length} fittings; ${ties.length} tie measurements.`);
    /* user measurement labels: [{a:[x,y], b:[x,y], text}] in metres */
    const notesM = (D.annotations || []).map(a => {
      try { return { a: cfg.toM ? cfg.toM(a.a) : a.a, b: cfg.toM ? cfg.toM(a.b) : a.b, text: String(a.text || "") }; } catch (e) { return null; }
    }).filter(Boolean);
    /* junction details: user records + any JD tag on a fitting that has no record yet */
    const segAt = ch => segs.find(x => ch >= x.a - .01 && ch <= x.b + .01) || segs[0] || { dia: 0, mat: "" };
    const jdTpl = f => /FLOW/.test(f.type) ? "FLOWMETER" : /RED/.test(f.type + f.label) ? "REDTEE" : /END|STUB/.test(f.type) ? "TEE_END" : "TEE_VALVE";
    const jrec = (D.junctions || []).map(j => ({ ...j }));
    fits.filter(f => f.jd).forEach(f => { if (!jrec.some(j => String(j.jd).replace(/\s/g, "") === String(f.jd).replace(/\s/g, ""))) jrec.push({ jd: f.jd, ch: chs(f.ch), template: jdTpl(f), auto: true }); });
    cross.filter(c => c.jd).forEach(c => { if (!jrec.some(j => String(j.jd).replace(/\s/g, "") === String(c.jd).replace(/\s/g, ""))) jrec.push({ jd: c.jd, ch: chs(c.ch), template: "CROSSING", auto: true }); });
    const junctions = jrec.map(j => {
      const ch = fc(j.ch), sg = segAt(isFinite(ch) ? ch : first), md = sg.dia || 110, mm = sg.mat === "DI" ? "DI" : "PE";
      const t = j.template || "TEE_VALVE", bd = parseInt(j.branch_dia, 10) || 90, vd = parseInt(j.valve_dia, 10) || (bd >= 100 ? bd : 80);
      return { jd: String(j.jd || "JD"), ch, template: t, auto: !!j.auto,
        main: j.main || `${md}mm %%c ${mm} PIPE`, branch: j.branch || `${bd}mm %%c PE PIPE`,
        tee: j.tee || (t === "REDTEE" ? `${md}mm x ${bd}mm %%c\\PREDUCING TEE` : `${bd}mm x ${bd}mm %%c\\PHDPE TEE`),
        valve: j.valve || `${vd}mm %%c\\PSECTION VALVE`, flange: j.flange || `${bd}mm %%c STUB FLANGE`, note: j.note || "", existing: !!j.existing };
    }).sort((a, b) => (a.ch || 0) - (b.ch || 0));
    return { cfg, R, NRM, chD, halfW, sh, edgeOff, farOff, centreOff, engOff, offPt, offLine, measureAt, cross, junctions, segs, rawTies: raw.sort((x, y) => x.c - y.c), notesM, first, end, ties, off, pipePt, pipePoly, fits, culv, mch, reg, warn, info };
  };

  /* ---------------------------------------------------------------- sheets */
  const X0 = 25, Y0 = 12, X1 = 405, Y1 = 285, TB = 36;
  const wSheet = dia => Math.round(Math.min(0.65, 0.33 + dia / 1000 * 0.8) * 100) / 100;
  const COL = { DI: 5, HDPE: 1, PE: 1, PVC: 3, GI: 30, CI: 5 };
  const LT = { continuous: "CONTINUOUS", dashdot: "DASHDOT", dashed: "DASHED", hidden: "HIDDEN" };

  PD.buildDrawing = function (PL) {
    const D = PL.cfg.data, PRJ = D.project || {}, AL = D.alignment || {}, R = PL.R, NRM = PL.NRM;
    const SIDE = PL.cfg.side, PFX = PRJ.drawing_prefix || "XXX/0000/00-ASB";
    const pipeLayers = {};
    PL.segs.forEach(s => { pipeLayers[s.layer] = { col: COL[s.mat] || 6, lt: LT[s.style] || "CONTINUOUS", s }; });
    const layers = PD.BASE_LAYERS.concat(Object.keys(pipeLayers).map(n => [n, pipeLayers[n].col, pipeLayers[n].lt]));
    const plotw = { BORDER: .7, "ROAD-EDGE": .18, "TITLE-BLOCK": .25, "PIPE-BRANCH": .35 };
    const dashes = { "PIPE-EXISTING": [2, 1] };
    Object.keys(pipeLayers).forEach(n => { const lt = pipeLayers[n].lt; if (lt === "DASHDOT") dashes[n] = [3, .8, .4, .8]; else if (lt !== "CONTINUOUS") dashes[n] = [2, 1]; });

    const roadLines = PL.cfg.roadLines;
    const allRoad = roadLines.flat();
    const ext = [Math.min(...allRoad.map(p => p[0])), Math.min(...allRoad.map(p => p[1])), Math.max(...allRoad.map(p => p[0])), Math.max(...allRoad.map(p => p[1]))];
    const SOX = ext[0] - 50, SOY = ext[1] - 400;
    const sheets = [];
    const origin = () => { const k = sheets.length; return [SOX + (k % 4) * 440, SOY - Math.floor(k / 4) * 320]; };

    function frame(ox, oy, title2, dwg, page) {
      const P = (x, y) => [ox + x, oy + y], r = 3, T = "TITLE-BLOCK", out = [];
      out.push(E.line("BORDER", P(X0 + r, Y0), P(X1 - r, Y0)), E.line("BORDER", P(X0 + r, Y1), P(X1 - r, Y1)), E.line("BORDER", P(X0, Y0 + r), P(X0, Y1 - r)),
        E.line("BORDER", P(X1, Y0 + r), P(X1, Y1 - r)), E.arc("BORDER", P(X0 + r, Y0 + r), r, 180, 270), E.arc("BORDER", P(X1 - r, Y0 + r), r, 270, 360),
        E.arc("BORDER", P(X1 - r, Y1 - r), r, 0, 90), E.arc("BORDER", P(X0 + r, Y1 - r), r, 90, 180), E.line(T, P(X0, TB), P(X1, TB)));
      [57, 104, 194, 249, 287, 318, 355].forEach(c => out.push(E.line(T, P(c, Y0), P(c, TB))));
      const cl = String(PRJ.client || "NATIONAL WATER SUPPLY\\PAND DRAINAGE BOARD").split("\\P");
      out.push(E.text(T, P(X0 + 1, TB - 2.5), 1.3, "CLIENT"));
      cl.slice(0, 2).forEach((s, i) => out.push(E.text(T, P(X0 + 2, TB - 5 - 2.5 * i), 1.6, s)));
      out.push(E.circ(T, P(X0 + 10, 21), 6), E.text(T, P(X0 + 6.5, 20.5), 1.1, "CLIENT LOGO"), E.text(T, P(X0 + 20, 16), 1.2, PRJ.client_addr1 || "Galle Road,"),
        E.text(T, P(X0 + 20, 14), 1.2, PRJ.client_addr2 || "Rathmalana."), E.text(T, P(58, TB - 2.5), 1.3, "MAIN CONTRACTOR."),
        E.rect(T, ox + 66, oy + 21, ox + 95, oy + 31), E.text(T, P(80.5, 25.5), 1.6, PRJ.contractor_logo_text || "LOGO", 0, "ARIAL", "C"),
        E.text(T, P(58, 16), 1.6, PRJ.contractor || ""), E.text(T, P(58, 13.5), 1.2, PRJ.contractor_address || ""),
        E.text(T, P(149, TB - 5), 2.2, PRJ.project || "", 0, "ARIAL", "C"), E.text(T, P(149, TB - 9), 2.0, PRJ.zone || "", 0, "ARIAL", "C"),
        E.line(T, P(104, 24), P(194, 24)), E.text(T, P(105, 22), 1.3, "TITLE"), E.text(T, P(149, 19), 2.4, "AS BUILT DRAWING", 0, "ARIAL", "C"),
        E.text(T, P(149, 15), 2.0, title2, 0, "ARIAL", "C"));
      [TB - 3, ...[1, 2, 3, 4, 5, 6].map(k => TB - 3 - 3.5 * k)].forEach(yy => out.push(E.line(T, P(194, yy), P(249, yy))));
      [200, 206, 243].forEach(xx => out.push(E.line(T, P(xx, Y0), P(xx, TB))));
      out.push(E.text(T, P(194.5, TB - 2.3), 1.1, "MARK"), E.text(T, P(200.5, TB - 2.3), 1.1, "DATE"), E.text(T, P(206.5, TB - 2.3), 1.1, "DESCRIPTION"), E.text(T, P(243.5, TB - 2.3), 1.1, "BY"),
        E.text(T, P(250, 20), 1.1, "CONTRACT NO"), E.text(T, P(250, 18), 1.0, PRJ.contract || ""), E.text(T, P(250, 14), 1.1, PRJ.project_manager || ""),
        E.text(T, P(288, TB - 3), 1.1, PRJ.contractor || ""), E.text(T, P(288, 24), 1.2, "PREPARED BY : " + (PRJ.prepared_by || "")), E.text(T, P(288, 17), 1.2, "APPROVED BY :"),
        E.text(T, P(319, TB - 3), 1.4, cl[0]), E.text(T, P(321, TB - 5.3), 1.4, cl[1] || ""), E.text(T, P(319, 25), 1.2, "CHECKED BY  :"), E.text(T, P(319, 20), 1.2, "APPROVED BY :"),
        E.text(T, P(319, 15), 1.2, "ENG. OF RECORD :"), E.rect(T, ox + 368, oy + 30, ox + 393, oy + 34.5), E.text(T, P(380.5, 31.5), 2.0, PRJ.status || "AS BUILT", 0, "ARIAL", "C"),
        E.line(T, P(355, 28), P(X1, 28)), E.line(T, P(355, 22), P(X1, 22)), E.line(T, P(355, 17), P(X1, 17)), E.line(T, P(366, 22), P(366, 28)),
        E.text(T, P(356, 24.5), 1.3, "DATE :"), E.text(T, P(368, 24.5), 1.8, PRJ.date || ""), E.text(T, P(356, 20.3), 1.2, "DRAWING NO :"), E.text(T, P(357, 18), 1.4, dwg),
        E.text(T, P(356, 13.5), 1.3, "PAGE NO"), E.text(T, P(368, 13.5), 1.8, "PAGE " + String(page).padStart(2, "0")));
      return out;
    }
    const LEG_ROWS = [["WASHOUT_VALVE", "WASHOUT VALVE"], ["AIR_VALVE", "AIR VALVE"], ["SECTION_VALVE", "SECTION VALVE"], ["REDUCER", "REDUCER"], ["PE_FLANGE_ADAPTOR", "PE FLANGE ADAPTOR"], ["FLOW_METER", "FLOW METER"]];
    const used = new Set(PL.fits.map(f => f.sym));
    [["TEE", "TEE"], ["END_CAP", "END CAP"], ["JOINT_TICK", "BEND / COUPLING / STUB"], ["WASHOUT_FILL_CHAMBER", "WASHOUT FILL CHAMBER"]].forEach(r => { if (used.has(r[0])) LEG_ROWS.push(r); });
    Object.values(PD.FITTING_TYPES).forEach(t => { if (t.custom && used.has(t.sym)) LEG_ROWS.push([t.sym, String(t.name).toUpperCase()]); });
    [["STUB_FLANGE", "STUB FLANGE"], ["AIR_VALVE_TEE", "AIR VALVE TEE"], ["WASHOUT_TEE", "WASHOUT TEE"]].forEach(r => { if (used.has(r[0])) LEG_ROWS.push(r); });
    if (PL.culv.some(c => c.type === "E")) LEG_ROWS.push(["E_CULVERT", '"E" TYPE CULVERT']);
    if (PL.cross.length) LEG_ROWS.push(["ROAD_CROSSING", "ROAD CROSSING"]);
    const LEG_LINES = [["PIPE-EXISTING", "EXISTING HDPE PIPE LINE", 0], ...Object.keys(pipeLayers).map(n => [n, pipeLayers[n].s.legend, wSheet(pipeLayers[n].s.dia)])];
    function legend(ox, oy, lx, ly, h = 1.6) {
      const out = [E.text("LEGEND", [ox + lx, oy + ly], 2.0, "LEGEND"), E.line("LEGEND", [ox + lx, oy + ly - .6], [ox + lx + 11, oy + ly - .6])];
      let yy = ly - 6;
      LEG_ROWS.forEach(([b, lab]) => {
        const two = b === "WASHOUT_VALVE" || b === "AIR_VALVE";
        out.push(E.ins("LEGEND", b, [ox + lx + 3, oy + yy - (two ? 3 : 0)], two ? .75 : 1), E.text("LEGEND", [ox + lx + 9, oy + yy - .8], h, "-"), E.text("LEGEND", [ox + lx + 13, oy + yy - .8], h, lab));
        yy -= two ? 5.2 : 4.2;
      });
      LEG_LINES.forEach(([lay, lab, w]) => {
        out.push(E.pline(lay, [[ox + lx - 2, oy + yy], [ox + lx + 7, oy + yy]], false, w), E.text("LEGEND", [ox + lx + 9, oy + yy - .8], h, "-"), E.text("LEGEND", [ox + lx + 13, oy + yy - .8], h, lab));
        yy -= 4.2;
      });
      return out;
    }
    const allPipe = PL.pipePoly(PL.first, PL.end);
    /* culvert bracket / crossing box geometry in metres; mpm = metres per paper-mm (keeps symbols readable at any scale) */
    function culvNear(cv, mpm = 1) { const cm = (cv.a + cv.b) / 2; return Math.max(PL.off(cm), PL.edgeOff(cm)) + Math.max(1, 1.4 * mpm); }
    function culvGeom(cv, mpm = 1) {
      const L = Math.max(cv.b - cv.a, 4 * mpm), cm = (cv.a + cv.b) / 2, a = cm - L / 2, b = cm + L / 2, f = Math.max(1, 1.2 * mpm);
      const nearO = culvNear(cv, mpm), farO = PL.farOff(cm) - Math.max(1, 1.4 * mpm);
      return [[nearO, 1], [farO, -1]].map(([o, sg]) => [PL.offPt(a - f, o + sg * f), ...PL.offLine(() => o, a, b), PL.offPt(b + f, o + sg * f)]);
    }
    function crossGeom(cr, mpm = 1) {
      const w = Math.max(.9, 1.1 * mpm), ext = Math.max(.6, .8 * mpm), d = cr.dir, nx = -d[1], ny = d[0];
      const A = [cr.inPt[0] - d[0] * ext, cr.inPt[1] - d[1] * ext], Bp = [cr.outPt[0] + d[0] * ext, cr.outPt[1] + d[1] * ext];
      return { box: [[A[0] + nx * w, A[1] + ny * w], [Bp[0] + nx * w, Bp[1] + ny * w], [Bp[0] - nx * w, Bp[1] - ny * w], [A[0] - nx * w, A[1] - ny * w]], mid: [(A[0] + Bp[0]) / 2, (A[1] + Bp[1]) / 2] };
    }
    function fitBox(pts, W, H) {
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const s = Math.min(W / Math.max(x1 - x0, 1), H / Math.max(y1 - y0, 1));
      return { s, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
    }
    function keyInset(ox, oy, c0, c1) {
      const Xa = 288, Ya = 120, W = 110, H = 58;
      const out = [E.rect("KEY-PLAN", ox + Xa, oy + Ya, ox + Xa + W, oy + Ya + H), E.text("KEY-PLAN", [ox + Xa + 2, oy + Ya + H - 4.5], 2.4, "KEY PLAN"),
        E.line("KEY-PLAN", [ox + Xa + 2, oy + Ya + H - 5.2], [ox + Xa + 15, oy + Ya + H - 5.2])];
      const fb = fitBox(allRoad.concat(allPipe), W - 8, H - 16);
      const T = p => [ox + Xa + W / 2 + (p[0] - fb.cx) * fb.s, oy + Ya + (H - 8) / 2 + (p[1] - fb.cy) * fb.s];
      roadLines.forEach(L => out.push(E.pline("KEY-PLAN", L.map(T))));
      out.push(E.pline("KEY-PLAN", allPipe.map(T), false, .25), E.pline("KEY-PLAN", PL.pipePoly(c0, c1).map(T), false, 1.4));
      const q = T(PL.pipePt((c0 + c1) / 2).p);
      out.push(E.text("KEY-PLAN", [q[0] - 6, q[1] + 3.5], 1.8, "THIS SHEET"), E.ins("KEY-PLAN", "NORTH_ARROW", [ox + Xa + W - 7, oy + Ya + H - 12], .35));
      return out;
    }

    /* model space */
    const MODEL = [];
    roadLines.forEach(L => MODEL.push(E.pline("ROAD-EDGE", L)));
    PL.segs.forEach(s => MODEL.push(E.pline(s.layer, PL.pipePoly(s.a, s.b), false, s.dia / 1000)));
    PL.fits.forEach(f => {
      const r = PL.pipePt(f.ch), ang = Math.atan2(r.u[1], r.u[0]) * 180 / Math.PI;
      MODEL.push(E.ins("FITTINGS", f.sym, r.p, .6, f.rot ? ang : 0), E.text("TEXT-CHAINAGE", [r.p[0] + 1, r.p[1] + 1], .8, chs(f.ch) + "  " + f.strip));
    });
    PL.ties.forEach(([c, o]) => { const r = R.at(PL.chD(c)), n = NRM(r.u); MODEL.push(E.line("TIE-MEASURE", r.p, [r.p[0] + n[0] * o, r.p[1] + n[1] * o])); });
    PL.notesM.forEach(nt => { MODEL.push(E.line("TEXT-LABEL", nt.a, nt.b), E.text("TEXT-LABEL", [(nt.a[0] + nt.b[0]) / 2, (nt.a[1] + nt.b[1]) / 2], .8, nt.text)); });
    if (PL.first < PL.end) {
      MODEL.push(E.pline("CENTRE-LINE", PL.offLine(PL.centreOff, PL.first, PL.end)), E.pline("ENG-LINE", PL.offLine(PL.engOff, PL.first, PL.end)));
      PL.culv.forEach(cv => { if (cv.type === "E") culvGeom(cv).forEach(br => MODEL.push(E.pline("CULVERT", br))); else [cv.a, cv.b].forEach(cc => MODEL.push(E.line("CULVERT", PL.offPt(cc, PL.farOff(cc) - 2), PL.offPt(cc, culvNear(cv))))); });
      PL.cross.forEach(cr => { const g = crossGeom(cr); MODEL.push(E.pline("ROAD-CROSSING", g.box, true), E.pline("PIPE-BRANCH", [cr.p0, cr.p1]), E.text("TEXT-LABEL", g.mid, .8, `${chs(cr.ch)} ${cr.label} L=${cr.roadLen.toFixed(2)}m`)); });
    }
    for (let c = Math.ceil(PL.first / 100) * 100; c <= PL.end; c += 100) {
      const r = R.at(PL.chD(c)), n = NRM(r.u);
      MODEL.push(E.line("TEXT-CHAINAGE", r.p, [r.p[0] + n[0] * 14, r.p[1] + n[1] * 14]), E.text("TEXT-CHAINAGE", [r.p[0] + n[0] * 15, r.p[1] + n[1] * 15], 1.5, chs(c), Math.atan2(n[1], n[0]) * 180 / Math.PI));
    }

    const arrowTo = (tip, from, lay = "LEADER") => {
      const dx = tip[0] - from[0], dy = tip[1] - from[1], d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d, L = 1.8, Wd = .45, b = [tip[0] - ux * L, tip[1] - uy * L];
      return E.solid(lay, [tip, [b[0] - uy * Wd, b[1] + ux * Wd], [b[0] + uy * Wd, b[1] - ux * Wd], [b[0] + uy * Wd, b[1] - ux * Wd]]);
    };
    /* key plan */
    (function () {
      const [ox, oy] = origin(); const out = frame(ox, oy, PRJ.keyplan_title || "KEY PLAN", PFX + "-KP01", 1);
      out.push(E.text("TEXT-LABEL", [ox + 32, oy + 272], 6, PRJ.project || "", 0, "TITLE_ITALIC"), E.text("TEXT-LABEL", [ox + 60, oy + 262], 5, (PRJ.road_name || "") + " - KEY PLAN", 0, "TITLE_ITALIC"));
      const fb = fitBox(allRoad.concat(allPipe), 330, 150);
      const T = p => [ox + 225 + (p[0] - fb.cx) * fb.s, oy + 160 + (p[1] - fb.cy) * fb.s];
      roadLines.forEach(L => out.push(E.pline("ROAD-EDGE", L.map(T))));
      PL.segs.forEach(s => out.push(E.pline(s.layer, PL.pipePoly(s.a, s.b).map(T), false, .3)));
      const step = PL.end - PL.first > 1200 ? 200 : 100;
      for (let c = Math.ceil((PL.first + 1) / step) * step; c <= PL.end; c += step) {
        const r = R.at(PL.chD(c)), n = NRM(r.u), q = T(r.p);
        out.push(E.line("TEXT-CHAINAGE", q, [q[0] + n[0] * 4, q[1] + n[1] * 4]), E.text("TEXT-CHAINAGE", [q[0] + n[0] * 5, q[1] + n[1] * 5], 2.0, chs(c), Math.atan2(n[1], n[0]) * 180 / Math.PI));
      }
      PL.fits.filter(f => f.jd).forEach(f => { const q = T(PL.pipePt(f.ch).p); out.push(E.ins("JUNCTION-TAG", "JD_TAG", [q[0] + 2, q[1] - 12], .7, 0, { JD: f.jd }), E.line("LEADER", q, [q[0] + 2, q[1] - 8])); });
      const placed = [];
      for (let c = Math.ceil((PL.first + 1) / step) * step; c <= PL.end; c += step) { // chainage texts as obstacles
        const r = R.at(PL.chD(c)), n = NRM(r.u), q = T(r.p), a = [q[0] + n[0] * 4, q[1] + n[1] * 4], b = [q[0] + n[0] * 18, q[1] + n[1] * 18];
        placed.push([Math.min(a[0], b[0]) - 1.5, Math.min(a[1], b[1]) - 1.5, Math.abs(a[0] - b[0]) + 3, Math.abs(a[1] - b[1]) + 3]);
      }
      PL.fits.filter(f => f.jd).forEach(f => { const q = T(PL.pipePt(f.ch).p); placed.push([q[0] + .5, q[1] - 13.5, 9, 5]); });
      const freeY = (x, y0, w, h, dir) => { let y = y0; for (let k = 0; k < 12; k++) { if (!placed.some(b => x < b[0] + b[2] && x + w > b[0] && y < b[1] + b[3] && y + h > b[1])) break; y += dir * 6; } placed.push([x, y, w, h]); return y; };
      /* fittings (Athimale key plan): symbol on the pipe, washout branch, label with the chainage and a leader */
      const KEYS = new Set(["WASHOUT_VALVE", "AIR_VALVE", "SECTION_VALVE", "REDUCER", "FLOW_METER", "PE_FLANGE_ADAPTOR", "END_CAP", "TEE", "WASHOUT_FILL_CHAMBER", "AIR_VALVE_TEE", "WASHOUT_TEE"]);
      const kf = PL.fits.filter(f => f.sym !== "JOINT_TICK").map(f => { const r = PL.pipePt(f.ch); return { f, r, q: T(r.p), key: KEYS.has(f.sym) || (PD.FITTING_TYPES[f.type] || {}).custom }; });
      kf.forEach(({ f, r, q, key }) => {
        const ang = f.rot ? Math.atan2(r.u[1], r.u[0]) * 180 / Math.PI : 0;
        if (f.branch) { const n = NRM(r.u), e = T([r.p[0] + n[0] * Math.max(f.branch, 2 / fb.s), r.p[1] + n[1] * Math.max(f.branch, 2 / fb.s)]); out.push(E.line("PIPE-BRANCH", q, e)); }
        out.push(E.ins("FITTINGS", f.sym, q, key ? 1.0 : .7, ang));
        placed.push([q[0] - 2, q[1] - 1, 4, f.sym === "WASHOUT_VALVE" || f.sym === "AIR_VALVE" ? 7.5 : 3]);
      });
      const groups = [];
      kf.filter(k => k.key).forEach(k => { const g = groups[groups.length - 1]; if (g && Math.hypot(k.q[0] - g[g.length - 1].q[0], k.q[1] - g[g.length - 1].q[1]) < 5 && g.length < 3) g.push(k); else groups.push([k]); });
      groups.forEach((g, gi) => {
        const lines = []; g.forEach(({ f }) => { lines.push(String(f.strip || f.label).split("\\P")[0].toUpperCase().replace(/%%C/g, "%%c").replace(/%%D/g, "%%d")); lines.push(chs(f.ch)); });
        const h = lines.length * 2.5, w = Math.max(...lines.map(l => l.replace(/%%[cd]/g, "X").length)) * 1.6 * .72, q = g[0].q;
        const dir = gi % 2 ? -1 : 1, x = q[0] + 5 + w > ox + X1 - 3 ? q[0] - 5 - w : q[0] + 5, y = freeY(x, dir > 0 ? q[1] + 10 : q[1] - 9 - h, w, h, dir);
        out.push(...E.mtext("TEXT-LABEL", [x, y + h - 1.6], 1.6, lines.join("\\P"), 0, 1.35));
        const tip = [q[0] + .4, q[1] + (dir > 0 ? (g[0].f.sym === "WASHOUT_VALVE" || g[0].f.sym === "AIR_VALVE" ? 6.3 : 1.5) : -1.2)], from = [x > q[0] ? x - .6 : x + w + .6, dir > 0 ? y + .8 : y + h - 1];
        out.push(E.line("LEADER", from, tip), arrowTo(tip, from));
      });
      PL.culv.forEach((cv, i) => {
        const r = PL.pipePt((cv.a + cv.b) / 2), q = T(r.p), ang = Math.atan2(r.u[1], r.u[0]) * 180 / Math.PI, lines = String(cv.label).split("\\P");
        const w = Math.max(...lines.map(l => l.length)) * 1.7 * .7, h = lines.length * 2.6, dir = i % 2 ? -1 : 1, y = freeY(q[0] + 4, dir > 0 ? q[1] + 9 : q[1] - 12 - h, w, h, dir);
        out.push(cv.type === "E" ? E.ins("CULVERT", "E_CULVERT", q, .45, ang) : E.circ("CULVERT", q, .8), ...E.mtext("TEXT-LABEL", [q[0] + 4, y + h - 1.7], 1.7, String(cv.label)), E.line("LEADER", [q[0] + .6, q[1] + dir * 1.2], [q[0] + 3.6, dir > 0 ? y - .4 : y + h]));
      });
      PL.cross.forEach(cr => {
        const q = T(cr.p0), ang = Math.atan2(cr.dir[1], cr.dir[0]) * 180 / Math.PI, y = freeY(q[0] + 4, q[1] - 10, 24, 2.6, -1);
        out.push(E.ins("ROAD-CROSSING", "ROAD_CROSSING", q, .45, ang), E.text("TEXT-LABEL", [q[0] + 4, y], 1.7, String(cr.label).toUpperCase()), E.line("LEADER", [q[0] + .5, q[1] - 1], [q[0] + 3.6, y + 2]));
        if (cr.jd) out.push(E.ins("JUNCTION-TAG", "JD_TAG", [q[0] - 12, q[1] - 12], .7, 0, { JD: cr.jd }));
      });
      [[PL.first, "START " + chs(PL.first)], [PL.end, "END " + chs(PL.end)]].forEach(([c, s]) => {
        const q = T(PL.pipePt(c).p); out.push(...E.mtext("TEXT-LABEL", [Math.min(q[0] - 8, ox + 365), q[1] + 16], 2.2, s), E.line("LEADER", q, [q[0] - 2, q[1] + 13]));
      });
      out.push(E.ins("NORTH-ARROW", "NORTH_ARROW", [ox + 80, oy + 228], .9), ...legend(ox, oy, 300, 112, 1.7));
      const notes = ["NOTES:", ...(D.notes || []).map((n, i) => `${i + 1}. ${n}`), `${(D.notes || []).length + 1}. KEY PLAN SCALE APPROX. 1:${Math.round(1000 / fb.s / 500) * 500}.`];
      out.push(...E.mtext("NOTES", [ox + 32, oy + 66], 1.8, notes.join("\\P"), 0, 1.5));
      sheets.push({ code: "KP01", E: out, ox, oy });
    })();

    /* plan sheets */
    const SL = parseFloat(AL.sheet_length_m) || 270, ranges = [];
    for (let c = PL.first; c < PL.end - 1;) { const c1 = Math.min(c + SL, PL.end); ranges.push([c, c1]); c = c1; }
    const sideTitle = PRJ.side_title || (SIDE === "LHS" ? "L.H.S" : "R.H.S");
    ranges.forEach(([c0, c1], i) => {
      const k = i + 1, pg = k + 1, last = k === ranges.length;
      const [ox, oy] = origin();
      const out = frame(ox, oy, `${sideTitle} PIPE LINE  CH ${chs(c0)} - ${chs(c1)}`, `${PFX}-PL${String(k).padStart(2, "0")}`, pg);
      const pa = R.at(PL.chD(c0)).p, pb = R.at(PL.chD(c1)).p, th = Math.atan2(pb[1] - pa[1], pb[0] - pa[0]);
      const loc = p => { const dx = p[0] - pa[0], dy = p[1] - pa[1]; return [dx * Math.cos(-th) - dy * Math.sin(-th), dx * Math.sin(-th) + dy * Math.cos(-th)]; };
      const d0 = PL.chD(c0) - 8, d1 = PL.chD(c1) + 8;
      const road = [d0, ...R.cum.filter(x => x > d0 && x < d1), d1].map(d => R.at(d).p);
      const others = PL.cfg.others.map(O => {
        const a = O.near(R.at(d0).p).s, b = O.near(R.at(d1).p).s;
        const lo = Math.min(a, b), hi = Math.max(a, b);
        return hi - lo > 1 ? [lo, ...O.cum.filter(x => x > lo && x < hi), hi].map(d => O.at(d).p) : [];
      }).filter(x => x.length > 1);
      const pp = PL.pipePoly(c0, c1);
      const allp = road.concat(...others, pp).map(loc);
      const ymin = Math.min(...allp.map(p => p[1])), ymax = Math.max(...allp.map(p => p[1]));
      const clen = dist(pa, pb) || 1;
      let sc = Math.min(350 / clen, 1000 / (parseFloat(AL.plan_scale) || 1000), 70 / Math.max(ymax - ymin, 1));
      const den = Math.round(1000 / sc / 50) * 50; sc = 1000 / den;
      const bx = ox + 45, by = oy + 205 - (ymax + ymin) / 2 * sc;
      const T = p => { const q = loc(p); return [bx + q[0] * sc, by + q[1] * sc]; };
      const rotDeg = -th * 180 / Math.PI;
      out.push(E.pline("ROAD-EDGE", road.map(T)), ...others.map(o => E.pline("ROAD-EDGE", o.map(T))));
      PL.segs.forEach(s => { const a = Math.max(s.a, c0), b = Math.min(s.b, c1); if (a < b) out.push(E.pline(s.layer, PL.pipePoly(a, b).map(T), false, wSheet(s.dia))); });
      const strip = [], items = [];
      const arrowAt = (tip, from, lay = "LEADER") => {
        const dx = tip[0] - from[0], dy = tip[1] - from[1], d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d, L = 1.8, Wd = .45;
        const b = [tip[0] - ux * L, tip[1] - uy * L];
        return E.solid(lay, [tip, [b[0] - uy * Wd, b[1] + ux * Wd], [b[0] + uy * Wd, b[1] - ux * Wd], [b[0] + uy * Wd, b[1] - ux * Wd]]);
      };
      /* optional reference lines on the plan */
      if (AL.show_centre_line) out.push(E.pline("CENTRE-LINE", PL.offLine(PL.centreOff, c0, c1).map(T)));
      if (AL.show_eng_line) out.push(E.pline("ENG-LINE", PL.offLine(PL.engOff, c0, c1).map(T)));
      /* "E" type culverts: bracket on each road edge (Athimale symbol) */
      PL.culv.forEach(cv => {
        if (cv.b < c0 - 2 || cv.a > c1 + 2) return;
        if (cv.type === "E") culvGeom(cv, 1 / sc).forEach(br => out.push(E.pline("CULVERT", br.map(T))));
        else [Math.max(cv.a, c0), Math.min(cv.b, c1)].forEach(cc => out.push(E.line("CULVERT", T(PL.offPt(cc, PL.farOff(cc) - 2)), T(PL.offPt(cc, culvNear(cv, 1 / sc))))));
        const cm = Math.min(Math.max((cv.a + cv.b) / 2, c0), c1);
        items.push({ q: T(PL.offPt(cm, culvNear(cv, 1 / sc))), lines: String(cv.label).split("\\P"), culvert: true });
        strip.push([cv.a, String(cv.label).replace(/\\P/g, " ").replace(/"\s*E\s*"/, '"E"')]);
      });
      /* road crossings: sleeve box across the road + the crossing pipe */
      PL.cross.forEach(cr => {
        if (cr.ch < c0 - 1e-6 || cr.ch > c1 + 1e-6) return;
        const g = crossGeom(cr, 1 / sc);
        out.push(E.pline("ROAD-CROSSING", g.box.map(T), true), E.pline("PIPE-BRANCH", [cr.p0, cr.p1].map(T), false, .3));
        const lines = [cr.label.toUpperCase()].concat(cr.sleeve ? [cr.sleeve.toUpperCase()] : [], [`L = ${cr.roadLen.toFixed(2)}m @ ${Math.round(cr.angle)}%%d`]);
        items.push({ q: T(g.mid), lines, culvert: true });
        strip.push([cr.ch, cr.label.toUpperCase()]);
        if (cr.jd) out.push(E.ins("JUNCTION-TAG", "JD_TAG", [T(cr.p1)[0] + 1, T(cr.p1)[1] - 8], .8, 0, { JD: cr.jd }));
      });
      /* fittings: symbol on the pipe, chainages stacked vertically under the pipe, one label per group above the road */
      const fitsIn = PL.fits.filter(f => f.ch >= c0 - 1e-6 && f.ch <= c1 + 1e-6).map(f => {
        const r = PL.pipePt(f.ch); return { f, r, q: T(r.p) };
      });
      fitsIn.forEach(({ f, r, q }) => {
        const pipeAng = Math.atan2(r.u[1], r.u[0]) * 180 / Math.PI + rotDeg;
        const ang = f.rotation !== undefined && f.rotation !== null && f.rotation !== "" && isFinite(+f.rotation) ? +f.rotation + rotDeg : (f.rot ? pipeAng : 0);
        out.push(E.ins("FITTINGS", f.sym, q, 1, ang));
        if (f.branch) { const n = NRM(r.u); out.push(E.line("PIPE-BRANCH", q, T([r.p[0] + n[0] * f.branch, r.p[1] + n[1] * f.branch]))); }
        strip.push([f.ch, f.strip]);
      });
      const groups = [];
      fitsIn.slice().sort((a, b) => a.q[0] - b.q[0]).forEach(it => {
        const g = groups[groups.length - 1];
        if (g && it.q[0] - g[g.length - 1].q[0] < 7 && it.q[0] - g[0].q[0] < 16) g.push(it); else groups.push([it]);
      });
      groups.forEach(g => {
        const yLow = Math.min(...g.map(it => it.q[1]));
        let x = g[0].q[0] - 1.2; const h = 2.2;
        g.forEach((it, j) => {
          const s = chs(it.f.ch), len = s.length * .8 * h;
          x = Math.max(x + (j ? 3.2 : 0), it.q[0] - 1.2 + (j ? 0 : 0));
          out.push(E.line("TEXT-CHAINAGE", [it.q[0], it.q[1] - 1.4], [it.q[0], it.q[1] - 3]));
          out.push(E.text("TEXT-CHAINAGE", [x + 1.1, yLow - 4 - len], h, s, 90));
        });
        const jd = g.filter(it => it.f.jd);
        jd.forEach((it, j) => out.push(E.ins("JUNCTION-TAG", "JD_TAG", [g[0].q[0] - 12 - j * 10, yLow - 12], .8, 0, { JD: it.f.jd })));
        const seen = new Map();
        g.forEach(it => {
          const ls = String(it.f.label).split("\\P");
          const key = g.length === 1 ? ls.join("\\P") : ls.join(" ");
          seen.set(key, (seen.get(key) || 0) + 1);
        });
        let lines = [];
        [...seen.entries()].forEach(([k, n]) => { const ls = k.split("\\P"); if (n > 1) ls[ls.length - 1] += ` (x${n})`; lines.push(...ls); });
        if (lines.length > 8) lines = lines.slice(0, 7).concat([`+ ${lines.length - 7} MORE (SEE SCHEDULE)`]);
        const mid = [(g[0].q[0] + g[g.length - 1].q[0]) / 2, Math.max(...g.map(it => it.q[1]))];
        // up to 3 fittings: an arrow to each; a dense group: one arrow to the group (details on the JD sheet / schedule)
        items.push({ q: mid, tips: g.length <= 3 ? g.map(it => it.q) : [g[Math.floor(g.length / 2)].q], lines });
      });
      /* labels above the road in up to 4 rows, never stacked on each other */
      const top = Math.max(...road.concat(pp).map(p => T(p)[1])) + 12;
      const boxes = [[ox + 218, ox + 248, oy + 242, oy + 282], [ox + 296, ox + 372, oy + 269, oy + 277]], RH = 7.5, lh = 2.2, gapL = 1.55 * lh;
      if (k === 1 && PRJ.towards_start) boxes.push([ox + 30, ox + 36 + (PRJ.towards_start.length + 5) * 2.2, oy + 260, oy + 269]);
      if (last && PRJ.towards_end) boxes.push([ox + 392 - (PRJ.towards_end.length + 5) * 2.2, ox + 400, oy + 260, oy + 269]);
      const leaders = [];
      const segX = (a, b, c, d, e, f, g, h) => { const o = (px, py, qx, qy, rx, ry) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px)); return o(a, b, c, d, e, f) * o(a, b, c, d, g, h) < 0 && o(e, f, g, h, a, b) * o(e, f, g, h, c, d) < 0; };
      const hit = (x0, x1, y0, y1) => boxes.some(([a, b, c, d]) => x0 < b + 2 && x1 > a - 2 && y0 < d + 1 && y1 > c - 1);
      items.sort((a, b) => a.q[0] - b.q[0]).forEach(it => {
        const w = Math.max(...it.lines.map(x => x.length)) * .82 * lh + 4, hgt = it.lines.length * gapL + 1;
        let best = null;
        for (let r = 0; r < 12; r++) {
          const yb = top + r * RH;
          if (yb + hgt > oy + 280) break;
          for (const dx of [0, -w / 2, -w + 4, 6, -w - 6, 14, -w - 14, 26, -w - 26, 40, -w - 40]) {
            const x0 = Math.min(Math.max(it.q[0] - 2 + dx, ox + 30), ox + 398 - w);
            if (hit(x0, x0 + w, yb - 1, yb + hgt)) continue;
            const sx = Math.min(Math.max(it.q[0], x0), x0 + w);
            let cross = 0;
            for (let t = .08; t < 1; t += .08) { const px = sx + (it.q[0] - sx) * t, py = yb + (it.q[1] - yb) * t; if (boxes.some(([a, b, c, d]) => px > a && px < b && py > c && py < d)) cross++; }
            for (const L of leaders) if (segX(sx, yb, it.q[0], it.q[1], ...L)) cross++;
            const cost = Math.abs(sx - it.q[0]) * 1.5 + r * 4.5 + (sx === it.q[0] ? 0 : 3) + cross * 60;
            if (!best || cost < best.cost) best = { r, x0, cost, yb };
          }
        }
        if (!best) { const yb = top; best = { r: 0, x0: Math.min(Math.max(it.q[0] - 2, ox + 30), ox + 398 - w), yb }; }
        boxes.push([best.x0, best.x0 + w, best.yb - 1, best.yb + hgt]);
        const ul = best.yb, ty = ul + 1.2 + gapL * (it.lines.length - 1);
        out.push(...E.mtext("TEXT-LABEL", [best.x0 + 1, ty], lh, it.lines.join("\\P"), 0, 1.55), E.line("LEADER", [best.x0, ul], [best.x0 + w, ul]));
        const sx = Math.min(Math.max(it.q[0], best.x0), best.x0 + w);
        (it.tips || [[it.q[0], it.q[1]]]).forEach(tp => {
          const tip = [tp[0], tp[1] + (it.culvert ? .5 : 1.6)];
          leaders.push([sx, ul, tip[0], tip[1]]);
          out.push(E.line("LEADER", [sx, ul], tip), arrowAt(tip, [sx, ul]));
        });
      });
      /* DPR tie measurements as dimension lines (road edge / centre line / shoulder -> pipe) */
      const dimLine = (a, b, txt, lay = "TIE-MEASURE", h = 1.5) => {
        const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, t = .7;
        let ang = Math.atan2(dy, dx) * 180 / Math.PI; if (ang > 90) ang -= 180; if (ang < -90) ang += 180;
        const tl = String(txt).length * .82 * h, ra = ang * Math.PI / 180, vx = Math.cos(ra), vy = Math.sin(ra), fwd = vx * ux + vy * uy > 0;
        let tp;
        if (L > tl + 2) { const m = [(a[0] + b[0]) / 2 - uy * .6, (a[1] + b[1]) / 2 + ux * .6]; tp = [m[0] - vx * tl / 2, m[1] - vy * tl / 2]; }
        else { const e = fwd ? .8 : .8 + tl; tp = [b[0] + ux * e - vy * h / 2, b[1] + uy * e + vx * h / 2]; }   // short: text beyond the pipe end
        return [E.line(lay, a, b), E.line(lay, [a[0] - (ux + uy) * t, a[1] - (uy - ux) * t], [a[0] + (ux + uy) * t, a[1] + (uy - ux) * t]),
          E.line(lay, [b[0] - (ux + uy) * t, b[1] - (uy - ux) * t], [b[0] + (ux + uy) * t, b[1] + (uy - ux) * t]),
          E.text(lay, tp, h, txt, ang)];
      };
      if (AL.show_ties !== false) {
        let lastX = -1e9;
        PL.rawTies.filter(t => t.c >= c0 && t.c <= c1).forEach(t => {
          const r = R.at(PL.chD(t.c)), n = NRM(r.u), sh = parseFloat(AL.shoulder_m) || 1.0;
          const refOff = PL.cfg.refIsEdge ? (t.ref === "C" ? -PL.halfW(t.c) : t.ref === "S" ? sh : 0) : (t.ref === "C" ? 0 : PL.halfW(t.c) + (t.ref === "S" ? sh : 0));
          const a = T([r.p[0] + n[0] * refOff, r.p[1] + n[1] * refOff]), b = T(PL.pipePt(t.c).p);
          if (a[0] - lastX < 22 || Math.hypot(b[0] - a[0], b[1] - a[1]) < 1.2) return;
          if (fitsIn.some(it => Math.abs(it.q[0] - a[0]) < 9)) return;
          lastX = a[0];
          out.push(...dimLine(a, b, `${(+t.d).toFixed(1)}m ${t.ref === "C" ? "C/L" : t.ref === "S" ? "SH" : "R.E"}`, "TIE-MEASURE", 1.7));
        });
      }
      PL.notesM.forEach(nt => {
        const sa = R.near(nt.a).s + PL.cfg.startCh - PL.cfg.s0, sb = R.near(nt.b).s + PL.cfg.startCh - PL.cfg.s0;
        if (Math.max(sa, sb) < c0 || Math.min(sa, sb) > c1) return;
        out.push(...dimLine(T(nt.a), T(nt.b), nt.text, "TEXT-LABEL", 2.0));
      });
      /* pipe call-out below the pipe, where no fitting chainages are */
      PL.segs.forEach(s => {
        const a = Math.max(s.a, c0), b = Math.min(s.b, c1);
        if (b - a <= 40) return;
        const tw = String(s.label).length * .82 * 2.8 + 6;
        const cand = [.62, .4, .8, .25, .5, .9, .15, .7].map(t => a + (b - a) * t).find(c => { const x = T(PL.pipePt(c).p)[0]; return x + tw < ox + 400 && fitsIn.every(it => it.q[0] < x - 8 || it.q[0] > x + tw); }) ?? a + (b - a) * .62;
        const q = T(PL.pipePt(cand).p), from = [q[0] + 3, q[1] - 11], tip = [q[0], q[1] - .5];
        out.push(E.text("TEXT-LABEL", [q[0] + 4, q[1] - 13], 2.8, s.label), E.line("LEADER", from, tip), arrowAt(tip, from));
      });
      PL.mch.forEach(m => { if (m.ch >= c0 && m.ch <= c1) strip.push([m.ch, m.label]); });
      [[c0, k > 1 ? `Page:${String(pg - 1).padStart(2, "0")}` : null], [c1, last ? null : `Page:${String(pg + 1).padStart(2, "0")}`]].forEach(([cc, t]) => {
        if (!t) return;
        const r = R.at(PL.chD(cc)), n = NRM(r.u), o = PL.off(cc) + 8;
        const q1 = T([r.p[0] - n[0] * 12, r.p[1] - n[1] * 12]), q2 = T([r.p[0] + n[0] * o, r.p[1] + n[1] * o]);
        out.push(E.line("MATCH-LINE", q1, q2), E.text("MATCH-LINE", [q1[0] + (cc === c0 ? 1.5 : -4), q1[1] - 1], 2.4, t, 90));
      });
      if (k === 1 && PRJ.towards_start) { const t = "< TO " + PRJ.towards_start; out.push(E.rect("TEXT-LABEL", ox + 31, oy + 262, ox + 34 + t.length * 2.2, oy + 267), E.text("TEXT-LABEL", [ox + 32, oy + 263.3], 2.6, t)); }
      if (last && PRJ.towards_end) { const t = "TO " + PRJ.towards_end + " >"; out.push(E.rect("TEXT-LABEL", ox + 398 - t.length * 2.2 - 3, oy + 262, ox + 398, oy + 267), E.text("TEXT-LABEL", [ox + 398 - t.length * 2.2 - 1, oy + 263.3], 2.6, t)); }
      out.push(E.ins("NORTH-ARROW", "NORTH_ARROW", [ox + 232, oy + 262], .8, rotDeg), E.text("NOTES", [ox + 300, oy + 272], 2.2, `SCALE 1:${den} (PLAN)`), ...legend(ox, oy, 32, 178), ...keyInset(ox, oy, c0, c1));
      const SY = oy + 72, xa = ox + 45, xb = ox + 395, SX = cc => xa + (cc - c0) / (c1 - c0) * (xb - xa);
      out.push(E.line("CHAINAGE-STRIP", [xa, SY], [xb, SY]));
      const sItems = (k > 1 ? [[c0, `CONT'D FROM\\PPAGE NO:${String(pg - 1).padStart(2, "0")}`]] : []).concat(strip.sort((a, b) => a[0] - b[0])).concat(last ? [] : [[c1, `CONT'D ON\\PPAGE NO:${String(pg + 1).padStart(2, "0")}`]]);
      let lx2 = -99;
      sItems.forEach(([cc, lab]) => {
        const x = SX(cc), lx = Math.max(x, lx2 + 7.5); lx2 = lx;
        out.push(E.line("CHAINAGE-STRIP", [x, SY], [x, SY + 5]), E.line("CHAINAGE-STRIP", [x, SY + 5], [lx, SY + 9]), E.line("CHAINAGE-STRIP", [lx, SY + 9], [lx, SY + 12]), E.line("CHAINAGE-STRIP", [lx, SY + 12], [lx + 10, SY + 22]));
        lab.split("\\P").forEach((ln, j) => out.push(E.text("CHAINAGE-STRIP", [lx + .8 + 3.2 * j, SY + 12.6 - 3.2 * j], 2.6, ln, 45)));
        if (lab.startsWith("CONT'D FROM")) lx2 += 6;
        if (!lab.startsWith("CONT'D")) out.push(E.line("CHAINAGE-STRIP", [x, SY], [x, SY - 1.5]), E.text("TEXT-CHAINAGE", [lx + 1.1, SY - 22], 2.4, chs(cc, 3), 90));
      });
      out.push(E.text("CHAINAGE-STRIP", [xa, SY - 26], 1.8, "CHAINAGE STRIP - NOT TO SCALE"));
      sheets.push({ code: "PL" + String(k).padStart(2, "0"), E: out, ox, oy });
    });

    /* ---------------- junction detail sheets (JD, not to scale) – Athimale "ROAD JUNCTION DETAIL" style */
    /* label text at `at` (left / right aligned), leader + arrow to `tip` */
    function callout(out, lay, text, at, tip, h = 2.1, right = false) {
      const lines = String(text).split("\\P"), w = Math.max(...lines.map(l => l.replace(/%%[cd]/g, "X").length)) * h * .74;
      const x = right ? at[0] - w : at[0];
      lines.forEach((l, i) => out.push(E.text(lay, [x, at[1] - i * h * 1.45], h, l)));
      const from = [right ? at[0] + 1 : at[0] - 1, at[1] + h * .35];
      const anchor = tip[0] < x ? [x - .8, at[1] + h * .35] : tip[0] > x + w ? [x + w + .8, at[1] + h * .35] : [Math.min(Math.max(tip[0], x), x + w), tip[1] > at[1] ? at[1] + h * 1.2 : at[1] - (lines.length - 1) * h * 1.45 - .8];
      out.push(E.line("LEADER", anchor, tip), arrowTo(tip, anchor));
      return from;
    }
    const BALL = (out, p) => out.push(E.ins("JD-DETAIL", "JOINT_BALL", p, 1.2));
    const KS = 1.7; // symbol scale on detail sheets
    function vChain(out, x, yTop, yBot, j, down) {
      // branch with ball, stub flange, section valve, stub flange (down: from yTop going down; else going up)
      const s = down ? -1 : 1, y0 = down ? yTop : yBot, at = k => [x, y0 + s * k];
      out.push(E.pline("JD-DETAIL", [[x, yTop], [x, yBot]], false, .35));
      BALL(out, at(14));
      out.push(E.ins("JD-DETAIL", "STUB_FLANGE", at(26), KS, 90), E.ins("JD-DETAIL", "SECTION_VALVE", at(35), KS, 90), E.ins("JD-DETAIL", "STUB_FLANGE", at(44), KS, 270));
      callout(out, "JD-DETAIL", j.flange, [x + 10, at(26)[1] + .8], [x + 2.2, at(26)[1]]);
      callout(out, "JD-DETAIL", j.valve, [x - 8, at(35)[1] + 1.5], [x - 2.8, at(35)[1]], 2.1, true);
      callout(out, "JD-DETAIL", j.flange, [x + 10, at(44)[1] - .2], [x + 2.2, at(44)[1]]);
      callout(out, "JD-DETAIL", j.branch, [x - 8, at(7)[1] + .7], [x - .4, at(7)[1]], 2.1, true);
      callout(out, "JD-DETAIL", j.branch, [x - 8, at(55)[1] + .7], [x - .4, at(55)[1]], 2.1, true);
    }
    function jdPanel(out, px, py, W, H, j) {
      const cx = px + W / 2, t = j.template;
      out.push(E.rect("JD-DETAIL", px + 3, py + H - 11, px + 16, py + H - 3), E.text("JD-DETAIL", [px + 4.2, py + H - 8.6], 3.2, j.jd.replace(/^JD\s*/i, "JD ")));
      if (t === "REDTEE") {
        const my = py + 24;
        out.push(E.pline("JD-DETAIL", [[px + 6, my], [px + W - 6, my]], false, .45), E.line("JD-DETAIL", [cx - 9, my], [cx, my + 9]), E.line("JD-DETAIL", [cx + 9, my], [cx, my + 9]), E.line("JD-DETAIL", [cx, my], [cx, my + 9]));
        BALL(out, [cx - 9, my]); BALL(out, [cx + 9, my]);
        vChain(out, cx, py + H - 16, my + 9, { ...j, branch: j.branch }, false);
        callout(out, "JD-DETAIL", j.main, [px + 6, my - 7], [px + 22, my - .3]);
        callout(out, "JD-DETAIL", j.main, [px + W - 6, my - 7], [px + W - 22, my - .3], 1.9, true);
        callout(out, "JD-DETAIL", j.tee, [cx - 10, my - 12], [cx, my - .3]);
      } else if (t === "FLOWMETER") {
        const both = !(j.side === "LHS" || j.side === "RHS");
        const rows = both ? [[py + H - 36, "L.H.S"], [py + 34, "R.H.S"]] : [[py + H / 2, j.side === "LHS" ? "L.H.S" : "R.H.S"]];
        if (both) { out.push(E.pline("CENTRE-LINE", [[px + 8, py + H / 2], [px + W - 8, py + H / 2]])); out.push(E.text("JD-DETAIL", [px + W * .32, py + H / 2 + 1.5], 2.6, "R.C.L")); }
        const dia = (j.branch.match(/\d+mm %%c/) || ["90mm %%c"])[0];
        rows.forEach(([y, lab], ri) => {
          const X = k => px + 10 + k * (W - 20) / 100, up = ri === 0 ? 1 : -1, yl = v => y + up * v;
          out.push(E.rect("JD-DETAIL", px + 26, yl(19) - 2.8, px + 42, yl(19) + 2.8), E.text("JD-DETAIL", [px + 27.5, yl(19) - 1.1], 2.3, lab));
          out.push(E.pline(j.existing !== false ? "PIPE-EXISTING" : "JD-DETAIL", [[X(0), y], [X(15), y]], false, .4), E.pline("JD-DETAIL", [[X(18), y], [X(100), y]], false, .45));
          out.push(E.ins("JD-DETAIL", "REDUCER", [X(16.5), y], KS), E.ins("JD-DETAIL", "STUB_FLANGE", [X(24), y], KS), E.ins("JD-DETAIL", "SECTION_VALVE", [X(30), y], KS), E.ins("JD-DETAIL", "STUB_FLANGE", [X(36), y], KS, 180),
            E.ins("JD-DETAIL", "STUB_FLANGE", [X(56), y], KS), E.ins("JD-DETAIL", "FLOW_METER", [X(64), y], KS), E.ins("JD-DETAIL", "PE_FLANGE_ADAPTOR", [X(73), y], KS));
          const lt = (k, sx, s, v) => callout(out, "JD-DETAIL", s, [X(sx), yl(v)], [X(k), yl(2.4)]);
          const lb = (k, sx, s, v) => callout(out, "JD-DETAIL", s, [X(sx), yl(-v)], [X(k), yl(-2.4)]);
          lt(6, 0, j.main.replace(/(\w+) PIPE$/, "EXISTING\\P$1 PIPE"), ri === 0 ? 9 : 9);
          lt(16.5, 19, j.reducer || "REDUCER", 13); lt(30, 31, j.valve, 9); lt(45, 46, j.branch, 9); lt(64, 62, "FLOW METER", 13); lt(88, 84, j.branch, 9);
          lb(24, 20, j.flange, 9); lb(73, 66, dia + " FLANGE ADAPTOR", 9);
        });
      } else if (t === "CROSSING") {
        const cr = PL.cross.find(c => String(c.jd).replace(/\s/g, "") === j.jd.replace(/\s/g, "")) || PL.cross.find(c => Math.abs(c.ch - j.ch) < 1);
        const ya = py + 40, yb = py + 72;
        out.push(E.line("ROAD-EDGE", [px + 6, ya], [px + W - 6, ya]), E.line("ROAD-EDGE", [px + 6, yb], [px + W - 6, yb]), E.pline("CENTRE-LINE", [[px + 6, (ya + yb) / 2], [px + W - 6, (ya + yb) / 2]]));
        out.push(E.pline("JD-DETAIL", [[px + 6, ya - 8], [px + W - 6, ya - 8]], false, .45), E.pline("JD-DETAIL", [[cx, ya - 8], [cx, yb + 14]], false, .35), E.rect("ROAD-CROSSING", cx - 2.2, ya - 2, cx + 2.2, yb + 2));
        BALL(out, [cx, ya - 8]);
        callout(out, "JD-DETAIL", j.main, [px + 6, ya - 15], [px + 20, ya - 8.3]);
        callout(out, "JD-DETAIL", "ROAD CROSSING" + (cr && cr.sleeve ? "\\P" + cr.sleeve.toUpperCase() : ""), [cx + 12, (ya + yb) / 2 + 4], [cx + 2.3, (ya + yb) / 2 + 2]);
        callout(out, "JD-DETAIL", j.branch, [cx + 12, yb + 12], [cx + .3, yb + 9]);
        if (cr) out.push(E.text("JD-DETAIL", [cx + 12, (ya + yb) / 2 - 6], 1.8, `ROAD LENGTH ${cr.roadLen.toFixed(2)}m @ ${Math.round(cr.angle)}%%d`), E.text("JD-DETAIL", [px + 8, ya + 2], 1.7, `PIPE ${cr.edgeDist.toFixed(2)}m FROM ROAD EDGE`));
        out.push(E.text("JD-DETAIL", [px + W - 30, yb + 2], 1.8, "ROAD"));
      } else {
        const my = py + H - 26, endOnly = t === "TEE_END";
        out.push(E.pline(j.existing ? "PIPE-EXISTING" : "JD-DETAIL", [[px + 6, my], [px + W - 6, my]], false, .45));
        BALL(out, [cx - 10, my]); BALL(out, [cx + 10, my]);
        callout(out, "JD-DETAIL", (j.existing ? j.main.replace("PIPE", "EXISTING\\PHDPE PIPE") : j.main), [px + 6, my + 9], [px + 20, my + .3]);
        callout(out, "JD-DETAIL", (j.existing ? j.main.replace("PIPE", "EXISTING\\PHDPE PIPE") : j.main), [px + W - 6, my + 9], [px + W - 20, my + .3], 1.9, true);
        callout(out, "JD-DETAIL", j.tee, [cx - 8, my + 15], [cx, my + .3]);
        if (endOnly) {
          const yb = py + 16;
          out.push(E.pline("JD-DETAIL", [[cx, my], [cx, yb]], false, .35), E.ins("JD-DETAIL", "STUB_FLANGE", [cx, yb], KS, 270), E.line("JD-DETAIL", [cx - 2.2, yb - 1.2], [cx + 2.2, yb - 1.2]));
          BALL(out, [cx, my - 12]); BALL(out, [cx, yb + 6]);
          callout(out, "JD-DETAIL", j.branch, [cx - 8, my - 30], [cx - .4, my - 28], 2.1, true);
          callout(out, "JD-DETAIL", j.flange, [cx + 8, yb - 1], [cx + 2.8, yb]);
        } else vChain(out, cx, my, py + 12, j, true);
      }
      const note = [isFinite(j.ch) ? "CH " + chs(j.ch) : "", j.note].filter(Boolean).join("  ");
      if (note) out.push(E.text("JD-DETAIL", [px + 4, py + 3.5], 1.7, note.toUpperCase()));
    }
    const jdNum = j => { const m = /(\d+)/.exec(j.jd); return m ? +m[1] : 1e9; };
    const JDS = PL.junctions.slice().sort((a, b) => jdNum(a) - jdNum(b) || String(a.jd).localeCompare(String(b.jd)));
    const pages = []; let cur = [], slotN = 0;
    JDS.forEach(j => { const w = j.template === "FLOWMETER" ? 2 : 1; if (slotN < 3 && slotN + w > 3) slotN = 3; if (slotN + w > 6) { pages.push(cur); cur = []; slotN = 0; } cur.push([j, slotN, w]); slotN += w; });
    if (cur.length) pages.push(cur);
    pages.forEach((pgItems, pi) => {
      const [ox, oy] = origin(), pg = sheets.length + 1, out = frame(ox, oy, (PRJ.road_name ? PRJ.road_name.toUpperCase() + " " : "") + "JUNCTION DETAIL", `${PFX}-JD${String(pi + 1).padStart(2, "0")}`, pg);
      const W = 123.3, H = 120;
      pgItems.forEach(([j, slot, w]) => {
        const px = ox + 30 + (slot % 3) * W, py = oy + 40 + (slot < 3 ? H : 0);
        out.push(E.rect("JD-DETAIL", px, py, px + W * w, py + H));
        jdPanel(out, px, py, W * w, H, j);
      });
      out.push(E.text("NOTES", [ox + 33, oy + 37.5], 1.6, "JUNCTION DETAILS - NOT TO SCALE"));
      sheets.push({ code: "JD" + String(pi + 1).padStart(2, "0"), E: out, ox, oy });
    });

    /* ---------------- culvert crossing details (CC, side elevation, not to scale) */
    PL.culv.filter(c => c.detail).forEach(cv => {
      const [ox, oy] = origin(), pg = sheets.length + 1, P = (x, y) => [ox + x, oy + y], out = frame(ox, oy, `CULVERT CROSSING ${String(cv.n).padStart(2, "0")} DETAIL`, `${PFX}-CC${String(cv.n).padStart(2, "0")}`, pg);
      const L = "CULVERT-DETAIL", sg = PL.segs.find(x => x.a <= cv.a + .01 && x.b >= cv.a - .01) || PL.segs[0] || { dia: 110, mat: "PE" };
      const pe = cv.pe || sg.dia || 110, mat = cv.pe ? "PE" : (sg.mat || "PE"), di = cv.di_set ? cv.di : (mat === "DI" ? pe : cv.di), joint = mat === "DI" ? "FLANGED JOINT" : "STUB FLANGE";
      // road level + hatch
      [[50, 118], [318, 388]].forEach(([a, b]) => { out.push(E.line("STRUCTURE", P(a, 232), P(b, 232))); for (let x = a + 2; x < b - 2; x += 3) out.push(E.line("STRUCTURE", P(x, 232), P(x - 2, 229.5))); });
      callout(out, L, "ROAD LEVEL", P(52, 238), P(62, 232.3)); callout(out, L, "ROAD LEVEL", P(386, 238), P(372, 232.3), 1.9, true);
      // culvert: parapets, rails, columns, opening, ground
      out.push(E.rect("STRUCTURE", ox + 150, oy + 236, ox + 172, oy + 258), E.rect("STRUCTURE", ox + 270, oy + 236, ox + 292, oy + 258));
      [242, 250].forEach(y => out.push(E.line("STRUCTURE", P(172, y), P(270, y))));
      [196, 221, 246].forEach(x => out.push(E.rect("STRUCTURE", ox + x - 2, oy + 236, ox + x + 2, oy + 252)));
      out.push(E.line("STRUCTURE", P(118, 232), P(150, 236)), E.line("STRUCTURE", P(292, 236), P(318, 232)), E.line("STRUCTURE", P(140, 222), P(300, 222)));
      out.push(E.rect("STRUCTURE", ox + 158, oy + 150, ox + 168, oy + 222), E.rect("STRUCTURE", ox + 274, oy + 150, ox + 284, oy + 222), E.rect("STRUCTURE", ox + 196, oy + 160, ox + 246, oy + 212));
      out.push(E.line("STRUCTURE", P(120, 150), P(158, 150)), E.line("STRUCTURE", P(168, 150), P(274, 150)), E.line("STRUCTURE", P(284, 150), P(330, 128)), E.line("STRUCTURE", P(60, 170), P(120, 150)));
      callout(out, L, "CONCRETE\\PCOLUMN", P(150, 136), P(160, 150)); callout(out, L, "CONCRETE\\PCOLUMN", P(300, 160), P(284, 168));
      // pipe path
      const pth = [[48, 172], [98, 172], [140, 228], [302, 228], [344, 172], [392, 172]].map(q => P(...q));
      out.push(E.pline("PIPE-BRANCH", pth.slice(0, 2), false, .9), E.pline("PIPE-BRANCH", pth.slice(4), false, .9), E.pline(L, pth.slice(1, 5), false, 1.2));
      const flange = (q, a) => { const c = Math.cos(a), s = Math.sin(a); out.push(E.line(L, [q[0] - s * 1.8, q[1] + c * 1.8], [q[0] + s * 1.8, q[1] - c * 1.8])); };
      const up = Math.atan2(56, 42), dn = Math.atan2(-56, 42);
      [[98, 172, 0], [344, 172, 0]].forEach(([x, y]) => out.push(E.ins(L, "STUB_FLANGE", P(x, y), 1)));
      [[112, 190.7, up], [126, 209.3, up], [180, 228, 0], [230, 228, 0], [316, 209.3, dn], [330, 190.7, dn]].forEach(([x, y, a]) => flange(P(x, y), a));
      [[100, 174.7], [140, 228], [302, 228], [342, 174.7]].forEach(([x, y]) => out.push(E.circ(L, P(x, y), 1.2)));
      const dil = (k, def) => cv[k] ? `${di}mm %%c ${cv[k]}mm\\PLONG DI D/F PIPE` : def;
      callout(out, L, `${pe}mm %%c\\P${mat} PIPE`, P(50, 160), P(70, 171.6));
      callout(out, L, `${pe}mm %%c ${joint}`, P(84, 152), P(98, 170.4));
      callout(out, L, `${di}mm %%c 22 1/2%%d DI\\PD/F BEND`, P(104, 165), P(100.5, 173.5));
      callout(out, L, dil("slope_len", `${di}mm %%c DI D/F PIPE`), P(60, 205), P(119, 199.5));
      callout(out, L, `${di}mm %%c 22 1/2%%d DI\\PD/F BEND`, P(102, 246), P(139.5, 229.2));
      callout(out, L, dil("top_len", `${di}mm %%c DI D/F PIPE`), P(200, 270), P(205, 228.6));
      if (cv.airvalve) { out.push(E.ins(L, "AIR_VALVE", P(282, 228), 1.4)); callout(out, L, "AIR VALVE", P(300, 266), P(282.5, 236)); callout(out, L, `${di}x80mm DI AIR\\PVALVE TEE`, P(254, 216), P(281.5, 227.4), 1.9, true); }
      callout(out, L, `${di}mm %%c 22 1/2%%d DI\\PD/F BEND`, P(334, 246), P(302.5, 229.2));
      callout(out, L, dil("slope_len", `${di}mm %%c DI D/F PIPE`), P(352, 214), P(323, 200), 1.9);
      callout(out, L, `${pe}mm %%c\\P${mat} PIPE`, P(394, 186), P(386, 172.4), 1.9, true);
      if (cv.washout) {
        out.push(E.pline("PIPE-BRANCH", [P(372, 172), P(372, 128)], false, .6), E.rect(L, ox + 368, oy + 140, ox + 376, oy + 148), E.ins(L, "WASHOUT_VALVE", P(372, 136), .9, 180));
        callout(out, L, `${pe}x80mm WASHOUT TEE`, P(366, 196), P(372, 172.6), 1.9, true); callout(out, L, "WASHOUT VALVE", P(342, 126), P(368, 136));
        callout(out, L, "90mm STUB FLANGE", P(358, 152), P(368, 147), 1.9, true);
      }
      out.push(E.text("TEXT-LABEL", P(200, 118), 3.2, `CULVERT CROSSING ${String(cv.n).padStart(2, "0")}`, 0, "TITLE_ITALIC"), E.text("TEXT-LABEL", P(216, 112), 3.0, cv.side === "LHS" ? "L.H.S" : "R.H.S", 0, "TITLE_ITALIC"),
        E.text("TEXT-LABEL", P(176, 106), 2.0, `CH ${chs(cv.a)}${cv.b > cv.a + .01 ? " - " + chs(cv.b) : ""}   ${String(cv.label).replace(/\\P/g, " ")}`));
      if (cv.washout) { // plan: washout branch to the transmission chamber (Athimale "DETAILS WASHOUT VALVE")
        out.push(E.pline("PIPE-BRANCH", [P(80, 52), P(80, 92)], false, 1.4), E.pline("PIPE-BRANCH", [P(81, 72), P(140, 72)], false, .6), E.rect(L, ox + 104, oy + 68, ox + 112, oy + 76),
          E.ins(L, "WASHOUT_VALVE", P(108, 72), .7), E.rect("STRUCTURE", ox + 140, oy + 58, ox + 168, oy + 86), E.rect("STRUCTURE", ox + 143, oy + 61, ox + 165, oy + 83), E.text(L, P(144.5, 73), 1.6, "TRANSMISSION"), E.text(L, P(147.5, 70.5), 1.6, "CHAMBER"));
        callout(out, L, `${pe}mm ${mat} PIPE`, P(52, 96), P(79.6, 90)); callout(out, L, "WASHOUT\\PVALVE", P(100, 88), P(108, 76.4)); callout(out, L, "90 mm PE PIPE", P(88, 60), P(96, 71.6)); callout(out, L, "90 mm STUB FLANGE", P(100, 54), P(104, 71.6));
        out.push(E.text("TEXT-LABEL", P(84, 44), 2.4, "PLAN - DETAILS WASHOUT VALVE"));
      }
      out.push(E.text("NOTES", P(240, 40), 1.6, "SIDE ELEVATION - NOT TO SCALE. DI LENGTHS AS PER DPR / SITE."));
      sheets.push({ code: "CC" + String(cv.n).padStart(2, "0"), E: out, ox, oy });
    });

    /* tables */
    function tableSheets(code, title, hdr, cols, rows, symcol) {
      const per = 32;
      for (let si = 0; si < Math.max(rows.length, 1); si += per) {
        const [ox, oy] = origin(), pg = sheets.length + 1, P = (x, y) => [ox + x, oy + y];
        const out = frame(ox, oy, title, `${PFX}-${code}${String(si / per + 1).padStart(2, "0")}`, pg);
        out.push(E.text("TEXT-LABEL", P(35, 272), 4, title, 0, "TITLE_ITALIC"));
        let y = 262;
        out.push(E.rect("TITLE-BLOCK", ox + 35, oy + 50, ox + 395, oy + y));
        cols.slice(1).forEach(x => out.push(E.line("TITLE-BLOCK", P(x, 50), P(x, y))));
        hdr.forEach((h, j) => out.push(E.text("TITLE-BLOCK", P(cols[j] + 1.5, y - 5), 2.4, h)));
        y -= 7.5; out.push(E.line("TITLE-BLOCK", P(35, y), P(395, y)));
        rows.slice(si, si + per).forEach((r, i) => {
          const yy = y - 6.2 * (i + 1) + 1.9;
          r.forEach((v, j) => {
            if (j === symcol) { if (B[v]) { const two = v === "WASHOUT_VALVE" || v === "AIR_VALVE"; out.push(E.ins("FITTINGS", v, P(cols[j] + 12, two ? yy - 1.8 : yy + 1), two ? .55 : .7)); } }
            else out.push(E.text("TITLE-BLOCK", P(cols[j] + 1.5, yy), 2.0, String(v ?? "").slice(0, 95)));
          });
          out.push(E.line("TITLE-BLOCK", P(35, y - 6.2 * (i + 1)), P(395, y - 6.2 * (i + 1))));
        });
        sheets.push({ code: code + String(si / per + 1).padStart(2, "0"), E: out, ox, oy });
      }
    }
    tableSheets("SC", "AS BUILT FITTINGS SCHEDULE", ["NO", "CHAINAGE", "DESCRIPTION", "SYMBOL", "REMARKS"], [35, 50, 80, 300, 340],
      PL.fits.map((f, i) => [String(i + 1).padStart(2, "0"), chs(f.ch), f.label.replace(/\\P/g, " "), f.sym, f.jd ? "SEE " + f.jd : ""]), 3);
    if (PL.reg.length) {
      const rr = PL.reg.slice().sort((a, b) => ((a.main === false) - (b.main === false)) || (fc(a.from) - fc(b.from))).map(r => [r.dpr || "", r.date || "", r.side || "", r.from || "", r.to || "", r.work || ""]);
      tableSheets("DR", "DPR REGISTER", ["DPR NO", "DATE", "SIDE", "FROM", "TO", "WORK DONE"], [35, 80, 108, 126, 150, 174], rr);
    }
    const nrow = Math.floor((sheets.length - 1) / 4);
    const fullExt = [Math.min(ext[0], SOX) - 10, SOY - nrow * 320 - 10, Math.max(ext[2], SOX + 4 * 440) + 10, ext[3] + 10];
    return { MODEL, sheets, layers, plotw, dashes, ext: fullExt };
  };

  PD.exportDXF = function (DR) {
    return PD.writeDXF(DR.MODEL.concat(...DR.sheets.map(s => s.E)), DR.layers, DR.ext);
  };
  PD.exportPDF = function (DR, size = "a3") {
    const { jsPDF } = window.jspdf;
    const k = { a3: 1, a2: Math.SQRT2, a1: 2, a0: 2 * Math.SQRT2 }[size] || 1;
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: size, compress: true });
    DR.sheets.forEach((s, i) => { if (i) doc.addPage(size, "landscape"); PD.renderPDF(doc, s.E, s.ox, s.oy, DR.plotw, DR.dashes, k); });
    return doc;
  };
})();
