/* AI reading of scanned DPR (Daily Progress Report) PDFs with Claude (vision), directly from the browser.
   The user's own Anthropic API key is used; it is sent only to api.anthropic.com. */
"use strict";
(function () {
  const PD = window.PD, fc = PD.fc, chs = PD.chs;

  const SYSTEM = `You read scanned NWSDB (National Water Supply & Drainage Board, Sri Lanka) "DAILY PROGRESS REPORT" (DPR) forms for water pipe laying and return the data exactly as written.
Each DPR is normally 2 consecutive A4 pages: page 1 = form (Date, Road Name, Side LHS/RHS, DPR No, Road Chainage from - to, work force, materials, "Pipe & Fittings laying (HDPE/DI)" table), page 2 = sketch of the work with pipe lengths between joints, fittings, tie measurements and town direction arrows. Unused boxes are crossed with a large "Z".
Rules:
- Chainage is written k+mmm.mm (e.g. 0+110.45). When a value is struck out and rewritten, use the rewritten value. Report chainage_from as the LOWER and chainage_to as the HIGHER value.
- Fittings: compute each fitting's chainage from the sketch: start at the nearest written chainage and add/subtract the pipe lengths written between joints. Types: GATE_VALVE, SECTION_VALVE, WASHOUT_VALVE (washout tee/valve, W/O), AIR_VALVE (A/V tee, air valve), REDUCER, FLANGE_ADAPTOR (F/A, flange adaptor), FLOW_METER, BEND (11.25/22.5/45/90 deg), COUPLING, TEE, STUB (PE stub / stub flange), END_CAP. Give a drawing label in capitals, e.g. "250mm Ø DI 22.5° BEND", "300mm Ø GATE VALVE".
- Tie measurements: every arrow from the pipe to a reference line with a distance. reference = "EDGE" if the line is labelled road edge / R.Edge / white line / edge, "CENTRE" if labelled road centre/center/C/L, "SHOULDER" if labelled shoulder edge / presentation line. If the reference line is unlabelled use "EDGE" and say so in notes. Give the chainage of each tie (computed from the joint positions). Ties to trees, posts (T.P, E.P), km posts belong in the fitting label/notes, not in ties.
- Pipes: diameter in mm, material DI / HDPE / PVC / GI, class e.g. "SDR11", "SDR17", "PN16", and laid length in metres.
- Branch DPRs (washout outlet, connection with its own chainage such as "W/O 0+000.00 - 0+006.50") : is_branch=true and parent_chainage = main-line chainage of the tee.
- Culvert / road crossing: give from/to chainage and a label like "E3 TYPE CULVERT".
- Road crossings: whenever the pipe or a branch crosses the road (labelled road crossing, R/C, crossing, cross over, sleeve / casing pipe), record it in road_crossings with its chainage, sleeve, pipe diameter, the angle if drawn and the road width / crossing length if written.
- Junctions: tees, connections to existing lines, branches and junction details (JD) go in junctions with a short description.
- Totals: pipe_length_m = total pipe laid on this DPR as written in the form/table; road_length_m = road length if written. Do not compute them yourself.
- Tables: read every row of the pipe & fittings table (dia, material, class, quantity / length). Legends and symbol keys: record each symbol and its meaning in legend_symbols. Typed or handwritten technical notes (specifications, test pressures, bedding, cover depth, remarks): record them in technical_notes.
- Look at EVERY page. Report every page in "pages" with its kind (dpr_form, dpr_sketch, drawing, table, legend, notes, cover, blank, other), readable (yes / partly / no) and a one-line summary. Pages that are not DPRs still get an entry.
- Accuracy rules - these are the most important:
  * Never invent, guess or "fill in" a value. Copy only what is written, or what follows by simple arithmetic from legible written values (e.g. a fitting chainage from written pipe lengths).
  * Every pipe, fitting, tie and road crossing has "certain": true only if every digit is clearly legible; otherwise "certain": false and add an entry to "unclear".
  * Anything you cannot identify or interpret (an unknown symbol, an ambiguous digit such as 1/7 or 3/8, a reference line you cannot tell, a cut-off value, a crossed-out number with no clear replacement) goes in "unclear" with the page number, the field, exactly what is written, and why it is unclear. Do NOT replace it with a likely value.
  * Give "page" (PDF page number) for every item.
Call the tool record_dprs once with every DPR that appears in the images (a DPR whose pages are cut off at the start or end of the batch: include what is visible and say so in notes).`;

  const TOOL = {
    name: "record_dprs",
    description: "Record the data read from the DPR pages in these images.",
    input_schema: {
      type: "object",
      properties: {
        header: { type: "object", properties: { road_name: { type: "string" }, contract_no: { type: "string" }, contractor: { type: "string" }, client: { type: "string" } } },
        dprs: {
          type: "array",
          items: {
            type: "object",
            properties: {
              page_numbers: { type: "array", items: { type: "integer" } },
              dpr_no: { type: "string" }, date: { type: "string" }, side: { type: "string", description: "RHS or LHS" },
              chainage_from: { type: "string" }, chainage_to: { type: "string" },
              pipes: { type: "array", items: { type: "object", properties: { dia_mm: { type: "number" }, material: { type: "string" }, pipe_class: { type: "string" }, length_m: { type: "number" }, page: { type: "integer" }, certain: { type: "boolean" } }, required: ["dia_mm", "material"] } },
              fittings: { type: "array", items: { type: "object", properties: { chainage: { type: "string" }, type: { type: "string" }, label: { type: "string" }, page: { type: "integer" }, certain: { type: "boolean" } }, required: ["chainage", "type"] } },
              ties: { type: "array", items: { type: "object", properties: { chainage: { type: "string" }, distance_m: { type: "number" }, reference: { type: "string", enum: ["EDGE", "CENTRE", "SHOULDER"] }, page: { type: "integer" }, certain: { type: "boolean" } }, required: ["chainage", "distance_m", "reference"] } },
              culvert: { type: "object", properties: { from: { type: "string" }, to: { type: "string" }, label: { type: "string" }, page: { type: "integer" } } },
              road_crossings: { type: "array", items: { type: "object", properties: { chainage: { type: "string" }, sleeve: { type: "string" }, pipe_dia_mm: { type: "number" }, angle_deg: { type: "number" }, road_width_m: { type: "number" }, label: { type: "string" }, page: { type: "integer" }, certain: { type: "boolean" } }, required: ["chainage"] } },
              junctions: { type: "array", items: { type: "object", properties: { chainage: { type: "string" }, description: { type: "string" }, page: { type: "integer" } }, required: ["chainage", "description"] } },
              pipe_length_m: { type: "number" }, road_length_m: { type: "number" }, road_width_m: { type: "number" },
              unclear: { type: "array", items: { type: "object", properties: { page: { type: "integer" }, field: { type: "string" }, written: { type: "string" }, reason: { type: "string" } }, required: ["field", "reason"] } },
              is_branch: { type: "boolean" }, parent_chainage: { type: "string" }, branch_length_m: { type: "number" },
              work_summary: { type: "string" }, notes: { type: "string" },
              confidence: { type: "string", enum: ["high", "medium", "low"] },
            },
            required: ["chainage_from", "chainage_to", "confidence"],
          },
        },
        pages: { type: "array", items: { type: "object", properties: { page: { type: "integer" }, kind: { type: "string", enum: ["dpr_form", "dpr_sketch", "drawing", "table", "legend", "notes", "cover", "blank", "other"] }, readable: { type: "string", enum: ["yes", "partly", "no"] }, summary: { type: "string" } }, required: ["page", "kind", "readable"] } },
        legend_symbols: { type: "array", items: { type: "object", properties: { symbol: { type: "string" }, meaning: { type: "string" }, page: { type: "integer" } } } },
        technical_notes: { type: "array", items: { type: "object", properties: { text: { type: "string" }, page: { type: "integer" } } } },
        unclear: { type: "array", items: { type: "object", properties: { page: { type: "integer" }, field: { type: "string" }, written: { type: "string" }, reason: { type: "string" } }, required: ["field", "reason"] } },
      },
      required: ["dprs", "pages"],
    },
  };

  /* ---------------------------------------------------------------- PDF -> page images */
  PD.pdfToImages = async function (file, onProgress, maxW = 1100) {
    if (!window.pdfjsLib) throw new Error("PDF library not loaded");
    // the worker script is also loaded as a normal script (window.pdfjsWorker), so pdf.js can run without a Worker
    pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    const out = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const v0 = page.getViewport({ scale: 1 });
      const sc = Math.min(maxW / v0.width, 2.5);
      const v = page.getViewport({ scale: sc });
      const c = document.createElement("canvas"); c.width = Math.round(v.width); c.height = Math.round(v.height);
      const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: v }).promise;
      const blob = await new Promise(res => c.toBlob(res, "image/jpeg", 0.75));
      out.push({ b64: c.toDataURL("image/jpeg", 0.72).split(",")[1], blob });
      page.cleanup();
      onProgress && onProgress(i, pdf.numPages);
    }
    return out;
  };

  /* ---------------------------------------------------------------- Claude call */
  async function callClaude({ apiKey, model, images, firstPage, signal }) {
    const content = [];
    images.forEach((im, i) => {
      content.push({ type: "text", text: `PDF page ${firstPage + i}:` });
      content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: im.b64 } });
    });
    content.push({ type: "text", text: `These are pages ${firstPage}-${firstPage + images.length - 1} of a DPR file. Look at every page, read every DPR and call record_dprs.` });
    const body = { model, max_tokens: 16000, system: SYSTEM, tools: [TOOL], tool_choice: { type: "tool", name: "record_dprs" }, messages: [{ role: "user", content }] };
    for (let attempt = 0; attempt < 5; attempt++) {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", signal,
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json", "anthropic-dangerous-direct-browser-access": "true" },
        body: JSON.stringify(body),
      });
      if (r.ok) {
        const j = await r.json();
        const tu = (j.content || []).find(b => b.type === "tool_use");
        if (!tu) throw new Error("No structured answer returned");
        return tu.input;
      }
      const txt = await r.text();
      if ([429, 500, 502, 503, 529].includes(r.status)) { await new Promise(res => setTimeout(res, 4000 * (attempt + 1))); continue; }
      let msg = txt; try { msg = JSON.parse(txt).error.message; } catch (e) { /* keep text */ }
      throw new Error(`API ${r.status}: ${msg}`);
    }
    throw new Error("API busy - please try again later");
  }


  /* ---------------------------------------------------------------- Claude account backend (page hosted on claude.ai) */
  const JSON_SHAPE = `Reply with ONLY one JSON object, no other text, in this shape:
{"header":{"road_name":"","contract_no":"","contractor":"","client":""},
 "pages":[{"page":1,"kind":"dpr_form","readable":"yes","summary":"DPR 12 form, 0+110.10-0+121.95"}],
 "dprs":[{"page_numbers":[1,2],"dpr_no":"","date":"","side":"RHS","chainage_from":"0+110.10","chainage_to":"0+121.95",
   "pipes":[{"dia_mm":250,"material":"DI","pipe_class":"","length_m":11.5,"page":1,"certain":true}],
   "fittings":[{"chainage":"0+117.95","type":"BEND","label":"250mm Ø DI 45° BEND","page":2,"certain":true}],
   "ties":[{"chainage":"0+121.95","distance_m":4.2,"reference":"EDGE","page":2,"certain":true}],
   "road_crossings":[{"chainage":"0+120.00","sleeve":"","pipe_dia_mm":90,"angle_deg":90,"road_width_m":7.2,"label":"ROAD CROSSING","page":2,"certain":true}],
   "junctions":[{"chainage":"0+117.95","description":"90mm tee to existing line","page":2}],
   "culvert":null,"is_branch":false,"parent_chainage":"","branch_length_m":0,
   "pipe_length_m":11.85,"road_length_m":null,"road_width_m":null,
   "unclear":[{"page":2,"field":"tie at 0+118","written":"4.? m","reason":"second digit smudged"}],
   "work_summary":"","notes":"","confidence":"high"}],
 "legend_symbols":[{"symbol":"half-black circle","meaning":"washout valve","page":3}],
 "technical_notes":[{"text":"Pipes tested at 10 bar","page":1}],
 "unclear":[]}`;
  async function callClaudeAccount({ sample, tier, images, firstPage, signal }) {
    const prompt = SYSTEM + "\n\n" + `The ${images.length} attached images are PDF pages ${firstPage}-${firstPage + images.length - 1} of a DPR file, in order (image 1 = page ${firstPage}). Read every DPR in them.\n\n` + JSON_SHAPE;
    try {
      return await sample.json(prompt, { images: images.map(im => im.blob), modelTier: tier, signal, cache: false });
    } catch (e) {
      const m = { not_granted: "Claude access was not allowed for this page", rate_limited: "Your Claude usage limit was reached - try again later", sampling_disabled: "Claude is not available for this account",
        images_unavailable: "This view cannot send images to Claude", invalid_json: "Claude's answer could not be read", upstream_error: "Connection problem" };
      const err = new Error(m[e.code] || e.message || String(e.code)); err.code = e.code; if (e.code === "cancelled") err.name = "AbortError"; throw err;
    }
  }

  /* ---------------------------------------------------------------- read whole PDF */
  PD.readDPRs = async function ({ file, images, onlyPages, apiKey, model, sample, tier = "default", pagesPerBatch = 8, parallel = 3, onStatus, signal }) {
    if (sample) {
      const lim = await sample.limits().catch(() => null);
      const maxN = lim && lim.images ? lim.images.maxCount : 0;
      if (!maxN) throw new Error("This view cannot send images to Claude");
      pagesPerBatch = Math.max(2, Math.min(pagesPerBatch, maxN - (maxN % 2)));
      parallel = 2;
    }
    onStatus({ phase: "render", done: 0, total: 0 });
    const imgs = images || await PD.pdfToImages(file, (i, n) => onStatus({ phase: "render", done: i, total: n }));
    const batches = [];
    if (onlyPages && onlyPages.length) { // re-read only these pages (consecutive runs, split to the batch size)
      const ps = [...new Set(onlyPages)].sort((a, b) => a - b); let run = [];
      const flush = () => { for (let i = 0; i < run.length; i += pagesPerBatch) { const r = run.slice(i, i + pagesPerBatch); batches.push({ first: r[0], images: r.map(p => imgs[p - 1]) }); } run = []; };
      ps.forEach(p => { if (run.length && p !== run[run.length - 1] + 1) flush(); if (p >= 1 && p <= imgs.length) run.push(p); }); flush();
    } else for (let i = 0; i < imgs.length; i += pagesPerBatch) batches.push({ first: i + 1, images: imgs.slice(i, i + pagesPerBatch) });
    const failedPages = [];
    const results = new Array(batches.length); let done = 0; const errors = [];
    let next = 0;
    async function worker() {
      while (next < batches.length) {
        if (signal && signal.aborted) return;
        const k = next++; const b = batches[k];
        try { results[k] = sample ? await callClaudeAccount({ sample, tier, images: b.images, firstPage: b.first, signal }) : await callClaude({ apiKey, model, images: b.images, firstPage: b.first, signal }); }
        catch (e) {
          if (e.name === "AbortError") return;
          errors.push(`pages ${b.first}-${b.first + b.images.length - 1}: ${e.message}`); results[k] = { dprs: [] };
          for (let p = b.first; p < b.first + b.images.length; p++) failedPages.push(p);
          if (["not_granted", "sampling_disabled", "rate_limited", "images_unavailable"].includes(e.code)) { next = batches.length; }
        }
        done++; onStatus({ phase: "read", done, total: batches.length, errors });
      }
    }
    await Promise.all(Array.from({ length: Math.min(parallel, batches.length) }, worker));
    const dprs = [], header = {}, pages = [], legend = [], notes = [], unclear = [];
    results.forEach(r => {
      if (!r) return;
      Object.entries(r.header || {}).forEach(([k, v]) => { if (v && !header[k]) header[k] = v; });
      (r.dprs || []).forEach(d => dprs.push(d));
      (r.pages || []).forEach(p => pages.push(p)); (r.legend_symbols || []).forEach(x => legend.push(x));
      (r.technical_notes || []).forEach(x => notes.push(x)); (r.unclear || []).forEach(x => unclear.push(x));
    });
    batches.forEach((b, k) => { if (!results[k]) for (let p = b.first; p < b.first + b.images.length; p++) failedPages.push(p); });
    return { dprs: dedupe(dprs), header, errors, pages: imgs.length, pageInfo: pages, legend, notes, unclear, failedPages: [...new Set(failedPages)].sort((a, b) => a - b), images: imgs, readPages: batches.flatMap(b => b.images.map((_, i) => b.first + i)) };
  };
  PD.dedupeDPRs = d => dedupe(d);
  function dedupe(dprs) {
    // a DPR split across two batches can be reported twice: keep the more complete record
    const key = d => `${(d.dpr_no || "").replace(/\s/g, "")}|${fc(d.chainage_from)}|${fc(d.chainage_to)}`;
    const m = new Map();
    dprs.forEach(d => {
      const k = key(d), o = m.get(k);
      const score = x => (x.fittings || []).length + (x.ties || []).length + (x.pipes || []).length + (x.date ? 1 : 0);
      if (!o || score(d) > score(o)) m.set(k, d);
    });
    return [...m.values()];
  }

  /* ---------------------------------------------------------------- DPR records -> project data */
  PD.dprsToProject = function (read, base) {
    const D = base; const warn = [];
    const main = [], branch = [];
    read.dprs.forEach(d => {
      const a = fc(d.chainage_from), b = fc(d.chainage_to);
      if (!isFinite(a) || !isFinite(b)) { warn.push(`DPR ${d.dpr_no || "?"} (pages ${(d.page_numbers || []).join(",")}): chainage not readable - skipped`); return; }
      d._a = Math.min(a, b); d._b = Math.max(a, b);
      (d.is_branch ? branch : main).push(d);
    });
    main.sort((x, y) => x._a - y._a);
    // pipe segments: each DPR range with its main pipe (longest length), merged when the pipe is the same
    const segs = [];
    main.forEach(d => {
      if (d._b - d._a < 0.01) return;
      const p = (d.pipes || []).filter(x => x.dia_mm).sort((x, y) => (y.length_m || 0) - (x.length_m || 0))[0] || segs.length && { dia_mm: segs[segs.length - 1].dia, material: segs[segs.length - 1].material, pipe_class: segs[segs.length - 1].suffix } || { dia_mm: 0, material: "DI" };
      const dia = Math.round(p.dia_mm), mat = String(p.material || "DI").toUpperCase().replace("PE", "HDPE").replace("HDHDPE", "HDPE"), suf = String(p.pipe_class || "").toUpperCase().replace(/\s/g, "");
      const last = segs[segs.length - 1];
      if (last && last.dia === dia && last.material === mat && last.suffix === suf && Math.abs(fc(last.to) - d._a) < 1.0) last.to = chs(Math.max(fc(last.to), d._b));
      else segs.push({ from: chs(d._a), to: chs(d._b), dia, material: mat, suffix: suf, style: "continuous", label: "" });
    });
    // close small gaps between consecutive segments so the pipe is continuous (gaps reported)
    for (let i = 1; i < segs.length; i++) {
      const g = fc(segs[i].from) - fc(segs[i - 1].to);
      if (Math.abs(g) > 0.01) { warn.push(`Chainage ${g > 0 ? "gap" : "overlap"} ${chs(fc(segs[i - 1].to))} - ${chs(fc(segs[i].from))}`); segs[i].from = segs[i - 1].to; }
    }
    // same pipe size in a second class (e.g. SDR11 -> SDR17) is drawn dash-dot so the two can be told apart
    const firstClass = {};
    segs.forEach(s => { const id = `${s.dia}${s.material}`; if (!(id in firstClass)) firstClass[id] = s.suffix; s.style = firstClass[id] === s.suffix ? "continuous" : "dashdot"; });
    const mch = [];
    for (let i = 1; i < segs.length; i++) mch.push({ ch: segs[i].from, label: `${segs[i - 1].dia} ${segs[i - 1].material}${segs[i - 1].suffix ? " " + segs[i - 1].suffix : ""} / ${segs[i].dia} ${segs[i].material}${segs[i].suffix ? " " + segs[i].suffix : ""}` });
    // fittings, ties, culverts
    const fits = [], ties = [], culv = [], reg = [], crossings = [], juncs = [];
    main.forEach(d => {
      (d.fittings || []).forEach(f => {
        const c = fc(f.chainage); if (!isFinite(c)) return;
        const ty = PD.fittingType(f.type); const lab = (f.label || PD.FITTING_TYPES[ty].name).toUpperCase().replace(/Ø/g, "%%c").replace(/°/g, "%%d");
        fits.push({ ch: chs(c), symbol: ty, label: lab, strip: lab.split("\\P")[0], page: f.page || (d.page_numbers || [])[0] || "", ...(f.certain === false ? { review: "AI not sure" } : {}) });
      });
      (d.ties || []).forEach(t => {
        const c = fc(t.chainage); if (!isFinite(c) || !isFinite(t.distance_m)) return;
        const bad = t.distance_m < 0 || t.distance_m > 30 ? "distance outside 0-30 m" : t.certain === false ? "AI not sure" : "";
        ties.push({ ch: +c.toFixed(3), dist: t.distance_m, ref: t.reference === "CENTRE" ? "C" : t.reference === "SHOULDER" ? "S" : "E", page: t.page || (d.page_numbers || [])[1] || "", ...(bad ? { review: bad } : {}) });
      });
      (d.road_crossings || []).forEach(rc => {
        const c = fc(rc.chainage); if (!isFinite(c)) return;
        crossings.push({ ch: chs(c), angle: rc.angle_deg || 90, sleeve: (rc.sleeve || "").toUpperCase(), dia: rc.pipe_dia_mm || "", label: (rc.label || "ROAD CROSSING").toUpperCase(), jd: "", page: rc.page || "", road_width_m: rc.road_width_m || "", ...(rc.certain === false ? { review: "AI not sure" } : {}) });
      });
      (d.junctions || []).forEach(j => { const c = fc(j.chainage); if (isFinite(c)) juncs.push({ ch: c, description: j.description || "", page: j.page || "" }); });
      if (d.culvert && d.culvert.from) culv.push({ from: d.culvert.from, to: d.culvert.to || d.culvert.from, label: (d.culvert.label || "CULVERT CROSSING").toUpperCase() });
      reg.push({ dpr: d.dpr_no || "", date: d.date || "", side: d.side || "", from: chs(d._a), to: chs(d._b), work: d.work_summary || (d.pipes || []).map(p => `${p.dia_mm} ${p.material} ${p.length_m || ""}m`).join(", ") });
      if (d.confidence === "low") warn.push(`DPR ${d.dpr_no || "?"} ${chs(d._a)}-${chs(d._b)}: low confidence - check. ${d.notes || ""}`);
    });
    branch.forEach(d => {
      const pc = fc(d.parent_chainage);
      const len = d.branch_length_m || (d._b - d._a);
      const f = fits.filter(x => isFinite(pc) && Math.abs(fc(x.ch) - pc) < 1.0).sort((x, y) => Math.abs(fc(x.ch) - pc) - Math.abs(fc(y.ch) - pc))[0];
      if (f) f.branch_m = +len.toFixed(2);
      else if (isFinite(pc)) fits.push({ ch: chs(pc), symbol: "WASHOUT_VALVE", label: (d.work_summary || "WASHOUT / BRANCH").toUpperCase(), strip: "WASHOUT VALVE", branch_m: +len.toFixed(2) });
      reg.push({ dpr: d.dpr_no || "", date: d.date || "", side: (d.side || "") + " BRANCH", from: d.parent_chainage || chs(d._a), to: d.parent_chainage || chs(d._b), work: d.work_summary || "", main: false });
    });
    fits.sort((x, y) => fc(x.ch) - fc(y.ch));
    // JD tags for valves / tees / washouts / material changes
    let jd = 0;
    fits.forEach(f => { if (["GATE_VALVE", "SECTION_VALVE", "WASHOUT_VALVE", "TEE", "FLOW_METER"].includes(f.symbol) || f.branch_m) f.jd = "JD " + (++jd); });
    // junctions described in the DPRs: attach to the JD of a fitting at the same place, otherwise a new JD
    const tpl = t => /flow/i.test(t) ? "FLOWMETER" : /reduc/i.test(t) ? "REDTEE" : /cross/i.test(t) ? "CROSSING" : /end|stub|cap/i.test(t) ? "TEE_END" : "TEE_VALVE";
    const jrec = [];
    juncs.forEach(j => {
      const f = fits.find(x => x.jd && Math.abs(fc(x.ch) - j.ch) < 1.5);
      const tag = f ? f.jd : "JD " + (++jd);
      if (!jrec.some(r => r.jd === tag)) jrec.push({ jd: tag, ch: chs(j.ch), template: tpl(j.description), note: j.description.toUpperCase().slice(0, 60) });
    });
    crossings.forEach(c => { const j = jrec.find(r => r.template === "CROSSING" && Math.abs(fc(r.ch) - fc(c.ch)) < 2); if (j) c.jd = j.jd; });
    D.segments = segs; D.fittings = fits; D.ties = ties.sort((a, b) => a.ch - b.ch); D.culverts = culv; D.material_changes = mch; D.dpr_register = reg;
    D.crossings = crossings; D.junctions = jrec;
    if (segs.length) D.alignment.start_chainage = segs[0].from;
    const H = read.header || {}, P = D.project;
    if (H.road_name && !P.road_name) { P.road_name = H.road_name.toUpperCase(); if (!P.zone) P.zone = P.road_name; }
    if (H.contract_no && !P.contract) P.contract = H.contract_no;
    if (H.contractor && !P.contractor) P.contractor = H.contractor;
    D.dpr_report = PD.analyseDPR(read, D, main, branch, warn);
    return { data: D, warn, nMain: main.length, nBranch: branch.length };
  };

  /* ---------------------------------------------------------------- DPR analysis report: every page, totals, cross-checks, items to check */
  PD.analyseDPR = function (read, D, main, branch, warn) {
    const N = read.pages, issues = [], pg = {};
    const add = (level, page, text) => issues.push({ level, page: page || "", text });
    for (let p = 1; p <= N; p++) pg[p] = { page: p, kind: "", readable: "", summary: "", status: "not reported" };
    (read.pageInfo || []).forEach(x => { if (pg[x.page]) Object.assign(pg[x.page], { kind: x.kind, readable: x.readable, summary: x.summary || "", status: x.readable === "no" ? "unreadable" : x.readable === "partly" ? "partly" : "read" }); });
    main.concat(branch).forEach(d => (d.page_numbers || []).forEach(p => { if (pg[p]) { pg[p].dpr = d.dpr_no || "?"; if (pg[p].status === "not reported") pg[p].status = "read"; } }));
    (read.failedPages || []).forEach(p => { if (pg[p]) pg[p].status = "failed"; });
    Object.values(pg).forEach(x => {
      if (x.status === "failed") add("error", x.page, "Page not read (AI request failed) – use “Re-read problem pages”.");
      else if (x.status === "unreadable") add("error", x.page, "Page could not be read: " + (x.summary || "unreadable"));
      else if (x.status === "partly") add("check", x.page, "Page only partly readable: " + (x.summary || ""));
      else if (x.status === "not reported" && (read.readPages || []).includes(x.page)) add("check", x.page, "No information was reported for this page – check it.");
    });
    // what the AI could not identify
    main.concat(branch).forEach(d => (d.unclear || []).forEach(u => add("unclear", u.page || (d.page_numbers || [])[0], `DPR ${d.dpr_no || "?"} – ${u.field}${u.written ? ": “" + u.written + "”" : ""} – ${u.reason}`)));
    (read.unclear || []).forEach(u => add("unclear", u.page, `${u.field}${u.written ? ": “" + u.written + "”" : ""} – ${u.reason}`));
    main.concat(branch).forEach(d => { if (d.confidence === "low") add("check", (d.page_numbers || [])[0], `DPR ${d.dpr_no || "?"} ${chs(d._a)}–${chs(d._b)} read with low confidence. ${d.notes || ""}`); });
    // cross-checks (computed, not AI)
    main.forEach(d => {
      const span = d._b - d._a, stated = isFinite(d.pipe_length_m) && d.pipe_length_m > 0 ? d.pipe_length_m : (d.pipes || []).reduce((t, p) => t + (p.length_m || 0), 0);
      if (stated > 0 && span > 0 && Math.abs(stated - span) > Math.max(0.5, span * .03))
        add("check", (d.page_numbers || [])[0], `DPR ${d.dpr_no || "?"}: pipe length written ${stated.toFixed(2)} m but chainage ${chs(d._a)}–${chs(d._b)} = ${span.toFixed(2)} m (difference ${(stated - span).toFixed(2)} m).`);
      (d.fittings || []).forEach(f => { const c = fc(f.chainage); if (isFinite(c) && (c < d._a - 1 || c > d._b + 1)) add("check", f.page || (d.page_numbers || [])[0], `DPR ${d.dpr_no || "?"}: fitting ${f.type} at ${chs(c)} is outside the DPR chainage ${chs(d._a)}–${chs(d._b)}.`); });
      if (!d.dpr_no || !d.date) add("info", (d.page_numbers || [])[0], `DPR ${chs(d._a)}–${chs(d._b)}: ${!d.dpr_no ? "DPR number" : "date"} not found.`);
    });
    const tsorted = D.ties.slice().sort((a, b) => a.ch - b.ch);
    for (let i = 1; i < tsorted.length; i++) { const a = tsorted[i - 1], b = tsorted[i]; if (a.ref === b.ref && b.ch - a.ch < 10 && Math.abs(b.dist - a.dist) > 4) add("check", b.page, `Tie jumps from ${a.dist} m (${chs(a.ch)}) to ${b.dist} m (${chs(b.ch)}) within ${(b.ch - a.ch).toFixed(1)} m – check the reading.`); }
    for (let i = 1; i < D.segments.length; i++) {
      const s0 = D.segments[i - 1], s1 = D.segments[i], c = fc(s1.from);
      if (s0.dia !== s1.dia && !D.fittings.some(f => /REDUCER|TEE/.test(f.symbol) && Math.abs(fc(f.ch) - c) < 3)) add("check", "", `Pipe changes ${s0.dia} → ${s1.dia} mm at ${s1.from} but no reducer / tee was read there.`);
    }
    D.fittings.filter(f => f.review).forEach(f => issues.push({ level: "check", page: f.page || "", ref: { k: "fittings", ch: f.ch }, text: `Fitting ${f.symbol} at ${f.ch} (“${f.label}”) – ${f.review}. Not drawn until confirmed.` }));
    D.ties.filter(t => t.review).forEach(t => issues.push({ level: "check", page: t.page || "", ref: { k: "ties", ch: t.ch }, text: `Tie ${t.dist} m from ${t.ref} at ${chs(t.ch)} – ${t.review}. Not drawn until confirmed.` }));
    (D.crossings || []).filter(c => c.review).forEach(c => issues.push({ level: "check", page: c.page || "", ref: { k: "crossings", ch: c.ch }, text: `Road crossing at ${c.ch} – ${c.review}. Not drawn until confirmed.` }));
    warn.forEach(w => add("check", "", w));
    // totals
    const byPipe = {};
    D.segments.forEach(sg => { const k = `${sg.dia}mm ${sg.material}${sg.suffix ? " " + sg.suffix : ""}`; byPipe[k] = (byPipe[k] || 0) + fc(sg.to) - fc(sg.from); });
    const a0 = main.length ? Math.min(...main.map(d => d._a)) : NaN, b0 = main.length ? Math.max(...main.map(d => d._b)) : NaN;
    const stated = main.reduce((t, d) => t + (isFinite(d.pipe_length_m) && d.pipe_length_m > 0 ? d.pipe_length_m : (d.pipes || []).reduce((u, p) => u + (p.length_m || 0), 0)), 0);
    const roadW = main.map(d => d.road_width_m).filter(x => x > 0);
    const fitCount = {}; D.fittings.forEach(f => { fitCount[f.symbol] = (fitCount[f.symbol] || 0) + 1; });
    const summary = {
      pages: N, pagesRead: Object.values(pg).filter(x => x.status === "read" || x.status === "partly").length, dprs: main.length, branches: branch.length,
      chainage: main.length ? `${chs(a0)} – ${chs(b0)}` : "-", roadLength: isFinite(b0) ? +(b0 - a0).toFixed(2) : 0,
      pipeLength: +Object.values(byPipe).reduce((t, v) => t + v, 0).toFixed(2), statedPipeLength: +stated.toFixed(2), byPipe,
      branchLength: +branch.reduce((t, d) => t + (d.branch_length_m || (d._b - d._a) || 0), 0).toFixed(2),
      roadWidth: roadW.length ? `${Math.min(...roadW)} – ${Math.max(...roadW)} m` : "not written",
      fittings: fitCount, ties: D.ties.length, crossings: (D.crossings || []).length, culverts: D.culverts.length, junctions: (D.junctions || []).length,
    };
    const order = { error: 0, unclear: 1, check: 2, info: 3 };
    issues.sort((a, b) => order[a.level] - order[b.level] || (+a.page || 1e9) - (+b.page || 1e9));
    return { file: read.file || "", read_at: new Date().toISOString().slice(0, 16).replace("T", " "), summary, pages: Object.values(pg), issues, legend: read.legend || [], notes: read.notes || [] };
  };
})();
