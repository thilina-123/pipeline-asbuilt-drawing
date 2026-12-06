/* UI: upload -> map -> pick start -> DPR entry -> live pipeline -> DXF / PDF */
"use strict";
(function () {
  const PD = window.PD, fc = PD.fc, chs = PD.chs;
  const $ = id => document.getElementById(id);

  const S = {
    layers: [], proj: null, start: null, // start: {li, s, forward}
    data: blankData(), result: null, drawing: null, picking: false,
  };
  function blankData() {
    return {
      project: { project: "GREATER MONARAGALA WATER SUPPLY PROJECT", zone: "", road_name: "", contract: "", client: "NATIONAL WATER SUPPLY\\PAND DRAINAGE BOARD",
        contractor: "", contractor_address: "", contractor_logo_text: "", project_manager: "", prepared_by: "", date: today(), status: "AS BUILT",
        drawing_prefix: "XXX/2021/01-ASB", keyplan_title: "KEY PLAN", side_title: "", towards_start: "", towards_end: "" },
      alignment: { start_chainage: "0+000.00", side: "AUTO", sheet_length_m: 270, plan_scale: 1000, default_offset_m: 1.5 },
      segments: [], fittings: [], ties: [], culverts: [], material_changes: [], dpr_register: [], custom_symbols: [], annotations: [],
      notes: ["ROAD ALIGNMENT FROM SHAPEFILE.", "PIPE LOCATED FROM DPR TIE MEASUREMENTS. PIPE WIDTH SHOWN LESS THAN ROAD WIDTH."],
    };
  }
  function today() { const d = new Date(); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`; }

  /* ------------------------------------------------------------ map */
  const map = L.map("map", { zoomControl: true, preferCanvas: true }).setView([7.5, 80.7], 8);
  const osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 21, maxNativeZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
  const sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 21, maxNativeZoom: 19, attribution: "Esri World Imagery" });
  const layerCtl = L.control.layers({ "Street map": osm, "Satellite": sat }).addTo(map);
  let tileErr = 0;
  [osm, sat].forEach(t => t.on && t.on("tileerror", () => { if (++tileErr > 3) $("nobase").hidden = false; }));
  L.control.scale({ imperial: false }).addTo(map);
  const gRoad = L.layerGroup().addTo(map), gPipe = L.layerGroup().addTo(map), gStart = L.layerGroup().addTo(map);

  /* ------------------------------------------------------------ step 1: shapefile */
  const drop = $("drop");
  ["dragover", "dragenter"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", e => loadShp([...e.dataTransfer.files]));
  $("shpFiles").addEventListener("change", e => loadShp([...e.target.files]));

  async function loadShp(files) {
    try {
      $("layerInfo").textContent = "Reading…";
      const layers = await PD.loadShapefiles(files);
      if (!layers.length) { $("layerInfo").textContent = "No line shapefile found."; return; }
      S.proj = PD.setupProjection(layers);
      S.layers = layers.map(l => ({ ...l, line: new PD.Line(l.joined) }));
      S.start = null; gStart.clearLayers(); gPipe.clearLayers();
      drawRoads();
      $("layerInfo").innerHTML = S.layers.map((l, i) => `<div>● <b>${esc(l.name)}</b> – ${l.line.L.toFixed(1)} m, ${l.parts.length} part(s)${l.noCRS ? " <span class='warn'>no .prj – assumed WGS84</span>" : ""}</div>`).join("") +
        `<div class="muted small">UTM zone ${S.proj.zone}. ${S.layers.length >= 2 ? "Two or more lines → treated as road edges." : "One line → treat as centre line (tick in step 2)."}</div>`;
      if (S.layers.length === 1) $("refCentre").checked = true;
      $("pickStart").disabled = false;
      PD.loadBuiltInBase && PD.loadBuiltInBase();
      if (S.data.alignment && S.data.alignment.start && !S.data.alignment.start_point) autoStartFromEnd(S.data.alignment.start);
      else if (S.data.alignment && S.data.alignment.start_point) restoreStart(S.data.alignment.start_point);
      update();
    } catch (err) { console.error(err); $("layerInfo").textContent = "Could not read the shapefile: " + err.message; }
  }
  function drawRoads() {
    gRoad.clearLayers();
    const all = [];
    S.layers.forEach((l, i) => {
      const ll = l.joined.map(S.proj.toLL); all.push(...ll);
      const isRef = S.start && S.start.li === i;
      L.polyline(ll, { color: isRef ? "#334155" : "#64748b", weight: isRef ? 3 : 2, opacity: .9 }).bindTooltip(l.name).addTo(gRoad)
        .on("click", ev => { if (S.picking) setStartFromLatLng(ev.latlng); });
    });
    if (all.length && !S._fitted) { map.fitBounds(L.latLngBounds(all), { padding: [30, 30] }); S._fitted = true; }
  }

  /* ------------------------------------------------------------ step 2: start point */
  $("pickStart").addEventListener("click", () => {
    S.picking = !S.picking; $("hint").hidden = !S.picking; map.getContainer().classList.toggle("picking", S.picking);
    $("pickStart").classList.toggle("on", S.picking);
  });
  map.on("click", ev => { if (S.picking) setStartFromLatLng(ev.latlng); });
  function setStartFromLatLng(latlng) {
    const m = S.proj.toM([latlng.lat, latlng.lng]);
    let best = null;
    S.layers.forEach((l, i) => { const n = l.line.near(m); if (!best || n.d < best.n.d) best = { i, n }; });
    const l = S.layers[best.i];
    const forward = best.n.s <= l.line.L - best.n.s; // run towards the farther end
    S.start = { li: best.i, s: best.n.s, forward };
    S.picking = false; $("hint").hidden = true; map.getContainer().classList.remove("picking"); $("pickStart").classList.remove("on");
    update();
  }
  function restoreStart(sp) {
    const li = Math.max(0, S.layers.findIndex(l => l.name === sp.line));
    const l = S.layers[li]; if (!l) return;
    const m = S.proj.toM([sp.lat, sp.lng]); const n = l.line.near(m);
    S.start = { li, s: n.s, forward: sp.direction !== "reverse" };
  }
  function autoStartFromEnd(endName) {
    /* used for project JSON files made by the desktop skill: alignment.start = east|west|north|south */
    const side = (S.data.alignment.side || "RHS").toUpperCase();
    let pick = null;
    S.layers.forEach((l, i) => {
      const p = l.joined, a = p[0], b = p[p.length - 1];
      const firstIsEnd = { east: a[0] >= b[0], west: a[0] <= b[0], north: a[1] >= b[1], south: a[1] <= b[1], first: true, last: false }[endName];
      const forward = firstIsEnd !== false;
      const dl = forward ? l.line : l.line.reversed();
      const sideOfOthers = othersSide(dl, i, dl.L / 2);
      // pipe-side edge = the line whose other edge lies on the opposite side
      const isPipeEdge = S.layers.length < 2 || (side === "RHS" ? sideOfOthers === "L" : sideOfOthers === "R");
      if (isPipeEdge && !pick) pick = { li: i, s: forward ? 0 : 0, forward };
    });
    if (!pick) pick = { li: 0, s: 0, forward: true };
    // s is measured along the *original* line; for reverse direction start = line end
    pick.s = pick.forward ? 0 : S.layers[pick.li].line.L;
    S.start = pick;
    if (S.data.alignment.side && S.data.alignment.side !== "AUTO") $("sideMode").value = S.data.alignment.side.toUpperCase();
  }
  function othersSide(dl, li, d) {
    const r = dl.at(d); let best = null;
    S.layers.forEach((o, j) => { if (j === li) return; const n = o.line.near(r.p); if (!best || n.d < best.d) best = { d: n.d, q: n.q }; });
    if (!best) return null;
    const v = [best.q[0] - r.p[0], best.q[1] - r.p[1]], ln = PD.leftN(r.u);
    return v[0] * ln[0] + v[1] * ln[1] > 0 ? "L" : "R";
  }
  $("flipDir").addEventListener("click", () => { if (S.start) { S.start.forward = !S.start.forward; update(); } });
  ["startCh", "sideMode", "refCentre", "halfWidth"].forEach(id => $(id).addEventListener("change", () => {
    S.data.alignment.start_chainage = $("startCh").value; S.data.alignment.side = $("sideMode").value; update();
  }));

  /* ------------------------------------------------------------ step 3: tables */
  const FT_OPTS = Object.keys(PD.FITTING_TYPES);
  const TABLES = {
    segments: { el: "tab-segments", cols: [["from", "From ch"], ["to", "To ch"], ["dia", "Dia mm", "number"], ["material", "Material", ["DI", "HDPE", "PVC", "GI"]], ["suffix", "SDR / class"], ["style", "Line", ["continuous", "dashdot", "dashed"]], ["label", "Label (optional)"]],
      blank: () => ({ from: "", to: "", dia: 250, material: "DI", suffix: "", style: "continuous", label: "" }) },
    fittings: { el: "tab-fittings", cols: [["ch", "Chainage"], ["symbol", "Type", FT_OPTS], ["label", "Label (\\P = new line)"], ["strip", "Strip text"], ["jd", "JD tag"], ["branch_m", "Branch m", "number"]],
      blank: () => ({ ch: "", symbol: "GATE_VALVE", label: "", strip: "", jd: "", branch_m: "" }) },
    ties: { el: "tiesTable", cols: [["ch", "Chainage"], ["dist", "Distance m", "number"], ["ref", "From (E edge / C centre / S shoulder)", ["E", "C", "S"]]], blank: () => ({ ch: "", dist: "", ref: "E" }) },
    culverts: { el: "tab-culverts", cols: [["from", "From ch"], ["to", "To ch"], ["label", "Label"]], blank: () => ({ from: "", to: "", label: "CULVERT CROSSING" }) },
    dpr_register: { el: "tab-register", cols: [["dpr", "DPR"], ["date", "Date"], ["side", "Side"], ["from", "From"], ["to", "To"], ["work", "Work done"]], blank: () => ({ dpr: "", date: "", side: "RHS", from: "", to: "", work: "" }) },
  };
  function renderTable(key) {
    const T = TABLES[key], rows = S.data[key] = S.data[key] || [], host = $(T.el);
    const keep = key === "ties" ? null : host;
    let h = `<div class="tblwrap"><table class="ed"><thead><tr>${T.cols.map(c => `<th>${c[1]}</th>`).join("")}<th></th></tr></thead><tbody>`;
    rows.forEach((r, i) => {
      h += "<tr>" + T.cols.map(([k, , ty]) => {
        const v = r[k] ?? "";
        if (Array.isArray(ty)) return `<td><select data-k="${k}" data-i="${i}">${ty.map(o => `<option ${String(o) === String(v) ? "selected" : ""}>${o}</option>`).join("")}</select></td>`;
        return `<td><input data-k="${k}" data-i="${i}" value="${esc(v)}" ${ty === "number" ? 'type="number" step="any"' : ""}></td>`;
      }).join("") + `<td class="x"><button data-del="${i}" title="Delete">✕</button></td></tr>`;
    });
    h += `</tbody></table></div><button class="btn ghost" data-add="1">+ Add row</button> <span class="muted small">${rows.length} rows</span>`;
    const wrap = document.createElement("div"); wrap.innerHTML = h;
    wrap.querySelectorAll("input,select").forEach(inp => inp.addEventListener("change", () => {
      const r = rows[+inp.dataset.i]; r[inp.dataset.k] = inp.type === "number" ? (inp.value === "" ? "" : +inp.value) : inp.value; update();
    }));
    wrap.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", () => { rows.splice(+b.dataset.del, 1); renderTable(key); update(); }));
    wrap.querySelector("[data-add]").addEventListener("click", () => { rows.push(T.blank()); renderTable(key); });
    host.innerHTML = ""; host.appendChild(wrap);
  }
  function renderProject() {
    const P = S.data.project, keys = [["project", "Project"], ["zone", "Zone / title line 2"], ["road_name", "Road name"], ["contract", "Contract no"], ["client", "Client (\\P = new line)"],
      ["contractor", "Main contractor"], ["contractor_address", "Contractor address"], ["contractor_logo_text", "Contractor logo text"], ["project_manager", "Project manager"],
      ["prepared_by", "Prepared by"], ["date", "Date (YYYY.MM.DD)"], ["status", "Status"], ["drawing_prefix", "Drawing no prefix"], ["keyplan_title", "Key plan title"],
      ["side_title", "Side title (R.H.S)"], ["towards_start", "Town at start end"], ["towards_end", "Town at far end"]];
    const A = S.data.alignment;
    $("tab-project").innerHTML = `<div class="grid2">${keys.map(([k, l]) => `<label>${l}<input data-pk="${k}" value="${esc(P[k] ?? "")}"></label>`).join("")}
      <label>Plan sheet length (m)<input data-ak="sheet_length_m" type="number" value="${A.sheet_length_m ?? 270}"></label>
      <label>Plan scale 1:<input data-ak="plan_scale" type="number" value="${A.plan_scale ?? 1000}"></label>
      <label>Default offset if no ties (m)<input data-ak="default_offset_m" type="number" step="0.1" value="${A.default_offset_m ?? 1.5}"></label>
      <label>Road shoulder width (m) – for ties measured from the shoulder<input data-ak="shoulder_m" type="number" step="0.1" value="${A.shoulder_m ?? 1.0}"></label></div>
      <label class="chk"><input type="checkbox" id="showTies" ${A.show_ties === false ? "" : "checked"}> Show DPR tie measurements (road edge / centre line → pipe) on the plan sheets</label>
      <label>Key plan notes (one per line)<textarea id="notesTa" rows="3">${esc((S.data.notes || []).join("\n"))}</textarea></label>`;
    $("tab-project").querySelectorAll("[data-pk]").forEach(i => i.addEventListener("change", () => { P[i.dataset.pk] = i.value; update(); }));
    $("tab-project").querySelectorAll("[data-ak]").forEach(i => i.addEventListener("change", () => { A[i.dataset.ak] = +i.value; update(); }));
    $("showTies").addEventListener("change", e => { A.show_ties = e.target.checked; update(); });
    $("notesTa").addEventListener("change", e => { S.data.notes = e.target.value.split("\n").filter(Boolean); update(); });
  }
  function renderAll() {
    Object.keys(TABLES).forEach(renderTable); renderProject();
    $("startCh").value = S.data.alignment.start_chainage ?? "0+000.00";
    $("sideMode").value = (S.data.alignment.side || "AUTO").toUpperCase();
  }
  $("tabs").addEventListener("click", e => {
    const t = e.target.dataset.tab; if (!t) return;
    document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
    document.querySelectorAll(".tab").forEach(d => d.classList.toggle("on", d.id === "tab-" + t));
  });
  $("addTiesCsv").addEventListener("click", () => {
    $("tiesCsv").value.split(/\n/).forEach(l => {
      const p = l.split(/[,;\t]/).map(x => x.trim()); if (p.length < 2 || !isFinite(fc(p[0]))) return;
      S.data.ties.push({ ch: p[0], dist: +p[1], ref: (p[2] || "E").toUpperCase()[0] });
    });
    $("tiesCsv").value = ""; renderTable("ties"); update();
  });

  /* quick DPR entry */
  $("addDpr").addEventListener("click", () => {
    const from = fc($("q_from").value); let to = fc($("q_to").value); const len = parseFloat($("q_len").value);
    if (!isFinite(from)) { $("q_from").focus(); $("q_from").style.borderColor = "#b42318"; return; }
    if (!isFinite(to) && isFinite(len)) to = from + len;
    if (!isFinite(to)) { $("q_to").focus(); $("q_to").style.borderColor = "#b42318"; return; }
    $("q_from").style.borderColor = $("q_to").style.borderColor = "";
    const a = Math.min(from, to), b = Math.max(from, to);
    const dia = +$("q_dia").value || 0, mat = $("q_mat").value, suf = $("q_sdr").value.trim().replace(/\s/g, "");
    addSegment(a, b, dia, mat, suf);
    const ref = $("q_ref").value;
    if ($("q_t0").value !== "") S.data.ties.push({ ch: chs(from), dist: +$("q_t0").value, ref });
    if ($("q_t1").value !== "") S.data.ties.push({ ch: chs(to), dist: +$("q_t1").value, ref });
    $("q_fits").value.split("\n").forEach(l => {
      const p = l.split(",").map(x => x.trim()); if (!p[0] || !isFinite(fc(p[0]))) return;
      const ty = PD.fittingType(p[1] || "STUB"); const lab = p.slice(2).join(", ") || PD.FITTING_TYPES[ty].name.toUpperCase();
      S.data.fittings.push({ ch: p[0], symbol: ty, label: lab, strip: lab.split("\\P")[0] });
    });
    S.data.dpr_register.push({ dpr: $("q_dpr").value, date: $("q_date").value, side: $("q_side").value, from: chs(a), to: chs(b), work: $("q_work").value || `${dia} ${mat} ${(b - a).toFixed(2)}m` });
    ["q_dpr", "q_date", "q_from", "q_to", "q_len", "q_t0", "q_t1", "q_fits", "q_work"].forEach(id => $(id).value = "");
    $("q_from").value = chs(b);
    renderAll(); update();
  });
  function addSegment(a, b, dia, mat, suf) {
    const segs = S.data.segments;
    // merge with an adjacent segment of the same pipe
    const same = s => +s.dia === dia && String(s.material).toUpperCase() === mat && String(s.suffix || "").replace(/\s/g, "") === suf;
    const prev = segs.find(s => same(s) && Math.abs(fc(s.to) - a) < .02), next = segs.find(s => same(s) && Math.abs(fc(s.from) - b) < .02);
    if (prev && next && prev !== next) { prev.to = next.to; segs.splice(segs.indexOf(next), 1); }
    else if (prev) prev.to = chs(b);
    else if (next) next.from = chs(a);
    else segs.push({ from: chs(a), to: chs(b), dia, material: mat, suffix: suf, style: "continuous", label: "" });
    segs.sort((x, y) => fc(x.from) - fc(y.from));
    const ms = []; for (let i = 1; i < segs.length; i++) {
      const p = segs[i - 1], q = segs[i];
      if (Math.abs(fc(p.to) - fc(q.from)) < .02 && (p.dia != q.dia || p.material !== q.material || (p.suffix || "") !== (q.suffix || "")))
        ms.push({ ch: q.from, label: `${p.dia} ${p.material}${p.suffix ? " " + p.suffix : ""} / ${q.dia} ${q.material}${q.suffix ? " " + q.suffix : ""}` });
    }
    S.data.material_changes = ms;
  }


  /* ------------------------------------------------------------ step 3: DPR PDF read by AI */
  let dprFile = null, aiAbort = null;
  try { const k = localStorage.getItem("pd_api_key"); if (k) { $("apiKey").value = k; $("rememberKey").checked = true; } const m = localStorage.getItem("pd_model"); if (m) $("aiModel").value = m; } catch (e) { /* storage blocked */ }
  function setDpr(f) { if (!f) return; dprFile = f; $("dprFileInfo").textContent = `${f.name} – ${(f.size / 1048576).toFixed(1)} MB`; refreshAiBtn(); }
  let CL = { sample: null, downloads: null };
  if (window.claude && typeof window.claude.use === "function") {
    window.claude.use("sample").then(fn => { if (fn) { CL.sample = fn; $("claudeMode").hidden = false; ["apiBox", "rememberBox", "apiNote"].forEach(id => $(id).hidden = true); refreshAiBtn(); } }).catch(() => {});
    window.claude.use("downloads").then(d => { CL.downloads = d; }).catch(() => {});
  }
  function refreshAiBtn() {
    const hasKey = !!CL.sample || !!$("apiKey").value.trim();
    $("readDpr").disabled = !(dprFile && hasKey);
    $("aiStatus").innerHTML = !dprFile ? "" : !hasKey ? '<div class="warn">Enter your Anthropic API key to enable “Read DPR with AI” · AI බොත්තම සක්‍රිය වීමට API Key එක ඇතුළත් කරන්න</div>' : (S.layers.length && !S.start ? '<div class="warn">Tip: set the start point on the map (step 2) before reading</div>' : "");
  }
  $("dprFile").addEventListener("change", e => setDpr(e.target.files[0]));
  const dd = $("dprDrop");
  ["dragover", "dragenter"].forEach(ev => dd.addEventListener(ev, e => { e.preventDefault(); dd.classList.add("over"); }));
  ["dragleave", "drop"].forEach(ev => dd.addEventListener(ev, e => { e.preventDefault(); dd.classList.remove("over"); }));
  dd.addEventListener("drop", e => setDpr([...e.dataTransfer.files].find(f => f.name.toLowerCase().endsWith(".pdf"))));
  $("apiKey").addEventListener("input", refreshAiBtn);
  $("stopDpr").addEventListener("click", () => { if (aiAbort) aiAbort.abort(); });
  $("readDpr").addEventListener("click", async () => {
    const apiKey = $("apiKey").value.trim(), model = $("aiModel").value, tier = $("aiTier").value;
    if (!CL.sample) try { if ($("rememberKey").checked) { localStorage.setItem("pd_api_key", apiKey); localStorage.setItem("pd_model", model); } else localStorage.removeItem("pd_api_key"); } catch (e) { /* ignore */ }
    aiAbort = new AbortController(); $("readDpr").disabled = true; $("stopDpr").disabled = false; $("aiProg").hidden = false;
    const bar = $("aiBar"), st = $("aiStatus");
    try {
      const read = await PD.readDPRs({ file: dprFile, apiKey, model, sample: CL.sample, tier, signal: aiAbort.signal, onStatus: s => {
        if (s.phase === "render") { bar.style.width = (s.total ? 30 * s.done / s.total : 0) + "%"; st.textContent = `Preparing pages ${s.done}/${s.total || "…"}`; }
        else { bar.style.width = (30 + 70 * s.done / s.total) + "%"; st.innerHTML = `AI reading: ${s.done}/${s.total} batches` + (s.errors.length ? `<div class="warn">${s.errors.map(esc).join("<br>")}</div>` : ""); }
      } });
      if (aiAbort.signal.aborted) { st.textContent = "Stopped."; return; }
      const res = PD.dprsToProject(read, S.data);
      S.data = res.data; renderAll();
      st.innerHTML = `<div class="ok">✔ ${read.pages} pages read – ${res.nMain} main-line DPRs, ${res.nBranch} branch DPRs, ${S.data.segments.length} pipe segments, ${S.data.fittings.length} fittings, ${S.data.ties.length} tie measurements. Pipe ${S.data.segments.length ? S.data.segments[0].from + " – " + S.data.segments[S.data.segments.length - 1].to : "-"}.</div>` +
        (read.errors.length ? `<div class="warn">${read.errors.map(esc).join("<br>")}</div>` : "") + res.warn.map(w => `<div class="warn">⚠ ${esc(w)}</div>`).join("") +
        `<div class="muted small">The start point you clicked is taken as chainage ${S.data.alignment.start_chainage}. Check step 4 and the map; correct any value in the tables – the drawing updates at once.</div>`;
      update();
    } catch (e) { console.error(e); st.innerHTML = `<div class="warn">${esc(e.message)}</div>`; }
    finally { $("readDpr").disabled = false; $("stopDpr").disabled = true; bar.style.width = "100%"; aiAbort = null; }
  });

  /* ------------------------------------------------------------ build + preview */
  let timer = null;
  function update() { clearTimeout(timer); timer = setTimeout(() => { build(); snap(); }, 150); }
  function build() {
    drawRoads();
    gStart.clearLayers(); gPipe.clearLayers();
    $("flipDir").disabled = !S.start;
    if (!S.layers.length) { setStatus("Upload a road shapefile to begin."); return; }
    if (!S.start) { setStatus("Step 2: click “Click on map to set the start point”, then click on the road."); enableExport(false); return; }
    const l = S.layers[S.start.li];
    const dirLine = S.start.forward ? l.line : l.line.reversed();
    const s0 = S.start.forward ? S.start.s : l.line.L - S.start.s;
    const others = S.layers.filter((_, j) => j !== S.start.li).map(o => o.line);
    const refCentre = $("refCentre").checked;
    let side = $("sideMode").value;
    if (side === "AUTO") { const os = othersSide(dirLine, S.start.li, Math.min(Math.max(s0 + 20, 0), dirLine.L)); side = os === "L" ? "RHS" : os === "R" ? "LHS" : "RHS"; }
    const startCh = fc($("startCh").value) || 0;
    S.data.alignment.start_chainage = chs(startCh); S.data.alignment.side = $("sideMode").value;
    const sp = S.proj.toLL(dirLine.at(s0).p);
    S.data.alignment.start_point = { line: l.name, lat: sp[0], lng: sp[1], direction: S.start.forward ? "forward" : "reverse" };
    // start marker + direction arrow
    const r0 = dirLine.at(s0), r1 = dirLine.at(Math.min(s0 + 40, dirLine.L));
    L.circleMarker(sp, { radius: 7, color: "#b42318", weight: 3, fillColor: "#fff", fillOpacity: 1 }).bindTooltip(`START  ${chs(startCh)}  (${side})`, { permanent: true, direction: "top", offset: [0, -8] }).addTo(gStart);
    L.polyline([S.proj.toLL(r0.p), S.proj.toLL(r1.p)], { color: "#b42318", weight: 2, dashArray: "4 4" }).addTo(gStart);
    const tip = S.proj.toLL(r1.p); L.circleMarker(tip, { radius: 3, color: "#b42318", fillOpacity: 1 }).bindTooltip("direction of increasing chainage").addTo(gStart);
    $("startInfo").innerHTML = `Reference line <b>${esc(l.name)}</b>${refCentre ? " (centre line)" : " (road edge)"} · start at ${s0.toFixed(1)} m from its ${S.start.forward ? "first" : "last"} point · ${(dirLine.L - s0).toFixed(1)} m of road ahead · pipe side <b>${side}</b>`;
    const cfg = { dirLine, s0, startCh, side, refIsEdge: !refCentre && others.length > 0, halfWidth: +$("halfWidth").value || 3.5, others, roadLines: S.layers.map(x => x.joined), data: S.data, toM: ll => S.proj.toM(ll) };
    if (!S.data.segments.length) { setStatus("Step 3: enter DPR measurements (Quick DPR, or the Pipes table), or import a project JSON."); enableExport(false); return; }
    try {
      const PL = PD.buildPipeline(cfg); S.result = PL;
      const COLORS = { DI: "#1d4ed8", HDPE: "#dc2626", PE: "#dc2626", PVC: "#16a34a" };
      PL.segs.forEach(sg => {
        L.polyline(PL.pipePoly(sg.a, sg.b).map(S.proj.toLL), { color: COLORS[sg.mat] || "#7c3aed", weight: 3, opacity: .95, dashArray: sg.style === "dashdot" ? "10 4 2 4" : null })
          .bindTooltip(`${sg.dia}mm ${sg.mat} ${sg.suf}  ${chs(sg.a)} – ${chs(sg.b)}`).addTo(gPipe);
      });
      drawEditables(PL);
      S.drawing = PD.buildDrawing(PL);
      setStatus(PL.info.join("<br>") + `<br>${S.drawing.sheets.length} sheets: ${S.drawing.sheets.map(s => s.code).join(", ")}`);
      $("warnings").innerHTML = PL.warn.map(w => `<div class="warn">⚠ ${esc(w)}</div>`).join("");
      enableExport(true);
    } catch (err) { console.error(err); setStatus("Error: " + err.message); enableExport(false); }
  }
  function symIcon(sym, ang) {
    const map_ = {
      SECTION_VALVE: '<path d="M-8 -5 L0 0 L-8 5Z M8 -5 L0 0 L8 5Z" fill="#000"/>',
      WASHOUT_VALVE: '<line x1="0" y1="0" x2="0" y2="-10" stroke="#000"/><circle cx="0" cy="-16" r="6" fill="#fff" stroke="#000"/><path d="M-6 -16 A6 6 0 0 0 6 -16Z" fill="#000"/>',
      AIR_VALVE: '<line x1="0" y1="0" x2="0" y2="-10" stroke="#000"/><circle cx="0" cy="-16" r="6" fill="#fff" stroke="#000"/>',
      REDUCER: '<path d="M-5 -3 L5 -6 L5 6 L-5 3Z" fill="#000"/>',
      PE_FLANGE_ADAPTOR: '<path d="M-6 5 L6 5 L6 -5 L-2 -5 L-2 -2 L-6 -2Z" fill="#fff" stroke="#000"/>',
      FLOW_METER: '<circle r="6" fill="#fff" stroke="#000"/><line x1="-4" y1="4" x2="4" y2="-4" stroke="#000"/>',
      TEE: '<line x1="0" y1="0" x2="0" y2="-9" stroke="#000" stroke-width="1.5"/><line x1="-5" y1="-9" x2="5" y2="-9" stroke="#000" stroke-width="1.5"/><line x1="-4" y1="-6" x2="-4" y2="6" stroke="#000"/><line x1="4" y1="-6" x2="4" y2="6" stroke="#000"/>',
      JOINT_TICK: '<line x1="-1.5" y1="-6" x2="-1.5" y2="6" stroke="#000" stroke-width="1.5"/><line x1="1.5" y1="-6" x2="1.5" y2="6" stroke="#000" stroke-width="1.5"/>',
      END_CAP: '<rect x="-1" y="-6" width="3" height="12" fill="#000"/>',
      WASHOUT_FILL_CHAMBER: '<rect x="-5" y="-5" width="10" height="10" fill="#fff" stroke="#000"/>',
    };
    const cs = (S.data.custom_symbols || []).find(c => c.key === sym);
    const g = cs ? shapesSvg(cs.shapes, 4.5) : (map_[sym] || map_.JOINT_TICK);
    return L.divIcon({ className: "symicon", iconSize: [24, 24], iconAnchor: [12, 12],
      html: `<svg width="24" height="24" viewBox="-12 -12 24 24"><g transform="rotate(${ang})">${g}</g></svg>` });
  }
  function setStatus(h) { $("status").innerHTML = h; }
  function enableExport(on) { ["dlDxf", "dlPdf", "pvPdf"].forEach(id => $(id).disabled = !on); }


  /* ------------------------------------------------------------ drawing editor + measurement tools */
  const gEdit = L.layerGroup().addTo(map), gMeas = L.layerGroup().addTo(map), gNotes = L.layerGroup().addTo(map);
  S.tool = "select"; let measPts = [];
  const TOOLS = { select: "Select / move symbols", add: "Add symbol", route: "Edit pipeline route", dist: "Measure distance", plen: "Pipeline length", width: "Road width", offset: "Pipe offset" };
  $("tools").innerHTML = Object.entries(TOOLS).map(([k, v]) => `<button data-tool="${k}" title="${v}" class="${k === "select" ? "on" : ""}">${v}</button>`).join("") +
    `<select id="addType" title="Symbol to add"></select>` +
    `<button id="symEdBtn" title="Draw your own symbol and save it as a block">✎ Symbol editor</button>` +
    `<button id="undoBtn" title="Undo (Ctrl+Z)" disabled>↶ Undo</button><button id="redoBtn" title="Redo (Ctrl+Y)" disabled>↷ Redo</button>`;
  $("tools").addEventListener("click", e => { const t = e.target.dataset.tool; if (t) setTool(t); });
  function setTool(t) {
    S.tool = t; measPts = []; gMeas.clearLayers();
    document.querySelectorAll("#tools [data-tool]").forEach(b => b.classList.toggle("on", b.dataset.tool === t));
    $("addType").hidden = t !== "add";
    map.getContainer().classList.toggle("picking", t !== "select");
    const help = { select: "Drag a symbol along the pipe to move it. Click a symbol to edit, rotate or delete it.", add: "Choose the symbol, then click on the pipeline where it goes.",
      route: "Drag the white handles to move the pipeline. Click on the map to add a new route point. Right-click a handle to remove it.", dist: "Click two points.",
      plen: "Click two points on the pipeline.", width: "Click on the road.", offset: "Click on the pipeline." }[t];
    showPanel(`<div class="muted small">${help}</div>`);
    if (S.result) drawEditables(S.result);
  }
  function showPanel(h) { $("toolPanel").innerHTML = h; $("toolPanel").hidden = !h; }
  const PLR = () => S.result;
  function chOf(m) { const PL = PLR(); const n = PL.R.near(m); return n.s - PL.cfg.s0 + PL.cfg.startCh; }
  function fmtLbl(t) { return esc(t).replace(/\\P/g, "<br>").replace(/%%c/g, "Ø").replace(/%%d/g, "°"); }

  function drawEditables(PL) {
    gEdit.clearLayers(); gNotes.clearLayers();
    PL.fits.forEach(f => {
      const r = PL.pipePt(f.ch);
      const rot = f.rotation !== undefined && f.rotation !== "" && f.rotation !== null && isFinite(+f.rotation) ? -(+f.rotation) : (f.rot ? -Math.atan2(r.u[1], r.u[0]) * 180 / Math.PI : 0);
      const mk = L.marker(S.proj.toLL(r.p), { icon: symIcon(f.sym, rot), draggable: S.tool === "select" })
        .bindTooltip(`${chs(f.ch)}<br>${fmtLbl(f.label)}`).addTo(gPipe);
      mk.on("click", () => { if (S.tool === "select") openFitting(f.idx); });
      mk.on("dragend", ev => { const ll = ev.target.getLatLng(); S.data.fittings[f.idx].ch = chs(chOf(S.proj.toM([ll.lat, ll.lng]))); renderTable("fittings"); update(); openFitting(f.idx); });
    });
    if (S.tool === "route") {
      PL.ties.forEach(([c, o], i) => {
        const p = PL.pipePt(c).p;
        const h = L.marker(S.proj.toLL(p), { draggable: true, icon: L.divIcon({ className: "handle", iconSize: [12, 12], iconAnchor: [6, 6], html: "" }) }).addTo(gEdit);
        h.bindTooltip(`${chs(c)} · ${o.toFixed(2)} m from road edge`);
        h.on("dragend", ev => { const ll = ev.target.getLatLng(); setTieAt(c, S.proj.toM([ll.lat, ll.lng]), true); });
        h.on("contextmenu", () => { removeTieAt(c); });
      });
    }
    (S.data.annotations || []).forEach((a, i) => {
      L.polyline([a.a, a.b], { color: "#7c2d12", weight: 2, dashArray: "4 3" }).bindTooltip(esc(a.text), { permanent: true, direction: "center", className: "notelbl" })
        .on("click", () => openNote(i)).addTo(gNotes);
    });
  }
  function openFitting(i) {
    const f = S.data.fittings[i]; if (!f) return;
    showPanel(`<b>Symbol</b>
      <div class="grid2"><label>Chainage<input id="ef_ch" value="${esc(f.ch)}"></label>
      <label>Type<select id="ef_ty">${Object.keys(PD.FITTING_TYPES).map(k => `<option ${PD.fittingType(f.symbol) === k ? "selected" : ""} value="${k}">${PD.FITTING_TYPES[k].name}</option>`).join("")}</select></label></div>
      <label>Label (\\P = new line)<input id="ef_lb" value="${esc(f.label || "")}"></label>
      <div class="grid3"><label>Rotation ° (blank = along pipe)<input id="ef_rot" type="number" step="1" value="${f.rotation ?? ""}"></label>
      <label>JD tag<input id="ef_jd" value="${esc(f.jd || "")}"></label><label>Branch m<input id="ef_br" type="number" step="0.1" value="${f.branch_m ?? ""}"></label></div>
      <div class="grid3"><button class="btn ghost" id="ef_r90">⟳ Rotate 90°</button><button class="btn" id="ef_ok">Apply</button><button class="btn danger" id="ef_del">Delete</button></div>`);
    $("ef_r90").onclick = () => { const v = +($("ef_rot").value || 0); $("ef_rot").value = (v + 90) % 360; };
    $("ef_ok").onclick = () => {
      Object.assign(f, { ch: $("ef_ch").value, symbol: $("ef_ty").value, label: $("ef_lb").value, jd: $("ef_jd").value });
      const rv = $("ef_rot").value; if (rv === "") delete f.rotation; else f.rotation = +rv;
      const bv = $("ef_br").value; if (bv === "") delete f.branch_m; else f.branch_m = +bv;
      if (!f.strip || f.strip === "") f.strip = f.label.split("\\P")[0];
      renderTable("fittings"); update();
    };
    $("ef_del").onclick = () => { S.data.fittings.splice(i, 1); renderTable("fittings"); showPanel(""); update(); };
  }
  function openNote(i) {
    const a = S.data.annotations[i];
    showPanel(`<b>Drawing label</b><label>Text<input id="en_tx" value="${esc(a.text)}"></label><div class="grid2"><button class="btn" id="en_ok">Apply</button><button class="btn danger" id="en_del">Delete</button></div>`);
    $("en_ok").onclick = () => { a.text = $("en_tx").value; update(); };
    $("en_del").onclick = () => { S.data.annotations.splice(i, 1); showPanel(""); update(); };
  }
  function setTieAt(c, m, keepCh) {
    const PL = PLR(); const ch = keepCh ? c : chOf(m), r = PL.R.at(PL.chD(ch)), n = PL.NRM(r.u);
    const off = (m[0] - r.p[0]) * n[0] + (m[1] - r.p[1]) * n[1];          // signed distance from the reference line, towards the pipe side
    S.data.ties = S.data.ties.filter(t => Math.abs(fc(t.ch) - ch) > 0.05);
    if (PL.cfg.refIsEdge) S.data.ties.push({ ch: +ch.toFixed(3), dist: +off.toFixed(2), ref: "E" });
    else S.data.ties.push({ ch: +ch.toFixed(3), dist: +off.toFixed(2), ref: "C" });
    S.data.ties.sort((a, b) => fc(a.ch) - fc(b.ch)); renderTable("ties"); update();
  }
  function removeTieAt(c) { S.data.ties = S.data.ties.filter(t => Math.abs(fc(t.ch) - c) > 0.05); renderTable("ties"); update(); }

  map.on("click", ev => {
    if (S.picking || !S.result || S.tool === "select") return;
    const PL = PLR(), ll = [ev.latlng.lat, ev.latlng.lng], m = S.proj.toM(ll);
    if (S.tool === "add") {
      const ch = chOf(m), ty = $("addType").value, seg = PL.segs.find(sg => ch >= sg.a - .01 && ch <= sg.b + .01);
      const lab = (seg ? `${seg.dia}mm %%c ${seg.mat} ` : "") + PD.FITTING_TYPES[ty].name.toUpperCase();
      S.data.fittings.push({ ch: chs(ch), symbol: ty, label: lab, strip: PD.FITTING_TYPES[ty].name.toUpperCase() });
      renderTable("fittings"); update(); setTimeout(() => openFitting(S.data.fittings.length - 1), 250); return;
    }
    if (S.tool === "route") { setTieAt(null, m, false); return; }
    if (S.tool === "width" || S.tool === "offset") { measPts = [m]; finishMeasure(); return; }
    measPts.push(m);
    L.circleMarker(ll, { radius: 4, color: "#7c2d12" }).addTo(gMeas);
    if (measPts.length === 2) finishMeasure();
  });
  function finishMeasure() {
    const PL = PLR(); gMeas.clearLayers(); let a, b, txt, html;
    if (S.tool === "dist") {
      [a, b] = measPts; const d = PD.dist(a, b); txt = `${d.toFixed(2)} m`; html = `Distance <b>${d.toFixed(2)} m</b>`;
    } else if (S.tool === "plen") {
      const c1 = chOf(measPts[0]), c2 = chOf(measPts[1]), lo = Math.min(c1, c2), hi = Math.max(c1, c2);
      const pts = PL.pipePoly(lo, hi); let len = 0; for (let i = 1; i < pts.length; i++) len += PD.dist(pts[i - 1], pts[i]);
      a = pts[0]; b = pts[pts.length - 1]; txt = `PIPE LENGTH ${len.toFixed(2)} m`;
      html = `Pipeline length <b>${len.toFixed(2)} m</b> (${chs(lo)} – ${chs(hi)}; chainage difference ${(hi - lo).toFixed(2)} m)`;
      L.polyline(pts.map(S.proj.toLL), { color: "#f59e0b", weight: 6, opacity: .6 }).addTo(gMeas);
    } else if (S.tool === "width") {
      const c = chOf(measPts[0]), r = PL.R.at(PL.chD(c)); let o = null;
      PL.cfg.others.forEach(O => { const n = O.near(r.p); if (!o || n.d < o.d) o = n; });
      if (!o) { showPanel("Only one road line – road width cannot be measured."); return; }
      a = r.p; b = o.q; const w = o.d; txt = `ROAD WIDTH ${w.toFixed(2)} m`; html = `Road width at ${chs(c)}: <b>${w.toFixed(2)} m</b>`;
    } else if (S.tool === "offset") {
      const c = chOf(measPts[0]), r = PL.R.at(PL.chD(c)), n = PL.NRM(r.u), p = PL.pipePt(c).p, hw = PL.halfW(c);
      const fromRef = PD.dist(r.p, p), cl = PL.cfg.refIsEdge ? [r.p[0] - n[0] * hw, r.p[1] - n[1] * hw] : r.p, edge = PL.cfg.refIsEdge ? r.p : [r.p[0] + n[0] * hw, r.p[1] + n[1] * hw];
      const dE = PD.dist(edge, p), dC = PD.dist(cl, p);
      a = edge; b = p; txt = `${dE.toFixed(2)} m FROM R.E / ${dC.toFixed(2)} m FROM C/L`;
      html = `At ${chs(c)}: pipe is <b>${dE.toFixed(2)} m</b> from the road edge and <b>${dC.toFixed(2)} m</b> from the road centre line (half road width ${hw.toFixed(2)} m)`;
      L.polyline([S.proj.toLL(cl), S.proj.toLL(p)], { color: "#0ea5e9", weight: 2, dashArray: "2 3" }).addTo(gMeas);
    }
    L.polyline([S.proj.toLL(a), S.proj.toLL(b)], { color: "#7c2d12", weight: 3 }).addTo(gMeas);
    showPanel(`${html}<label>Label text<input id="ms_tx" value="${esc(txt)}"></label><button class="btn" id="ms_add">Add this label to the drawing</button>`);
    const A = S.proj.toLL(a), Bp = S.proj.toLL(b);
    $("ms_add").onclick = () => { (S.data.annotations = S.data.annotations || []).push({ a: A, b: Bp, text: $("ms_tx").value }); gMeas.clearLayers(); showPanel("Label added – it is drawn on the plan sheet, the DXF and the PDF."); update(); };
    measPts = [];
  }

  /* ------------------------------------------------------------ undo / redo */
  const HIST = { past: [], future: [], last: null };
  function snap() {
    const s = JSON.stringify(S.data);
    if (s === HIST.last) return;
    if (HIST.last !== null) { HIST.past.push(HIST.last); if (HIST.past.length > 150) HIST.past.shift(); HIST.future = []; }
    HIST.last = s; refreshUndo();
  }
  function refreshUndo() { $("undoBtn").disabled = !HIST.past.length; $("redoBtn").disabled = !HIST.future.length; }
  function restore(json) {
    S.data = JSON.parse(json);
    PD.registerCustomSymbols(S.data.custom_symbols); refreshTypeLists();
    renderAll(); showPanel(""); clearTimeout(timer); build();
    HIST.last = JSON.stringify(S.data); refreshUndo();
  }
  function undo() { clearTimeout(timer); build(); snap(); if (!HIST.past.length) return; HIST.future.push(HIST.last); restore(HIST.past.pop()); }
  function redo() { if (!HIST.future.length) return; HIST.past.push(HIST.last); restore(HIST.future.pop()); }
  $("undoBtn").addEventListener("click", undo);
  $("redoBtn").addEventListener("click", redo);
  document.addEventListener("keydown", e => {
    if (!(e.ctrlKey || e.metaKey) || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); redo(); }
  });

  /* ------------------------------------------------------------ symbol list (built-in + user blocks) */
  function refreshTypeLists() {
    FT_OPTS.length = 0; FT_OPTS.push(...Object.keys(PD.FITTING_TYPES));
    const sel = $("addType"), v = sel.value;
    sel.innerHTML = Object.keys(PD.FITTING_TYPES).map(k => `<option value="${k}">${esc(PD.FITTING_TYPES[k].name)}${PD.FITTING_TYPES[k].custom ? " ★" : ""}</option>`).join("");
    if (v && PD.FITTING_TYPES[v]) sel.value = v;
  }
  /* shapes (paper mm, y up) -> svg markup, k px per mm */
  function shapesSvg(shapes, k, stroke = "#000", sw = 1) {
    const P = p => `${(p[0] * k).toFixed(2)} ${(-p[1] * k).toFixed(2)}`;
    return (shapes || []).map(sh => {
      if (sh.t === "line") return `<path d="M${P(sh.a)} L${P(sh.b)}" stroke="${stroke}" stroke-width="${sw}" fill="none"/>`;
      if (sh.t === "circ" || sh.t === "disc") return `<circle cx="${sh.c[0] * k}" cy="${-sh.c[1] * k}" r="${sh.r * k}" stroke="${stroke}" stroke-width="${sw}" fill="${sh.t === "disc" ? stroke : "none"}"/>`;
      if (sh.t === "rect" || sh.t === "frect") { const x = Math.min(sh.a[0], sh.b[0]), y = Math.max(sh.a[1], sh.b[1]);
        return `<rect x="${x * k}" y="${-y * k}" width="${Math.abs(sh.a[0] - sh.b[0]) * k}" height="${Math.abs(sh.a[1] - sh.b[1]) * k}" stroke="${stroke}" stroke-width="${sw}" fill="${sh.t === "frect" ? stroke : "none"}"/>`; }
      if (sh.t === "tri") return `<path d="M${P(sh.a)} L${P(sh.b)} L${P(sh.c)}Z" fill="${stroke}" stroke="${stroke}" stroke-width="${sw * .5}"/>`;
      if (sh.t === "text") return `<text x="${sh.p[0] * k}" y="${-sh.p[1] * k}" font-size="${(sh.h || 1) * k * 1.35}" font-family="Arial" fill="${stroke}">${esc(sh.s || "")}</text>`;
      return "";
    }).join("");
  }
  /* built-in block -> editable shapes (to start a new symbol from an existing one) */
  function blockToShapes(name) {
    const out = [];
    (PD.B[name] || []).forEach(e => {
      if (e.t === "LINE") out.push({ t: "line", a: e.a, b: e.b });
      else if (e.t === "CIRCLE") out.push({ t: "circ", c: e.c, r: e.r });
      else if (e.t === "SOLID") { out.push({ t: "tri", a: e.pts[0], b: e.pts[1], c: e.pts[2] }); if (PD.dist(e.pts[2], e.pts[3]) > 1e-6) out.push({ t: "tri", a: e.pts[1], b: e.pts[3], c: e.pts[2] }); }
      else if (e.t === "PLINE") { const p = e.pts.slice(); if (e.closed) p.push(p[0]); for (let i = 1; i < p.length; i++) out.push({ t: "line", a: p[i - 1], b: p[i] }); }
      else if (e.t === "TEXT") out.push({ t: "text", p: e.p, h: e.h, s: e.s });
      else if (e.t === "ARC") { const n = 8; for (let i = 0; i < n; i++) { const a0 = (e.a0 + (e.a1 - e.a0) * i / n) * Math.PI / 180, a1 = (e.a0 + (e.a1 - e.a0) * (i + 1) / n) * Math.PI / 180;
        out.push({ t: "line", a: [e.c[0] + e.r * Math.cos(a0), e.c[1] + e.r * Math.sin(a0)], b: [e.c[0] + e.r * Math.cos(a1), e.c[1] + e.r * Math.sin(a1)] }); } }
    });
    return JSON.parse(JSON.stringify(out));
  }

  /* ------------------------------------------------------------ symbol editor (draw your own block) */
  const SE = { shapes: [], tool: "line", pts: [], editKey: null, hover: null };
  const SEK = 20, SER = 9;                      // 20 px per paper-mm, canvas shows -9..+9 mm
  const SE_TOOLS = { line: "Line", rect: "Rectangle", frect: "Filled rectangle", circ: "Circle", disc: "Filled circle", tri: "Filled triangle", text: "Text" };
  const SE_NEED = { line: 2, rect: 2, frect: 2, circ: 2, disc: 2, tri: 3, text: 1 };
  const symModal = document.createElement("div");
  symModal.id = "symModal"; symModal.className = "modal"; symModal.hidden = true;
  symModal.innerHTML = `<div class="modal-in symed">
    <div class="symhead"><b>Symbol editor – draw your own symbol (saved as a DXF block)</b><button class="btn ghost" id="se_close">Close</button></div>
    <div class="symbody">
      <div class="symleft">
        <div class="setools">${Object.entries(SE_TOOLS).map(([k, v]) => `<button data-se="${k}" class="${k === "line" ? "on" : ""}">${v}</button>`).join("")}</div>
        <svg id="se_svg" width="${2 * SER * SEK}" height="${2 * SER * SEK}" viewBox="${-SER * SEK} ${-SER * SEK} ${2 * SER * SEK} ${2 * SER * SEK}"></svg>
        <div class="muted small" id="se_help">Grey line = the pipe, red cross = insertion point (the symbol sits on the pipe here). 1 grid square = 1 mm on the A3 sheet. Points snap to 0.25 mm.</div>
        <div class="grid3"><button class="btn ghost" id="se_undo">↶ Undo shape</button><button class="btn ghost" id="se_clear">Clear</button><button class="btn ghost" id="se_mirror">Mirror ⇄</button></div>
      </div>
      <div class="symright">
        <label>Symbol name (also shown in the legend)<input id="se_name" placeholder="e.g. FIRE HYDRANT"></label>
        <label class="chk"><input type="checkbox" id="se_rot" checked> Turn with the pipe direction</label>
        <div class="grid2"><label>Text for the Text tool<input id="se_txt" value="H"></label><label>Text height mm<input id="se_th" type="number" step="0.1" value="1.5"></label></div>
        <label>Start from an existing symbol<select id="se_from"></select></label>
        <div class="grid2"><button class="btn" id="se_save">Save symbol</button><button class="btn ghost" id="se_new">New symbol</button></div>
        <div id="se_msg" class="small"></div>
        <b class="small">Your symbols</b>
        <div id="se_list" class="selist"></div>
      </div>
    </div></div>`;
  document.body.appendChild(symModal);
  const seSvg = $("se_svg");
  const snapP = v => Math.round(v * 4) / 4;
  function sePt(ev) { const r = seSvg.getBoundingClientRect(); return [snapP((ev.clientX - r.left - r.width / 2) / (r.width / (2 * SER))), snapP(-(ev.clientY - r.top - r.height / 2) / (r.height / (2 * SER)))]; }
  function seDraft() {
    const p = SE.pts, h = SE.hover; if (!p.length || !h) return null;
    const t = SE.tool;
    if (t === "line" || t === "rect" || t === "frect") return { t, a: p[0], b: h };
    if (t === "circ" || t === "disc") return { t, c: p[0], r: PD.dist(p[0], h) };
    if (t === "tri") return p.length === 1 ? { t: "line", a: p[0], b: h } : { t, a: p[0], b: p[1], c: h };
    return null;
  }
  function seDraw() {
    let g = "";
    for (let i = -SER; i <= SER; i++) {
      const c = i === 0 ? "#cbd5e1" : "#eef1f5";
      g += `<line x1="${i * SEK}" y1="${-SER * SEK}" x2="${i * SEK}" y2="${SER * SEK}" stroke="${c}"/><line x1="${-SER * SEK}" y1="${i * SEK}" x2="${SER * SEK}" y2="${i * SEK}" stroke="${c}"/>`;
    }
    g += `<line x1="${-SER * SEK}" y1="0" x2="${SER * SEK}" y2="0" stroke="#9aa5b5" stroke-width="5" opacity=".45"/>`;
    g += `<text x="${SER * SEK - 90}" y="-6" font-size="11" fill="#6b7385">pipe direction →</text>`;
    g += shapesSvg(SE.shapes, SEK, "#10213f", 2);
    const d = seDraft(); if (d) g += `<g opacity=".55">${shapesSvg([d], SEK, "#0b63ce", 2)}</g>`;
    SE.pts.forEach(p => g += `<circle cx="${p[0] * SEK}" cy="${-p[1] * SEK}" r="3" fill="#0b63ce"/>`);
    g += `<path d="M-8 0 H8 M0 -8 V8" stroke="#b42318" stroke-width="2"/>`;
    seSvg.innerHTML = g;
  }
  seSvg.addEventListener("mousemove", ev => { SE.hover = sePt(ev); if (SE.pts.length) seDraw(); });
  seSvg.addEventListener("click", ev => {
    const p = sePt(ev); SE.pts.push(p);
    if (SE.pts.length >= SE_NEED[SE.tool]) {
      const t = SE.tool, q = SE.pts; let sh = null;
      if (t === "text") sh = { t, p: q[0], h: +$("se_th").value || 1.5, s: $("se_txt").value || "?" };
      else if (t === "circ" || t === "disc") { const r = PD.dist(q[0], q[1]); if (r > 0) sh = { t, c: q[0], r: +r.toFixed(3) }; }
      else if (t === "tri") sh = { t, a: q[0], b: q[1], c: q[2] };
      else if (PD.dist(q[0], q[1]) > 0) sh = { t, a: q[0], b: q[1] };
      if (sh) SE.shapes.push(sh);
      SE.pts = [];
    }
    seDraw();
  });
  symModal.querySelector(".setools").addEventListener("click", e => {
    const t = e.target.dataset.se; if (!t) return;
    SE.tool = t; SE.pts = []; symModal.querySelectorAll("[data-se]").forEach(b => b.classList.toggle("on", b.dataset.se === t)); seDraw();
  });
  $("se_undo").onclick = () => { if (SE.pts.length) SE.pts = []; else SE.shapes.pop(); seDraw(); };
  $("se_clear").onclick = () => { SE.shapes = []; SE.pts = []; seDraw(); };
  $("se_mirror").onclick = () => {
    const m = p => [-p[0], p[1]];
    SE.shapes = SE.shapes.map(s => ({ ...s, ...(s.a ? { a: m(s.a) } : {}), ...(s.b ? { b: m(s.b) } : {}), ...(s.c && s.t === "tri" ? { c: m(s.c) } : {}), ...(s.t === "circ" || s.t === "disc" ? { c: m(s.c) } : {}), ...(s.p ? { p: m(s.p) } : {}) }));
    seDraw();
  };
  $("se_from").addEventListener("change", e => { const v = e.target.value; if (!v) return; SE.shapes = blockToShapes(v); SE.pts = []; e.target.value = ""; seDraw(); });
  $("se_new").onclick = () => seOpen(null);
  $("se_close").onclick = () => { symModal.hidden = true; };
  $("se_save").onclick = () => {
    const name = $("se_name").value.trim(), msg = $("se_msg");
    if (!name) { msg.innerHTML = `<div class="warn">Give the symbol a name.</div>`; return; }
    if (!SE.shapes.length) { msg.innerHTML = `<div class="warn">Draw at least one shape.</div>`; return; }
    const list = S.data.custom_symbols = S.data.custom_symbols || [];
    const key = SE.editKey || PD.blockName(name);
    if (!SE.editKey && (list.some(c => c.key === key) || (PD.B[key] && !key.startsWith("U_")))) { msg.innerHTML = `<div class="warn">A symbol called ${esc(name)} already exists – choose another name, or click Edit on it.</div>`; return; }
    const rec = { key, name, rot: $("se_rot").checked, shapes: JSON.parse(JSON.stringify(SE.shapes)) };
    const i = list.findIndex(c => c.key === key); if (i >= 0) list[i] = rec; else list.push(rec);
    SE.editKey = key;
    PD.registerCustomSymbols(list); refreshTypeLists(); seList(); update();
    msg.innerHTML = `<div class="ok">Saved as block <b>${esc(key)}</b>. Choose it in <b>Add symbol</b> (marked ★). It goes into the DXF blocks, the PDF and the legend.</div>`;
  };
  function seList() {
    const list = S.data.custom_symbols || [];
    $("se_list").innerHTML = list.length ? list.map((c, i) => {
      const n = (S.data.fittings || []).filter(f => f.symbol === c.key).length;
      return `<div class="serow"><svg width="40" height="40" viewBox="-20 -20 40 40"><line x1="-20" y1="0" x2="20" y2="0" stroke="#ccd" stroke-width="3"/>${shapesSvg(c.shapes, 3.2, "#000", 1)}</svg>
        <span>${esc(c.name)}<br><span class="muted small">${esc(c.key)} · used ${n}×</span></span>
        <button class="btn ghost" data-sedit="${i}">Edit</button><button class="btn danger" data-sedel="${i}">Delete</button></div>`;
    }).join("") : `<div class="muted small">None yet.</div>`;
  }
  $("se_list").addEventListener("click", e => {
    const ed = e.target.dataset.sedit, del = e.target.dataset.sedel;
    if (ed !== undefined) seOpen(S.data.custom_symbols[+ed]);
    if (del !== undefined) {
      const c = S.data.custom_symbols[+del], n = (S.data.fittings || []).filter(f => f.symbol === c.key).length;
      if (n && !e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = `Used ${n}× – click again`; return; }
      S.data.fittings = (S.data.fittings || []).filter(f => f.symbol !== c.key);
      S.data.custom_symbols.splice(+del, 1);
      PD.registerCustomSymbols(S.data.custom_symbols); refreshTypeLists(); renderTable("fittings"); seList(); update();
      if (SE.editKey === c.key) seOpen(null);
    }
  });
  function seOpen(rec) {
    SE.shapes = rec ? JSON.parse(JSON.stringify(rec.shapes)) : []; SE.pts = []; SE.editKey = rec ? rec.key : null;
    $("se_name").value = rec ? rec.name : ""; $("se_rot").checked = rec ? rec.rot !== false : true; $("se_msg").innerHTML = rec ? `<div class="muted small">Editing ${esc(rec.key)} – Save replaces it everywhere it is used.</div>` : "";
    $("se_from").innerHTML = `<option value="">— choose to copy —</option>` + Object.keys(PD.B).filter(k => !/^(NORTH_ARROW|JD_TAG)$/.test(k)).map(k => `<option value="${k}">${esc(k)}</option>`).join("");
    seList(); seDraw(); symModal.hidden = false;
  }
  $("symEdBtn").addEventListener("click", () => seOpen(null));

  refreshTypeLists();

  /* ------------------------------------------------------------ base map image (own file: works inside Claude too) */
  let bmLayer = null, bmUrl = null;
  function showBaseMap(rec, info) {
    if (bmLayer) { map.removeLayer(bmLayer); bmLayer = null; }
    if (bmUrl) { URL.revokeObjectURL(bmUrl); bmUrl = null; }
    if (!rec) { $("bmInfo").textContent = ""; $("bmRemove").hidden = true; return; }
    bmUrl = URL.createObjectURL(rec.blob);
    bmLayer = L.imageOverlay(bmUrl, rec.bounds, { opacity: +$("bmOp").value, interactive: false }).addTo(map);
    if (bmLayer.bringToBack) bmLayer.bringToBack();
    $("nobase").hidden = true; $("bmRemove").hidden = false;
    $("bmInfo").innerHTML = `<div class="ok">Base map: <b>${esc(rec.name)}</b><br>${esc(info || rec.info || "")}</div>`;
    if (!S.layers.length) map.fitBounds(rec.bounds);
  }
  async function loadBase(files) {
    if (!files.length) return;
    $("bmInfo").textContent = "Placing the image…";
    try {
      const near = S.layers.length ? S.proj.toLL(S.layers[0].line.at(S.layers[0].line.L / 2).p) : null;
      const rec = await PD.loadBaseMap(files, { crs: $("bmCrs").value, utm: S.proj ? S.proj.utm : "+proj=utm +zone=44 +datum=WGS84 +units=m +no_defs", near });
      S.baseFiles = files; showBaseMap(rec); PD.saveBaseMap(rec);
    } catch (err) { console.error(err); $("bmInfo").innerHTML = `<div class="warn">Could not use this base map: ${esc(err.message || String(err))}</div>`; }
  }
  $("bmFiles").addEventListener("change", e => { loadBase([...e.target.files]); e.target.value = ""; });
  const bmDrop = $("bmDrop");
  ["dragover", "dragenter"].forEach(ev => bmDrop.addEventListener(ev, e => { e.preventDefault(); bmDrop.classList.add("over"); }));
  ["dragleave", "drop"].forEach(ev => bmDrop.addEventListener(ev, e => { e.preventDefault(); bmDrop.classList.remove("over"); }));
  bmDrop.addEventListener("drop", e => loadBase([...e.dataTransfer.files]));
  $("bmCrs").addEventListener("change", () => { if (S.baseFiles) loadBase(S.baseFiles); });
  $("bmOp").addEventListener("input", () => { if (bmLayer) bmLayer.setOpacity(+$("bmOp").value); });
  $("bmRemove").addEventListener("click", () => { showBaseMap(null); S.baseFiles = null; PD.saveBaseMap(null); });
  /* tile server (Portable Basemap Server / ArcGIS MapServer / XYZ) – works in the GitHub version; Claude pages block it */
  let tsLayer = null;
  const inClaude = () => !!(window.claude && window.claude.use);
  function tileTemplate(u) {
    u = u.trim(); if (!u) return "";
    if (/\{z\}/.test(u)) return u;
    u = u.replace(/\/+$/, "").replace(/\?.*$/, "");
    if (/\/MapServer$/i.test(u) || /\/ImageServer$/i.test(u)) return u + "/tile/{z}/{y}/{x}";
    return u + "/{z}/{x}/{y}.png";
  }
  function connectTiles(u) {
    if (tsLayer) { map.removeLayer(tsLayer); tsLayer = null; }
    const t = tileTemplate(u); if (!t) return;
    let ok = 0, bad = 0;
    tsLayer = L.tileLayer(t, { maxZoom: 22, maxNativeZoom: 20, opacity: 1, attribution: "Tile server" }).addTo(map);
    if (tsLayer.bringToBack) tsLayer.bringToBack();
    $("tsOff").hidden = false;
    $("tsInfo").innerHTML = `<div class="muted">Connecting to ${esc(t)} …</div>`;
    tsLayer.on("tileload", () => { if (++ok === 1) { $("tsInfo").innerHTML = `<div class="ok">Tile server connected.</div>`; $("nobase").hidden = true; } });
    tsLayer.on("tileerror", () => {
      if (++bad === 4 && !ok) $("tsInfo").innerHTML = `<div class="warn">${inClaude()
        ? "Inside Claude, the page is not allowed to load tiles from any server, even one on your own computer. Open the GitHub version of this app (thilina-123.github.io/pipeline-asbuilt-drawing) and connect PBS there. Or use an image file above."
        : "No tiles received. Check that Portable Basemap Server is running, that the service is started, and that the URL is right (open it in a new tab – it should show the service page). If Chrome asks to allow access to devices on your local network, click Allow."}</div>`;
    });
    try { localStorage.setItem("pipeline-tile-url", u); } catch (e) { /* no storage */ }
  }
  $("tsOn").addEventListener("click", () => connectTiles($("tsUrl").value || $("tsUrl").placeholder));
  $("tsOff").addEventListener("click", () => { if (tsLayer) map.removeLayer(tsLayer); tsLayer = null; $("tsOff").hidden = true; $("tsInfo").textContent = ""; try { localStorage.removeItem("pipeline-tile-url"); } catch (e) { /* */ } });
  try { const u = localStorage.getItem("pipeline-tile-url"); if (u) { $("tsUrl").value = u; connectTiles(u); } } catch (e) { /* */ }
  /* built-in OpenStreetMap base map: data files published with the app (basemap/*.json), drawn as vectors */
  const OSM_FILL = { farmland: "#eef0d5", paddy: "#e3ecc4", meadow: "#cdebb0", grass: "#cdebb0", forest: "#add19e", wood: "#add19e", scrub: "#c8d7ab", orchard: "#aedfa3",
    residential: "#e0dfdf", commercial: "#f2dad9", retail: "#ffd6d1", industrial: "#ebdbe8", cemetery: "#aacbaf", wetland: "#d6ead1", grassland: "#cdebb0",
    park: "#c8facc", pitch: "#aae0cb", playground: "#c8facc", school: "#ffffe5", place_of_worship: "#e6dfd5", hospital: "#ffffe5", marketplace: "#f2dad9" };
  const ROAD = { motorway: [9, "#e892a2"], trunk: [9, "#f9b29c"], primary: [8, "#fcd6a4"], secondary: [7, "#f7fabf"], tertiary: [6, "#ffffff"], unclassified: [5, "#ffffff"],
    residential: [5, "#ffffff"], service: [3, "#ffffff"], living_street: [4, "#ededed"], track: [2, "#ac8327"], path: [1.5, "#fa8072"], footway: [1.5, "#fa8072"] };
  let osmLayer = null;
  async function loadBuiltInBase() {
    if (osmLayer) return;
    try {
      const idx = await (await fetch("basemap/index.json", { cache: "no-cache" })).json();
      const bb = S.layers.length ? (() => { let s = 90, w = 180, n = -90, e = -180; S.layers.forEach(l => l.lonlat.forEach(p => p.forEach(([x, y]) => { s = Math.min(s, y); n = Math.max(n, y); w = Math.min(w, x); e = Math.max(e, x); }))); return [s, w, n, e]; })() : null;
      const hit = idx.filter(a => !bb || !(a.bbox[0] > bb[2] || a.bbox[2] < bb[0] || a.bbox[1] > bb[3] || a.bbox[3] < bb[1]));
      if (!hit.length) { $("osmInfo").innerHTML = `<div class="muted">No built-in base map for this area yet. Ask Claude to add this road's area. Areas so far: ${idx.map(a => esc(a.title)).join(", ")}.</div>`; return; }
      if (!map.getPane("osm")) { const p = map.createPane("osm"); p.style.zIndex = 250; }
      const R = L.canvas({ pane: "osm", padding: .3 }), grp = L.layerGroup();
      for (const a of hit) {
        const d = await (await fetch(a.file, { cache: "no-cache" })).json();
        const F = d.features, order = f => f.a ? (f.k === "building" ? 3 : f.k === "water" ? 2 : 1) : (f.k === "waterway" ? 4 : f.k === "road" ? 5 : 6);
        F.sort((x, y) => order(x) - order(y) || (ROAD[x.v] ? ROAD[x.v][0] : 0) - (ROAD[y.v] ? ROAD[y.v][0] : 0));
        F.forEach(f => {
          if (f.a) {
            const fill = f.k === "building" ? "#d9d0c9" : f.k === "water" ? "#aad3df" : OSM_FILL[f.v] || "#eceae4";
            L.polygon(f.g, { renderer: R, pane: "osm", stroke: f.k === "building", color: "#c4b6ab", weight: .6, fillColor: fill, fillOpacity: 1, interactive: false }).addTo(grp);
          } else if (f.k === "waterway") {
            L.polyline(f.g, { renderer: R, pane: "osm", color: "#aad3df", weight: f.v === "river" ? 5 : 2, interactive: false }).addTo(grp);
          } else if (f.k === "road") {
            const [w, c] = ROAD[f.v] || [3, "#ffffff"];
            if (w >= 3) L.polyline(f.g, { renderer: R, pane: "osm", color: "#a89f94", weight: w + 2, interactive: false, lineCap: "round" }).addTo(grp);
            L.polyline(f.g, { renderer: R, pane: "osm", color: c, weight: w, dashArray: w < 3 ? "4 3" : null, interactive: false, lineCap: "round" }).addTo(grp);
            if (f.n && w >= 5 && f.g.length > 1) L.tooltip({ permanent: true, direction: "center", className: "osmlbl", pane: "osm" }).setLatLng(f.g[Math.floor(f.g.length / 2)]).setContent(esc(f.n)).addTo(grp);
          } else if (f.k === "rail") L.polyline(f.g, { renderer: R, pane: "osm", color: "#707070", weight: 3, dashArray: "8 6", interactive: false }).addTo(grp);
        });
        (d.points || []).forEach(p => L.tooltip({ permanent: true, direction: "center", className: "osmlbl place", pane: "osm" }).setLatLng(p.p).setContent(esc(p.n)).addTo(grp));
        $("osmInfo").innerHTML = `<div class="ok">Built-in base map: <b>${esc(d.title)}</b> – ${d.features.length} map features. ${esc(d.attribution)}, ${esc(d.generated)}.</div>`;
      }
      osmLayer = grp.addTo(map); map.getContainer().classList.add("osmbg"); $("nobase").hidden = true;
      if (layerCtl.addOverlay) layerCtl.addOverlay(osmLayer, "OpenStreetMap (built-in)");
    } catch (err) { console.error(err); $("osmInfo").innerHTML = `<div class="warn">Built-in base map could not be loaded: ${esc(err.message || String(err))}</div>`; }
  }
  PD.loadBuiltInBase = () => { if (osmLayer) { map.removeLayer(osmLayer); if (layerCtl.removeLayer) layerCtl.removeLayer(osmLayer); osmLayer = null; } return loadBuiltInBase(); };
  PD.restoreBaseMap().then(rec => { if (rec && rec.blob) showBaseMap(rec, (rec.info || "") + " · restored from this browser"); });

  /* ------------------------------------------------------------ export */
  const fname = () => (S.data.project.road_name || S.data.project.zone || "Pipeline").replace(/[^A-Za-z0-9 _.-]+/g, "").trim().replace(/\s+/g, "_") + "_AsBuilt";
  async function download(blob, name) {
    if (CL.downloads) {
      try { await CL.downloads.save({ filename: name, data: blob }); }
      catch (e) { if (e.code !== "declined") setStatus("Download failed: " + esc(e.message || e.code)); }
      return;
    }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  $("dlDxf").addEventListener("click", async () => {
    const s = PD.exportDXF(S.drawing);
    if (CL.downloads && window.JSZip && JSZip.prototype && JSZip.prototype.file) {   // Claude only allows common file types: DXF goes inside a zip
      const z = new JSZip(); z.file(fname() + ".dxf", s); download(await z.generateAsync({ type: "blob", compression: "DEFLATE" }), fname() + "_DXF.zip");
    } else download(new Blob([s], { type: "application/dxf" }), fname() + ".dxf");
  });
  $("dlPdf").addEventListener("click", () => { setStatus("Building PDF…"); setTimeout(() => { const sz = $("paper").value; const d = PD.exportPDF(S.drawing, sz); download(d.output("blob"), fname() + (sz === "a3" ? "" : "_" + sz.toUpperCase()) + ".pdf"); build(); }, 30); });
  $("pvPdf").addEventListener("click", () => { const d = PD.exportPDF(S.drawing, $("paper").value); $("pdfFrame").src = d.output("bloburl"); $("pdfModal").hidden = false; });
  $("closePdf").addEventListener("click", () => { $("pdfModal").hidden = true; $("pdfFrame").src = "about:blank"; });
  $("exportJson").addEventListener("click", () => download(new Blob([JSON.stringify(S.data, null, 1)], { type: "application/json" }), fname() + "_project.json"));
  $("importJson").addEventListener("change", async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text()), b = blankData();
      S.data = { ...b, ...d, project: { ...b.project, ...(d.project || {}) }, alignment: { ...b.alignment, ...(d.alignment || {}) } };
      ["segments", "fittings", "ties", "culverts", "material_changes", "dpr_register", "custom_symbols", "annotations"].forEach(k => S.data[k] = S.data[k] || []);
      PD.registerCustomSymbols(S.data.custom_symbols); refreshTypeLists();
      renderAll();
      if (S.layers.length) { S.start = null; if (S.data.alignment.start_point) restoreStart(S.data.alignment.start_point); else if (S.data.alignment.start) autoStartFromEnd(S.data.alignment.start); }
      update();
    } catch (err) { setStatus("Could not read JSON: " + esc(err.message)); }
    e.target.value = "";
  });

  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
  renderAll(); update();
  window.APP = S; // for debugging / tests
})();
