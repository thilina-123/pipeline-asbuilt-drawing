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
      segments: [], fittings: [], ties: [], culverts: [], material_changes: [], dpr_register: [],
      notes: ["ROAD ALIGNMENT FROM SHAPEFILE.", "PIPE LOCATED FROM DPR TIE MEASUREMENTS. PIPE WIDTH SHOWN LESS THAN ROAD WIDTH."],
    };
  }
  function today() { const d = new Date(); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`; }

  /* ------------------------------------------------------------ map */
  const map = L.map("map", { zoomControl: true, preferCanvas: true }).setView([7.5, 80.7], 8);
  const osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 21, maxNativeZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
  const sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 21, maxNativeZoom: 19, attribution: "Esri World Imagery" });
  L.control.layers({ "Street map": osm, "Satellite": sat }).addTo(map);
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
    ties: { el: "tiesTable", cols: [["ch", "Chainage"], ["dist", "Distance m", "number"], ["ref", "From", ["E", "C"]]], blank: () => ({ ch: "", dist: "", ref: "E" }) },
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
      <label>Default offset if no ties (m)<input data-ak="default_offset_m" type="number" step="0.1" value="${A.default_offset_m ?? 1.5}"></label></div>
      <label>Key plan notes (one per line)<textarea id="notesTa" rows="3">${esc((S.data.notes || []).join("\n"))}</textarea></label>`;
    $("tab-project").querySelectorAll("[data-pk]").forEach(i => i.addEventListener("change", () => { P[i.dataset.pk] = i.value; update(); }));
    $("tab-project").querySelectorAll("[data-ak]").forEach(i => i.addEventListener("change", () => { A[i.dataset.ak] = +i.value; update(); }));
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
  function update() { clearTimeout(timer); timer = setTimeout(build, 150); }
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
    const cfg = { dirLine, s0, startCh, side, refIsEdge: !refCentre && others.length > 0, halfWidth: +$("halfWidth").value || 3.5, others, roadLines: S.layers.map(x => x.joined), data: S.data };
    if (!S.data.segments.length) { setStatus("Step 3: enter DPR measurements (Quick DPR, or the Pipes table), or import a project JSON."); enableExport(false); return; }
    try {
      const PL = PD.buildPipeline(cfg); S.result = PL;
      const COLORS = { DI: "#1d4ed8", HDPE: "#dc2626", PE: "#dc2626", PVC: "#16a34a" };
      PL.segs.forEach(sg => {
        L.polyline(PL.pipePoly(sg.a, sg.b).map(S.proj.toLL), { color: COLORS[sg.mat] || "#7c3aed", weight: 3, opacity: .95, dashArray: sg.style === "dashdot" ? "10 4 2 4" : null })
          .bindTooltip(`${sg.dia}mm ${sg.mat} ${sg.suf}  ${chs(sg.a)} – ${chs(sg.b)}`).addTo(gPipe);
      });
      PL.fits.forEach(f => {
        const r = PL.pipePt(f.ch); const ang = f.rot ? -Math.atan2(r.u[1], r.u[0]) * 180 / Math.PI : 0;
        L.marker(S.proj.toLL(r.p), { icon: symIcon(f.sym, ang) }).bindTooltip(`${chs(f.ch)}<br>${esc(f.label).replace(/\\P/g, "<br>").replace(/%%c/g, "Ø").replace(/%%d/g, "°")}`).addTo(gPipe);
      });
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
      JOINT_TICK: '<line x1="-1.5" y1="-6" x2="-1.5" y2="6" stroke="#000" stroke-width="1.5"/><line x1="1.5" y1="-6" x2="1.5" y2="6" stroke="#000" stroke-width="1.5"/>',
      END_CAP: '<rect x="-1" y="-6" width="3" height="12" fill="#000"/>',
      WASHOUT_FILL_CHAMBER: '<rect x="-5" y="-5" width="10" height="10" fill="#fff" stroke="#000"/>',
    };
    const g = map_[sym] || map_.JOINT_TICK;
    return L.divIcon({ className: "symicon", iconSize: [24, 24], iconAnchor: [12, 12],
      html: `<svg width="24" height="24" viewBox="-12 -12 24 24"><g transform="rotate(${ang})">${g}</g></svg>` });
  }
  function setStatus(h) { $("status").innerHTML = h; }
  function enableExport(on) { ["dlDxf", "dlPdf", "pvPdf"].forEach(id => $(id).disabled = !on); }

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
  $("dlPdf").addEventListener("click", () => { setStatus("Building PDF…"); setTimeout(() => { const d = PD.exportPDF(S.drawing); download(d.output("blob"), fname() + ".pdf"); build(); }, 30); });
  $("pvPdf").addEventListener("click", () => { const d = PD.exportPDF(S.drawing); $("pdfFrame").src = d.output("bloburl"); $("pdfModal").hidden = false; });
  $("closePdf").addEventListener("click", () => { $("pdfModal").hidden = true; $("pdfFrame").src = "about:blank"; });
  $("exportJson").addEventListener("click", () => download(new Blob([JSON.stringify(S.data, null, 1)], { type: "application/json" }), fname() + "_project.json"));
  $("importJson").addEventListener("change", async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text()), b = blankData();
      S.data = { ...b, ...d, project: { ...b.project, ...(d.project || {}) }, alignment: { ...b.alignment, ...(d.alignment || {}) } };
      ["segments", "fittings", "ties", "culverts", "material_changes", "dpr_register"].forEach(k => S.data[k] = S.data[k] || []);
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
