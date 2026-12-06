/* Pipeline engine + drawing-sheet builder (Athimale Zone As-Built style). */
"use strict";
(function () {
  const PD = window.PD, E = PD.E, B = PD.B, fc = PD.fc, chs = PD.chs, dist = PD.dist;

  /* ---------------------------------------------------------------- engine
     cfg: { dirLine: Line (oriented in increasing chainage), s0, startCh, side: 'RHS'|'LHS', refIsEdge, halfWidth,
            others: [Line], roadLines: [[x,y]...], data: project json } */
  PD.buildPipeline = function (cfg) {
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
    const ties = (D.ties || []).map(t => {
      const c = fc(t.ch), d = parseFloat(t.dist), ref = String(t.ref || "E").toUpperCase()[0];
      if (!isFinite(c) || !isFinite(d)) return null;
      let o;
      if (cfg.refIsEdge) { o = ref === "C" ? d - halfW(c) : d; }
      else { o = ref === "C" ? d : halfW(c) + d; }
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
    const fits = (D.fittings || []).map(f => {
      const ty = PD.fittingType(f.symbol || f.type), FT = PD.FITTING_TYPES[ty];
      const ch = fc(f.ch);
      if (!isFinite(ch)) return null;
      return { ch, type: ty, sym: FT.sym, rot: f.rotate !== undefined ? !!f.rotate : FT.rot, label: f.label || FT.name.toUpperCase(),
        strip: f.strip || String(f.label || FT.name.toUpperCase()).split("\\P")[0], jd: f.jd || "", branch: parseFloat(f.branch_m) || 0 };
    }).filter(Boolean).sort((a, b) => a.ch - b.ch);
    fits.forEach(f => { if (f.ch < first - .01 || f.ch > end + .01) warn.push(`Fitting outside the pipe range: ${chs(f.ch)} ${f.strip}`); });
    const culv = (D.culverts || []).map(c => ({ a: fc(c.from), b: fc(c.to), label: c.label || "CULVERT CROSSING" })).filter(c => isFinite(c.a) && isFinite(c.b));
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
    return { cfg, R, NRM, chD, halfW, segs, first, end, ties, off, pipePt, pipePoly, fits, culv, mch, reg, warn, info };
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
    for (let c = Math.ceil(PL.first / 100) * 100; c <= PL.end; c += 100) {
      const r = R.at(PL.chD(c)), n = NRM(r.u);
      MODEL.push(E.line("TEXT-CHAINAGE", r.p, [r.p[0] + n[0] * 14, r.p[1] + n[1] * 14]), E.text("TEXT-CHAINAGE", [r.p[0] + n[0] * 15, r.p[1] + n[1] * 15], 1.5, chs(c), Math.atan2(n[1], n[0]) * 180 / Math.PI));
    }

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
      PL.fits.forEach(f => {
        if (f.sym === "JOINT_TICK") return;
        const r = PL.pipePt(f.ch); out.push(E.ins("FITTINGS", f.sym, T(r.p), .7, f.rot ? Math.atan2(r.u[1], r.u[0]) * 180 / Math.PI : 0));
      });
      PL.fits.filter(f => f.jd).forEach(f => { const q = T(PL.pipePt(f.ch).p); out.push(E.ins("JUNCTION-TAG", "JD_TAG", [q[0] + 2, q[1] - 12], .7, 0, { JD: f.jd }), E.line("LEADER", q, [q[0] + 2, q[1] - 8])); });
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
      const labels = [], strip = [];
      PL.culv.forEach(cv => {
        if (cv.a < c1 && cv.b > c0) {
          [Math.max(cv.a, c0), Math.min(cv.b, c1)].forEach(cc => {
            const r = R.at(PL.chD(cc)), n = NRM(r.u), o = PL.off(cc) + 4;
            out.push(E.line("CULVERT", T([r.p[0] - n[0] * 3, r.p[1] - n[1] * 3]), T([r.p[0] + n[0] * o, r.p[1] + n[1] * o])));
          });
          const cm = (Math.max(cv.a, c0) + Math.min(cv.b, c1)) / 2;
          labels.push([T(R.at(PL.chD(cm)).p), `${chs(cv.a)} - ${chs(cv.b)}\\P${cv.label}`]);
        }
      });
      PL.segs.forEach(s => {
        const a = Math.max(s.a, c0), b = Math.min(s.b, c1);
        if (b - a > 40) {
          const q = T(PL.pipePt(a + (b - a) * .62).p);
          out.push(E.text("TEXT-LABEL", [q[0] + 4, q[1] - 13], 2.8, s.label), E.line("LEADER", [q[0], q[1] - .6], [q[0] + 3, q[1] - 11]),
            E.solid("LEADER", [[q[0] - .5, q[1] - 2], [q[0] + .7, q[1] - 2], [q[0], q[1] - .4], [q[0], q[1] - .4]]));
        }
      });
      PL.fits.forEach(f => {
        if (f.ch < c0 - 1e-6 || f.ch > c1 + 1e-6) return;
        const r = PL.pipePt(f.ch), q = T(r.p), ang = Math.atan2(r.u[1], r.u[0]) * 180 / Math.PI + rotDeg;
        out.push(E.ins("FITTINGS", f.sym, q, 1, f.rot ? ang : 0));
        if (f.branch) { const n = NRM(r.u); out.push(E.line("PIPE-BRANCH", q, T([r.p[0] + n[0] * f.branch, r.p[1] + n[1] * f.branch]))); }
        labels.push([q, chs(f.ch) + "\\P" + f.label]); strip.push([f.ch, f.strip]);
        if (f.jd) out.push(E.ins("JUNCTION-TAG", "JD_TAG", [q[0] + 4, q[1] - 16], .8, 0, { JD: f.jd }), E.line("LEADER", [q[0], q[1] - 1.5], [q[0] + 4, q[1] - 11.6]));
      });
      PL.mch.forEach(m => { if (m.ch >= c0 && m.ch <= c1) strip.push([m.ch, m.label]); });
      labels.sort((a, b) => a[0][0] - b[0][0]);
      const top = Math.max(...road.concat(pp).map(p => T(p)[1])) + 16;
      let lastx = -1e9;
      labels.forEach(([q, lab]) => {
        const ls = lab.split("\\P"), w = Math.max(...ls.map(x => x.length)) * .82 * 2.2 + 5;
        let lx = Math.max(q[0] - 2, lastx); if (lx + w > ox + 398) lx = ox + 398 - w;
        const ty = top + 6 + 3.6 * (ls.length - 1); lastx = lx + w; const byy = ty - 3.6 * (ls.length - 1) - 1.2;
        out.push(...E.mtext("TEXT-LABEL", [lx + 2, ty], 2.2, lab, 0, 1.55), E.line("LEADER", [lx, byy], [lx + w - 4, byy]), E.line("LEADER", [q[0], q[1] + 1.8], [q[0], top - 6]),
          E.line("LEADER", [q[0], top - 6], [lx + 1, byy]), E.solid("LEADER", [[q[0] - .6, q[1] + 3.2], [q[0] + .6, q[1] + 3.2], [q[0], q[1] + 1.4], [q[0], q[1] + 1.4]]));
      });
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
      const items = (k > 1 ? [[c0, `CONT'D FROM\\PPAGE NO:${String(pg - 1).padStart(2, "0")}`]] : []).concat(strip.sort((a, b) => a[0] - b[0])).concat(last ? [] : [[c1, `CONT'D ON\\PPAGE NO:${String(pg + 1).padStart(2, "0")}`]]);
      let lx2 = -99;
      items.forEach(([cc, lab]) => {
        const x = SX(cc), lx = Math.max(x, lx2 + 7.5); lx2 = lx;
        out.push(E.line("CHAINAGE-STRIP", [x, SY], [x, SY + 5]), E.line("CHAINAGE-STRIP", [x, SY + 5], [lx, SY + 9]), E.line("CHAINAGE-STRIP", [lx, SY + 9], [lx, SY + 12]), E.line("CHAINAGE-STRIP", [lx, SY + 12], [lx + 10, SY + 22]));
        lab.split("\\P").forEach((ln, j) => out.push(E.text("CHAINAGE-STRIP", [lx + .8 + 3.2 * j, SY + 12.6 - 3.2 * j], 2.6, ln, 45)));
        if (lab.startsWith("CONT'D FROM")) lx2 += 6;
        if (!lab.startsWith("CONT'D")) out.push(E.line("CHAINAGE-STRIP", [x, SY], [x, SY - 1.5]), E.text("TEXT-CHAINAGE", [lx + 1.1, SY - 22], 2.4, chs(cc, 3), 90));
      });
      out.push(E.text("CHAINAGE-STRIP", [xa, SY - 26], 1.8, "CHAINAGE STRIP - NOT TO SCALE"));
      sheets.push({ code: "PL" + String(k).padStart(2, "0"), E: out, ox, oy });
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
  PD.exportPDF = function (DR) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a3", compress: true });
    DR.sheets.forEach((s, i) => { if (i) doc.addPage("a3", "landscape"); PD.renderPDF(doc, s.E, s.ox, s.oy, DR.plotw, DR.dashes); });
    return doc;
  };
})();
