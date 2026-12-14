# Pipeline As-Built Drawing System

Web application that turns a **road shapefile** + **DPR (Daily Progress Report) measurements** into an
AutoCAD-style **water-supply pipeline As-Built drawing** (DXF + PDF), in the NWSDB / Greater Monaragala WSP
"Athimale Zone" drawing standard.

Everything runs in the browser – no server, no installation. Your files never leave your computer.

**Live app:** https://thilina-123.github.io/pipeline-asbuilt-drawing/ (DPR reading with your own Anthropic API key)

**Inside Claude:** the same app also runs as a Claude artifact; there the DPRs are read with the viewer's own Claude account, so no API key is needed (DXF is downloaded inside a .zip there).

## How to use – භාවිත කරන ආකාරය

1. **Upload Road Shapefile** – choose a `.zip`, or the `.shp` + `.prj` files. The road lines are shown on the map
   (street map or satellite). Two road-edge lines (e.g. LEFT / RITE) or one centre line; WGS84 or projected.
   *Shapefile එක Upload කරන්න – මාර්ගය සිතියම මත පෙන්වයි.*
2. **Select Starting Point** – press *Click on map to set the start point* and click on the road where the
   pipeline starts (e.g. the gate valve). The point snaps to the nearest road line. Enter the DPR chainage of that
   point, choose the pipe side (Auto = outside the road, or R.H.S / L.H.S) and reverse the direction if needed.
   *Pipeline ආරම්භ වන ස්ථානය Map එක මත Click කරන්න.*
3. **Upload DPR PDF** – drop the scanned DPR PDF, enter your Anthropic API key (console.anthropic.com) and press
   *Read DPR with AI & draw*. Claude reads every page (DPR no, date, side, chainage, pipe dia / material / class /
   length, fittings with their chainage from the sketch, tie measurements to road edge or centre, culverts, branch
   washouts) and the drawing is generated at once. The clicked start point becomes the first DPR chainage.
   The key is sent only from your browser to api.anthropic.com.
   *DPR PDF එක Upload කරන්න – AI එක සියලු පිටු කියවා Drawing එක ස්වයංක්‍රීයව සාදයි.*
4. **Check / edit DPR data** (optional) – everything the AI read appears in editable tables. You can also enter DPRs by hand with *Quick DPR*: from / to chainage (or pipe length), pipe diameter, material, SDR,
   tie distances (from road edge or road centre) and fittings (`chainage, type, label`). The tables (Pipes,
   Fittings, Ties, Culverts, DPR list, Title block) can be edited directly. Ties can be pasted as CSV.
   *අවශ්‍ය නම් DPR මිනුම් පරීක්ෂා කර නිවැරදි කරන්න.*
5. **Drawing & Export** – the pipeline is drawn live along the road alignment at the measured offset, with
   the Athimale legend symbols. Download **DXF** (opens in AutoCAD; for DWG use *Save As → DWG*) and **PDF**.
   *DXF සහ PDF Download කරන්න.*

Save / load the whole job with **Save project JSON / Import project JSON**. The JSON format is the same as the
`project.json` produced by the *pipeline-asbuilt-drawing* Claude skill (which reads handwritten DPR scans), so a
DPR set read by Claude can be imported directly.

## Editing and measuring (map toolbar)
- **Select / move symbols** – drag a symbol along the pipe; click it to change chainage, type, label, rotation, JD tag, branch length, or delete it.
- **Add symbol** – choose the type (gate / section / washout / air valve, reducer, flange adaptor, flow meter, tee, bend, coupling, stub, end cap…) and click on the pipe.
- **Edit pipeline route** – drag the route handles; click to add a route point; right-click a handle to remove it.
- **Measure** – distance, pipeline length between two points, road width, pipe offset from the road edge and from the centre line. *Add this label to the drawing* puts the measurement on the plan sheets, DXF and PDF.
- DPR tie measurements (road edge / centre line / shoulder → pipe) are drawn as dimension lines on the plan sheets (can be switched off).

