#!/usr/bin/env python3
"""High-res valley floor imagery for the inner mountain ring (the 1-4 km band between the course and the ranges).

The near ring's mtn-near.webp is ~8 m/px (z14) and smears on the flat valley floor seen from the course. This builds a
north-up USGS The National Map orthoimagery (USDA NAIP, public domain) image at z16 (~1.7 m/px source), centre +/- HALF m,
in the same course aeqd frame / ring centre as scripts/build-mountains.py, and registers it in public/terrain/mtn-ring.json
as texValley (desktop 4096 px, phones 2048 px).
Run: python3 scripts/build-valley.py   (tiles cached in /workspace/sf-mtn-cache/usgsimg)
"""
import json, math, os, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np, cv2
from pyproj import Transformer

LAT0, LON0 = 46.246253966253704, -114.05068068772077
CACHE = "/workspace/sf-mtn-cache"
HALF, PX, Z = 3600.0, 4096, 16
meta = json.load(open("public/terrain/mtn-ring.json"))
CE, CN = meta["centre"]
inv = Transformer.from_crs(f"+proj=aeqd +lat_0={LAT0} +lon_0={LON0} +datum=WGS84 +units=m +no_defs", "EPSG:4326", always_xy=True)

def fetch(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 0: return path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    err = None
    for a in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "stockfarm-golf-terrain/1.0"})
            open(path, "wb").write(urllib.request.urlopen(req, timeout=40).read()); return path
        except Exception as e: err = e
    raise RuntimeError(f"{url}: {err}")

def tile_xy(lon, lat, z):
    n = 2 ** z
    return (lon + 180.0) / 360.0 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n

def usgs(z, x, y): return f"https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}"

lonA, latA = inv.transform(np.array([CE - HALF * 1.03, CE + HALF * 1.03] * 2), np.array([CN - HALF * 1.03] * 2 + [CN + HALF * 1.03] * 2))
x0, y0 = tile_xy(min(lonA), max(latA), Z); x1, y1 = tile_xy(max(lonA), min(latA), Z)
tx0, ty0, tx1, ty1 = int(x0), int(y0), int(x1), int(y1)
jobs = [(tx, ty) for ty in range(ty0, ty1 + 1) for tx in range(tx0, tx1 + 1)]
print("tiles", len(jobs), flush=True)
with ThreadPoolExecutor(8) as ex:
    paths = list(ex.map(lambda t: fetch(usgs(Z, t[0], t[1]), f"{CACHE}/usgsimg/{Z}/{t[0]}/{t[1]}"), jobs))
mos = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256, 3), np.uint8)
for (tx, ty), p in zip(jobs, paths):
    a = cv2.imread(p, cv2.IMREAD_COLOR)
    if a is None: continue
    mos[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = a
n = 2 ** Z * 256
mpp = 2 * HALF / PX
out = np.zeros((PX, PX, 3), np.uint8)
for r0 in range(0, PX, 256):
    rows = np.arange(r0, min(PX, r0 + 256))
    E, N = np.meshgrid(CE - HALF + (np.arange(PX) + 0.5) * mpp, CN + HALF - (rows + 0.5) * mpp)
    lon, lat = inv.transform(E, N)
    px = ((np.asarray(lon) + 180.0) / 360.0 * n - tx0 * 256 - 0.5).astype(np.float32)
    py = ((1 - np.arcsinh(np.tan(np.radians(np.asarray(lat)))) / np.pi) / 2 * n - ty0 * 256 - 0.5).astype(np.float32)
    out[r0:r0 + len(rows)] = cv2.remap(mos, px, py, cv2.INTER_AREA if False else cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
# same gentle grade as the ring imagery (slight saturation) so the seam to mtn-near.webp is invisible
f = out.astype(np.float32) / 255.0
hsv = cv2.cvtColor(f, cv2.COLOR_BGR2HSV); hsv[..., 1] = np.clip(hsv[..., 1] * 1.08, 0, 1)
out = np.clip(cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR) * 255, 0, 255).astype(np.uint8)
cv2.imwrite("public/tex/mtn-valley.webp", out, [cv2.IMWRITE_WEBP_QUALITY, 80])
cv2.imwrite("public/tex/mtn-valley-2k.webp", cv2.resize(out, (2048, 2048), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_WEBP_QUALITY, 82])
meta["texValley"] = {"path": "tex/mtn-valley.webp", "half": HALF, "mobile": "tex/mtn-valley-2k.webp"}
meta["sources"] = sorted(set(meta["sources"]))
json.dump(meta, open("public/terrain/mtn-ring.json", "w"), separators=(",", ":"))
print("valley", PX, "px", round(mpp, 2), "m/px", os.path.getsize("public/tex/mtn-valley.webp") // 1024, "KB", os.path.getsize("public/tex/mtn-valley-2k.webp") // 1024, "KB")
