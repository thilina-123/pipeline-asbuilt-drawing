/* User-supplied base map: GeoTIFF, image + world file (.jgw/.pgw/.tfw/.wld), or KMZ/KML ground overlay.
   The image is re-projected to Web Mercator in the browser and returned as a blob: URL for L.imageOverlay,
   because pages inside Claude cannot load online map tiles. */
"use strict";
(function () {
  const PD = window.PD = window.PD || {};
  const CRS = {
    WGS84: "+proj=longlat +datum=WGS84 +no_defs",
    WEBMERC: "+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs",
    SLD99: "+proj=tmerc +lat_0=7.00047152777778 +lon_0=80.7717130833333 +k=0.9999238418 +x_0=500000 +y_0=500000 +ellps=evrst30 +towgs84=-0.293,766.95,87.713,0.195704,1.695068,3.473016,-0.039338 +units=m +no_defs",
    KANDAWALA: "+proj=tmerc +lat_0=7.00047152777778 +lon_0=80.7717130833333 +k=0.9999238418 +x_0=200000 +y_0=200000 +a=6377276.345 +b=6356075.41314024 +towgs84=-97,787,86,0,0,0,0 +units=m +no_defs",
  };
  PD.BASEMAP_CRS = CRS;
  const utmDef = (zone, south) => `+proj=utm +zone=${zone} ${south ? "+south " : ""}+datum=WGS84 +units=m +no_defs`;
  function epsgDef(code) {
    code = +code;
    if (code === 4326) return CRS.WGS84;
    if (code === 3857 || code === 900913 || code === 3785 || code === 102100) return CRS.WEBMERC;
    if (code === 5235) return CRS.SLD99;
    if (code === 5234) return CRS.KANDAWALA;
    if (code > 32600 && code < 32661) return utmDef(code - 32600, false);
    if (code > 32700 && code < 32761) return utmDef(code - 32700, true);
    return null;
  }
  const ext = f => (f.name.split(".").pop() || "").toLowerCase();
  const IMG = ["jpg", "jpeg", "png", "webp", "gif", "bmp"], WLD = ["jgw", "pgw", "tfw", "wld", "jpgw", "pngw", "gfw", "bpw", "tifw", "jpegw"];
  const MAXPX = 4096;

  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("could not load " + src)); document.head.appendChild(s); });
  }
  async function bitmapFromBlob(blob) {
    if (window.createImageBitmap) return await createImageBitmap(blob);
    const url = URL.createObjectURL(blob);
    return await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("this image format cannot be opened by the browser")); im.src = url; });
  }
  /* draw a bitmap into RGBA pixels, shrinking very large images; returns {w,h,px,scale} */
  function pixelsOf(bmp) {
    const W0 = bmp.width, H0 = bmp.height, s = Math.min(1, MAXPX / Math.max(W0, H0));
    const w = Math.max(1, Math.round(W0 * s)), h = Math.max(1, Math.round(H0 * s));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d"); g.drawImage(bmp, 0, 0, w, h);
    return { w, h, px: g.getImageData(0, 0, w, h).data, scale: s };
  }
  /* world file (pixel-centre convention) -> corner affine [x0,a,b,y0,d,e]: x = x0 + a*col + b*row, y = y0 + d*col + e*row */
  function parseWorld(txt) {
    const v = txt.trim().split(/\s+/).map(Number);
    if (v.length < 6 || v.some(x => !isFinite(x))) throw new Error("the world file does not contain 6 numbers");
    const [A, D, B, E, C, F] = v;
    return [C - A / 2 - B / 2, A, B, F - D / 2 - E / 2, D, E];
  }

  /* ---------- re-projection to Web Mercator ---------- */
  const R2D = 180 / Math.PI, D2R = Math.PI / 180;
  const mercY = lat => Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2)), latOfY = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * R2D;
  function warp(src, aff, toLL, fromLL) {
    // src: {w,h,px}; aff: corner affine in the image CRS; toLL([x,y])->[lng,lat]; fromLL([lng,lat])->[x,y]
    const [x0, a, b, y0, d, e] = aff, det = a * e - b * d;
    if (!det) throw new Error("the image georeference is degenerate");
    const corners = [];
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) { const c = src.w * i / 4, r = src.h * j / 4; corners.push(toLL([x0 + a * c + b * r, y0 + d * c + e * r])); }
    let w0 = 1e9, e0 = -1e9, s0 = 1e9, n0 = -1e9;
    corners.forEach(([lng, lat]) => { w0 = Math.min(w0, lng); e0 = Math.max(e0, lng); s0 = Math.min(s0, lat); n0 = Math.max(n0, lat); });
    if (!(isFinite(w0) && isFinite(n0)) || n0 > 85 || s0 < -85 || e0 - w0 > 30) throw new Error("the image position is not valid in this coordinate system");
    const yN = mercY(n0), yS = mercY(s0), xW = w0 * D2R, xE = e0 * D2R;
    const aspect = (xE - xW) / (yN - yS);
    const npx = Math.min(src.w * src.h * 1.15, MAXPX * MAXPX);
    let ow = Math.round(Math.sqrt(npx * aspect)), oh = Math.round(ow / aspect);
    if (ow > MAXPX) { ow = MAXPX; oh = Math.round(ow / aspect); } if (oh > MAXPX) { oh = MAXPX; ow = Math.round(oh * aspect); }
    ow = Math.max(ow, 2); oh = Math.max(oh, 2);
    // exact source position on a coarse grid, bilinear in between
    const G = 16, gw = Math.ceil(ow / G) + 1, gh = Math.ceil(oh / G) + 1, gx = new Float64Array(gw * gh), gy = new Float64Array(gw * gh);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const lng = (xW + (xE - xW) * Math.min(i * G, ow) / ow) * R2D, lat = latOfY(yN - (yN - yS) * Math.min(j * G, oh) / oh);
      const p = fromLL([lng, lat]), dx = p[0] - x0, dy = p[1] - y0;
      gx[j * gw + i] = (e * dx - b * dy) / det; gy[j * gw + i] = (-d * dx + a * dy) / det;
    }
    const out = document.createElement("canvas"); out.width = ow; out.height = oh;
    const g = out.getContext("2d"), img = g.createImageData(ow, oh), O = img.data, P = src.px, sw = src.w, sh = src.h;
    for (let y = 0; y < oh; y++) {
      const j = Math.min(Math.floor(y / G), gh - 2), fy = (y - j * G) / G;
      for (let x = 0; x < ow; x++) {
        const i = Math.min(Math.floor(x / G), gw - 2), fx = (x - i * G) / G, k = j * gw + i;
        const c = (gx[k] * (1 - fx) + gx[k + 1] * fx) * (1 - fy) + (gx[k + gw] * (1 - fx) + gx[k + gw + 1] * fx) * fy;
        const r = (gy[k] * (1 - fx) + gy[k + 1] * fx) * (1 - fy) + (gy[k + gw] * (1 - fx) + gy[k + gw + 1] * fx) * fy;
        if (c < 0 || r < 0 || c >= sw || r >= sh) continue;
        const si = ((r | 0) * sw + (c | 0)) * 4, oi = (y * ow + x) * 4;
        O[oi] = P[si]; O[oi + 1] = P[si + 1]; O[oi + 2] = P[si + 2]; O[oi + 3] = P[si + 3];
      }
    }
    g.putImageData(img, 0, 0);
    return { canvas: out, bounds: [[s0, w0], [n0, e0]] };
  }

  function transformer(def) {
    if (def === CRS.WGS84) return { toLL: p => p, fromLL: p => p };
    const T = proj4(CRS.WGS84, def);
    return { toLL: p => T.inverse(p), fromLL: p => T.forward(p) };
  }
  /* choose the CRS: from .prj / GeoTIFF key / user choice, else the candidate that lands nearest the road */
  function pickCrs(choice, prjDef, aff, w, h, ctx) {
    if (choice && choice !== "AUTO") return { def: choice === "UTM" ? ctx.utm : CRS[choice], why: "chosen by you" };
    if (prjDef) return { def: prjDef, why: "from the file" };
    const cx = aff[0] + aff[1] * w / 2 + aff[2] * h / 2, cy = aff[3] + aff[4] * w / 2 + aff[5] * h / 2;
    if (Math.abs(cx) <= 180 && Math.abs(cy) <= 90) return { def: CRS.WGS84, why: "guessed (degrees)" };
    const cands = [["UTM", ctx.utm], ["WEBMERC", CRS.WEBMERC], ["SLD99", CRS.SLD99], ["KANDAWALA", CRS.KANDAWALA]].filter(c => c[1]);
    if (ctx.near) {
      let best = null;
      cands.forEach(([n, d]) => {
        try {
          const ll = transformer(d).toLL([cx, cy]);
          const dk = Math.hypot((ll[0] - ctx.near[1]) * Math.cos(ctx.near[0] * D2R), ll[1] - ctx.near[0]) * 111;
          if (isFinite(dk) && (!best || dk < best.dk)) best = { def: d, n, dk };
        } catch (e) { /* skip */ }
      });
      if (best && best.dk < 60) return { def: best.def, why: `guessed (${best.n}, ${best.dk.toFixed(1)} km from the road)` };
    }
    if (ctx.utm) return { def: ctx.utm, why: "guessed (UTM) – choose the coordinate system if it is in the wrong place" };
    throw new Error("cannot tell the coordinate system – choose it in the list");
  }

  async function fromKml(txt, files, zip) {
    const doc = new DOMParser().parseFromString(txt, "text/xml");
    const go = doc.getElementsByTagName("GroundOverlay")[0];
    if (!go) throw new Error("the KML/KMZ has no GroundOverlay image");
    const num = t => { const el = go.getElementsByTagName(t)[0]; return el ? parseFloat(el.textContent) : NaN; };
    const N = num("north"), S = num("south"), E = num("east"), W = num("west"), rot = num("rotation") || 0;
    if (![N, S, E, W].every(isFinite)) throw new Error("the GroundOverlay has no LatLonBox");
    const href = (go.getElementsByTagName("href")[0] || {}).textContent || "";
    let blob = null;
    if (zip) { const name = Object.keys(zip.files).find(n => n === href || n.endsWith("/" + href.split("/").pop()) || n === href.replace(/^\.\//, "")); if (name) blob = await zip.file(name).async("blob"); }
    if (!blob) { const f = files.find(f => f.name === href.split(/[\\/]/).pop()); if (f) blob = f; }
    if (!blob) throw new Error("the overlay image " + href + " is not inside the KMZ – add the image file too");
    const src = pixelsOf(await bitmapFromBlob(blob));
    // LatLonBox rotated by rot° (counter-clockwise) about its centre, in degrees space
    const cxl = (E + W) / 2, cyl = (N + S) / 2, t = rot * D2R, hw = (E - W) / 2, hh = (N - S) / 2;
    const rp = (dx, dy) => [cxl + dx * Math.cos(t) - dy * Math.sin(t), cyl + dx * Math.sin(t) + dy * Math.cos(t)];
    const tl = rp(-hw, hh), tr = rp(hw, hh), bl = rp(-hw, -hh);
    const aff = [tl[0], (tr[0] - tl[0]) / src.w, (bl[0] - tl[0]) / src.h, tl[1], (tr[1] - tl[1]) / src.w, (bl[1] - tl[1]) / src.h];
    return { src, aff, def: CRS.WGS84, why: "KML ground overlay (WGS84)" };
  }

  async function fromGeoTiff(file) {
    if (!window.GeoTIFF) await loadScript("https://cdn.jsdelivr.net/npm/geotiff@2.1.3");
    if (!window.GeoTIFF) throw new Error("the GeoTIFF reader could not be loaded – export the image as JPG/PNG with a world file instead");
    const tiff = await GeoTIFF.fromBlob(file), im = await tiff.getImage();
    const W0 = im.getWidth(), H0 = im.getHeight(), s = Math.min(1, MAXPX / Math.max(W0, H0));
    const w = Math.max(1, Math.round(W0 * s)), h = Math.max(1, Math.round(H0 * s));
    let aff;
    try { const o = im.getOrigin(), r = im.getResolution(); aff = [o[0], r[0] / s, 0, o[1], 0, r[1] / s]; }
    catch (e) { throw new Error("this TIFF has no georeference – add its world file (.tfw)"); }
    const rgb = await im.readRGB({ interleave: true, width: w, height: h });
    const px = new Uint8ClampedArray(w * h * 4);
    for (let i = 0, j = 0; i < w * h; i++, j += 3) { px[i * 4] = rgb[j]; px[i * 4 + 1] = rgb[j + 1]; px[i * 4 + 2] = rgb[j + 2]; px[i * 4 + 3] = 255; }
    const gk = im.geoKeys || {}, code = gk.ProjectedCSTypeGeoKey || gk.GeographicTypeGeoKey;
    return { src: { w, h, px, scale: s }, aff, def: code && code !== 32767 ? epsgDef(code) : null, code };
  }

  /* files: File[]; opts: {crs: "AUTO"|"WGS84"|"WEBMERC"|"UTM"|"SLD99"|"KANDAWALA", utm, near:[lat,lng]} */
  PD.loadBaseMap = async function (files, opts = {}) {
    files = [...files];
    const by = k => files.find(f => k.includes(ext(f)));
    let r = null;
    const kmz = by(["kmz"]), kml = by(["kml"]), tif = by(["tif", "tiff"]), img = by(IMG), wld = by(WLD), prj = by(["prj"]);
    if (kmz) {
      const zip = await JSZip.loadAsync(kmz), kn = Object.keys(zip.files).find(n => n.toLowerCase().endsWith(".kml"));
      if (!kn) throw new Error("no .kml inside the KMZ");
      r = await fromKml(await zip.file(kn).async("string"), files, zip);
    } else if (kml) r = await fromKml(await kml.text(), files, null);
    else if (tif && !wld) r = await fromGeoTiff(tif);
    else if ((img || tif) && wld) {
      const f = img || tif;
      if (tif && !img) { const g = await fromGeoTiff(tif); r = { ...g, aff: (a => [a[0], a[1] / g.src.scale, a[2] / g.src.scale, a[3], a[4] / g.src.scale, a[5] / g.src.scale])(parseWorld(await wld.text())) }; }
      else { const src = pixelsOf(await bitmapFromBlob(f)), a = parseWorld(await wld.text()); r = { src, aff: [a[0], a[1] / src.scale, a[2] / src.scale, a[3], a[4] / src.scale, a[5] / src.scale], def: null }; }
    } else if (img) throw new Error("a JPG/PNG needs its world file (.jgw / .pgw / .wld) – select both files together");
    else throw new Error("choose a GeoTIFF, an image with its world file, or a KMZ");
    let prjDef = r.def || null;
    if (!prjDef && prj) { const t = await prj.text(); try { proj4(t, CRS.WGS84); prjDef = t; } catch (e) { /* unknown WKT */ } }
    const crs = r.why && r.def === CRS.WGS84 ? { def: CRS.WGS84, why: r.why } : pickCrs(opts.crs, prjDef, r.aff, r.src.w, r.src.h, opts);
    const T = transformer(crs.def);
    const wp = warp(r.src, r.aff, T.toLL, T.fromLL);
    const blob = await new Promise(res => wp.canvas.toBlob(res, "image/png"));
    return { blob, bounds: wp.bounds, info: `${r.src.w}×${r.src.h} px · coordinate system ${crs.why}`, name: (img || tif || kmz || kml).name };
  };

  /* remember the last base map in this browser (IndexedDB; silently skipped where unavailable) */
  function idb() {
    return new Promise((res, rej) => { try { const q = indexedDB.open("pipeline-basemap", 1); q.onupgradeneeded = () => q.result.createObjectStore("m"); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); } catch (e) { rej(e); } });
  }
  PD.saveBaseMap = async function (rec) {
    try { const db = await idb(); await new Promise((res, rej) => { const t = db.transaction("m", "readwrite"); rec ? t.objectStore("m").put(rec, "last") : t.objectStore("m").delete("last"); t.oncomplete = res; t.onerror = () => rej(t.error); }); } catch (e) { /* no storage */ }
  };
  PD.restoreBaseMap = async function () {
    try { const db = await idb(); return await new Promise(res => { const q = db.transaction("m").objectStore("m").get("last"); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } catch (e) { return null; }
  };
})();