## Drawing output
- Key plan (KP01): title, north arrow, whole network, chainages, fittings, JD tags, legend, notes.
- Plan sheets (PLnn, A3, 1:1000 or smaller to fit): road edges, pipe polyline with width (narrower than the road),
  symbols, fanned-out labels, north arrow rotated to true north, legend, key-plan inset, chainage strip, match lines.
- Fittings schedule (SC) and DPR register (DR).
- PDF in A3, A1 or A0.
- DXF R12 with layers (`ROAD-EDGE`, `PIPE-<dia>-<material>[-SDR]`, `FITTINGS`, `TEXT-*`, `TIE-MEASURE`, …) and
  blocks (`WASHOUT_VALVE`, `AIR_VALVE`, `SECTION_VALVE`, `REDUCER`, `PE_FLANGE_ADAPTOR`, `FLOW_METER`, `JD_TAG`,
  `NORTH_ARROW`, …). Model space holds the real-coordinate drawing (UTM metres) with the sheets laid out beside it.

## Pipe position
pipe point = road line at (start + chainage − start chainage) + offset to the pipe side.
Offset = tie distance from the road edge, or (distance from centre − half road width measured between the two
edge lines). Between ties the offset is interpolated.

## Run locally
Open `index.html` in a browser (internet needed only for the map tiles and the libraries from jsDelivr:
Leaflet, JSZip, proj4, jsPDF, pdf.js) and for the AI reading (api.anthropic.com).

## Files
`index.html`, `css/style.css`, `js/lib.js` (shapefile, projection, geometry, symbols, DXF writer, PDF renderer),
`js/sheets.js` (pipeline engine + sheet layout), `js/ai.js` (DPR PDF → Claude vision → pipeline data), `js/app.js` (user interface).


## Undo / Redo and the Symbol editor

- **↶ Undo / ↷ Redo** (toolbar, or Ctrl+Z / Ctrl+Y): steps back through every change, including adding, moving, rotating or deleting symbols, route edits, labels and table edits.
- **✎ Symbol editor**: draw your own symbol with lines, rectangles, circles, filled shapes and text on a 1 mm grid. The red cross is the insertion point on the pipe. You can also start from a copy of an existing symbol.
  - **Save** stores the symbol as a DXF block named `U_<NAME>`.
  - Saved symbols appear in **Add symbol**, marked ★. They are drawn on the map and in the PDF, and are added to the legend automatically.
  - Saved symbols are kept in the project JSON.


## Base map image (works inside Claude too)

Pages inside Claude cannot load online map tiles. Instead, load your own georeferenced image under **Step 1 ▸ Base map**. Accepted files:

- a GeoTIFF;
- a JPG/PNG with its world file (.jgw / .pgw / .wld), plus a .prj if you have one;
- a KMZ/KML ground overlay.

The coordinate system is detected automatically. You can also choose it: Web Mercator, WGS84, UTM, SLD99 (EPSG:5235) or Kandawala (EPSG:5234). The image is re-projected in the browser and remembered in this browser.

To make one in QGIS: add Google Satellite or ESRI imagery as XYZ Tiles. Then use *Project ▸ Import/Export ▸ Export Map to Image* with *Append georeference information* ticked. This gives a .png + .pgw.

### Tile server (Portable Basemap Server)

Start PBS on your computer and start a service in it. In the GitHub version, paste the service URL, for example `http://localhost:7080/PBS/rest/services/MyPBSService1/MapServer`, then click **Connect tile server**. ArcGIS MapServer URLs and XYZ templates (`…/{z}/{x}/{y}.png`) also work. Pages inside Claude block every tile server, including one on your own computer, so use an image file there instead.

## Built-in OpenStreetMap base map (works inside Claude)

`basemap/*.json` holds OpenStreetMap features for each project area: roads, buildings, water and land use. The data is © OpenStreetMap contributors (ODbL). The files are published with the app, so the map also shows inside Claude, where online tiles are blocked. After a road shapefile is loaded, the app draws the area that covers it under the road and pipe.

