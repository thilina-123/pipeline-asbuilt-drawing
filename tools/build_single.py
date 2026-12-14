"""Build one self-contained HTML file of the app: dist/pipeline-asbuilt-drawing.html
CSS, the app's JavaScript and the base-map data are put inside the file.
Leaflet, JSZip, proj4, jsPDF and pdf.js still load from the jsDelivr CDN (internet needed)."""
import json, os, re, sys
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
R = lambda p: open(os.path.join(root, p), encoding="utf-8").read()
html = R("index.html")
html = html.replace('<link rel="stylesheet" href="css/style.css">', "<style>\n" + R("css/style.css") + "\n</style>")
bm = {"basemap/index.json": json.loads(R("basemap/index.json"))}
for a in bm["basemap/index.json"]:
    bm[a["file"]] = json.loads(R(a["file"]))
data = "<script>window.PD_BASEMAP = " + json.dumps(bm, separators=(",", ":")).replace("</", "<\\/") + ";</script>"
def inline(m):
    src = m.group(1)
    return "<script>\n" + R(src).replace("</script", "<\\/script") + "\n</script>"
html = re.sub(r'<script src="(js/[^"]+)"></script>', inline, html)
html = html.replace("<script>\n" + R("js/lib.js").replace("</script", "<\\/script"), data + "\n<script>\n" + R("js/lib.js").replace("</script", "<\\/script"), 1)
out = os.path.join(root, "dist", "pipeline-asbuilt-drawing.html")
os.makedirs(os.path.dirname(out), exist_ok=True)
open(out, "w", encoding="utf-8").write(html)
print(out, round(len(html.encode()) / 1024), "KB", "| local refs left:", re.findall(r'(?:src|href)="(?!https?:|#|data:)[^"]+"', html))