To add a new area, add its bbox `[south, west, north, east]` to `basemap/requests.json` and push. The *Build OpenStreetMap base map data* GitHub Action downloads the data through the Overpass API and commits it.

## Athimale symbols, crossings, junction details and measurement layers

- **"E" type culvert**: a bracket on each road edge with the ends turned outward (Athimale legend). Other culvert types are drawn as lines across the road.
  - Each culvert can get a **CC sheet**: a side elevation with DI D/F bends, an air valve tee, a washout tee and a washout chamber plan.
- **Road crossing**: a sleeve box across the road with the crossing pipe. The app reports the road length crossed, the angle, the pipe-to-edge distance and the sleeve.
- **Junction details (JD1, JD2 …)**: JD sheets with 6 panels per sheet, built from templates taken from the Athimale JD sheet:
  - reducing tee + section valve;
  - tee + section valve;
  - tee + stub flange end;
  - flow meter assembly, L.H.S / R.H.S;
  - road crossing.
  JD tags on fittings create a detail automatically. Every text can be edited in the *Junctions (JD)* tab.
- **Map layers** (layer box, top right):
  - road edge, road centre line, road engineering line;
  - pipeline alignment;
  - pipeline offset measurements (DPR ties);
  - road crossings, culverts, JD;
  - fittings, measurement labels.
  The DXF has matching layers: CENTRE-LINE, ENG-LINE, ROAD-CROSSING, CULVERT, JD-DETAIL, CULVERT-DETAIL, TIE-MEASURE.
- **Pipe offset tool**: shows the distance from the road edge, centre line and engineering line, the road width and the DPR value.
- **Map controls**:
  - full screen;
  - zoom to the pipeline;
  - zoom in and out, and typing an exact zoom level (up to 23);
  - go to a chainage;
  - status bar with coordinates, chainage and offsets.
- **PDF preview** is drawn inside the page (pdf.js), so it works in any browser and inside Claude. It also has *Download PDF* and *Open in new tab*.

### KML / KMZ road lines
Step 1 also accepts Google Earth **KML / KMZ** files. Every Placemark with a path (LineString, MultiGeometry, polygon ring or gx:Track) becomes one road line, named after the Placemark. Draw the two road edges as two paths (for example LEFT / RITE), or one centre-line path. Points and pins are ignored.

## DPR reading and analysis

After **Read DPR with AI** the app shows a **DPR analysis report** in step 3:

- **Every page** gets a status (green = read, amber = partly readable or nothing reported, red = not read). Click a page to see it next to the problems found on it. **Re-read problem pages** sends only those pages, plus their neighbours, to the AI again.
- **Totals**: chainage range and road length covered, pipeline length by diameter and material (from chainage), the length written on the DPRs, branch length, road width written, fittings by type, ties, road crossings, culverts and junctions.
- **Read from the DPRs**: road crossings (sleeve, angle, pipe diameter), junctions (they become JD details), legend symbols with their meanings, and technical notes.
- **No guessing**: the AI must list anything it cannot read or identify as *Not identified*, with the page and what is written. Every value it is not sure of is marked **check**. Those rows are red in the tables and are **not drawn until you confirm them** (✓) or correct them.
- **Computed checks** (not AI):
  - pipe length written vs chainage;
  - fittings outside their DPR range;
  - tie distances outside 0–30 m, or sudden jumps;
  - a pipe size change with no reducer or tee;
  - chainage gaps and overlaps;
  - DPRs read with low confidence.
The report is saved in the project JSON.

## Single HTML file

`dist/pipeline-asbuilt-drawing.html` is the whole app in one file: the CSS, all the JavaScript and the base-map data are inside it. Double-click it to open it in Chrome or Edge; no server is needed. The map and PDF libraries still load from the internet (jsDelivr), and DPR reading in this file uses your own Anthropic API key. To rebuild it, run `python3 tools/build_single.py`.
