#!/usr/bin/env python3
"""Real distant terrain ring for the Bitterroot Valley backdrop (Bitterroot Range W, Sapphire Mountains E).

Heights : USGS 3DEP (NED) via the AWS / Mapzen "Terrain Tiles" terrarium PNGs, z12 (~26 m posting here), public domain.
Imagery : USGS The National Map "USGS Imagery Only" orthoimagery (USDA NAIP), public domain.
Frame   : course aeqd (lat0/lon0/z0 of the prerender Frame) - the same E/N metres as public/holes/course-shared.json.

Output
  public/terrain/mtn-ring.bin  Int16 LE heights (decimetres above z0, earth curvature + refraction already applied
                               about the ring centre) for two polar rings, near (N1 x M1) then far (N2 x M2), ring-major.
  public/terrain/mtn-ring.json ring layout (centre, radii, counts) + texture extents.
  public/tex/mtn-near.webp     north-up imagery, centre +/- NEAR_HALF m
  public/tex/mtn-far.webp      north-up imagery, centre +/- FAR_HALF m
Run: python3 scripts/build-mountains.py   (tiles cached in /workspace/sf-mtn-cache)
"""
import io, json, math, os, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np, cv2
from pyproj import Transformer

LAT0, LON0, Z0 = 46.246253966253704, -114.05068068772077, 1200.0
CACHE = "/workspace/sf-mtn-cache"
R_EARTH, REFR = 6371000.0, 0.13
N1, R0, R1, ASP1 = 512, 900.0, 8000.0, 1.6
N2, R2, ASP2 = 2048, 50000.0, 3.5
NEAR_HALF, NEAR_PX = 8200.0, 2048
FAR_HALF, FAR_PX = 50500.0, 4096
DEM_Z = 12

aeqd = f"+proj=aeqd +lat_0={LAT0} +lon_0={LON0} +datum=WGS84 +units=m +no_defs"
inv = Transformer.from_crs(aeqd, "EPSG:4326", always_xy=True)

shared = json.load(open("public/holes/course-shared.json"))
mid = shared["mid"]
assert abs(shared["z0"] - Z0) < 1e-6
MID_H = np.frombuffer(__import__("base64").b64decode(mid["h"]), "<i2").astype(np.float32).reshape(mid["nv"], mid["nu"]) / mid["scale"]
ME0, MN0, MS = mid["e0"], mid["n0"], mid["step"]
ME1, MN1 = ME0 + (mid["nu"] - 1) * MS, MN0 + (mid["nv"] - 1) * MS
CE, CN = round((ME0 + ME1) / 2), round((MN0 + MN1) / 2)
print("ring centre E/N", CE, CN, "mid rect", ME0, ME1, MN0, MN1)

def fetch(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 0: return path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for a in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "stockfarm-golf-terrain/1.0"})
            data = urllib.request.urlopen(req, timeout=40).read()
            open(path, "wb").write(data); return path
        except Exception as e:
            err = e
    raise RuntimeError(f"{url}: {err}")

def tile_xy(lon, lat, z):
    n = 2 ** z
    x = (lon + 180.0) / 360.0 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return x, y

def mosaic(kind, z, lon0, lat0, lon1, lat1, url_fn, decode):
    """global tile-pixel mosaic covering the bbox; returns (array, px0, py0) with px = tileX*256"""
    x0, y0 = tile_xy(lon0, lat1, z); x1, y1 = tile_xy(lon1, lat0, z)
    tx0, ty0, tx1, ty1 = int(x0), int(y0), int(x1), int(y1)
    jobs = [(tx, ty) for ty in range(ty0, ty1 + 1) for tx in range(tx0, tx1 + 1)]
    print(kind, "z", z, "tiles", len(jobs))
    with ThreadPoolExecutor(8) as ex:
        paths = list(ex.map(lambda t: fetch(url_fn(z, t[0], t[1]), f"{CACHE}/{kind}/{z}/{t[0]}/{t[1]}"), jobs))
    first = decode(paths[0]); ch = first.shape[2] if first.ndim == 3 else 1
    out = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256) + ((ch,) if ch > 1 else ()), first.dtype)
    for (tx, ty), p in zip(jobs, paths):
        out[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = decode(p)
    return out, tx0 * 256, ty0 * 256

def dec_terrarium(p):
    a = cv2.imread(p, cv2.IMREAD_COLOR)[..., ::-1].astype(np.float64)
    return (a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768).astype(np.float32)
def dec_rgb(p):
    a = cv2.imread(p, cv2.IMREAD_COLOR)
    if a is None: a = np.zeros((256, 256, 3), np.uint8)
    return a

def ll_of_en(E, N):
    lon, lat = inv.transform(E, N); return np.asarray(lon), np.asarray(lat)

def sample(mos, z, lon, lat, interp=cv2.INTER_LINEAR):
    arr, px0, py0 = mos
    n = 2 ** z * 256
    px = ((lon + 180.0) / 360.0 * n - px0 - 0.5).astype(np.float32)
    py = ((1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * n - py0 - 0.5).astype(np.float32)
    sh = px.shape
    # cv2.remap needs < 32767 dims per call: work in rows
    pxf, pyf = px.reshape(-1, 1), py.reshape(-1, 1)
    outs = []
    for i in range(0, pxf.shape[0], 30000):
        outs.append(cv2.remap(arr, pxf[i:i + 30000], pyf[i:i + 30000], interp, borderMode=cv2.BORDER_REPLICATE))
    o = np.concatenate(outs, 0)
    return o.reshape(sh + arr.shape[2:])

# ---------------- bbox in lon/lat of the whole area ----------------
B = FAR_HALF * 1.45
corner_lon, corner_lat = ll_of_en(np.array([CE - B, CE + B, CE - B, CE + B]), np.array([CN - B, CN - B, CN + B, CN + B]))
LON0B, LON1B, LAT0B, LAT1B = corner_lon.min(), corner_lon.max(), corner_lat.min(), corner_lat.max()
print("bbox", LON0B, LAT0B, LON1B, LAT1B)

dem = mosaic("terrarium", DEM_Z, LON0B, LAT0B, LON1B, LAT1B,
             lambda z, x, y: f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png", dec_terrarium)
print("dem", dem[0].shape, float(dem[0].min()), float(dem[0].max()))

def dem_en(E, N):
    lon, lat = ll_of_en(E, N)
    return sample(dem, DEM_Z, lon, lat, cv2.INTER_CUBIC) - Z0

def mid_at(E, N):
    fu = np.clip((E - ME0) / MS, 0, mid["nu"] - 1.001).astype(np.float32); fv = np.clip((N - MN0) / MS, 0, mid["nv"] - 1.001).astype(np.float32)
    sh = fu.shape
    return cv2.remap(MID_H, fu.reshape(-1, 1), fv.reshape(-1, 1), cv2.INTER_LINEAR).reshape(sh)

def ground(E, N):
    """metres above z0 (no curvature). Inside the 10 m mid rect follow the mid grid (sunk 8 m under it past a 30 m margin, as the
    old backdrop did); outside it the 3DEP heights, with the edge offset faded out over 400 m so the join has no step."""
    E = np.asarray(E, np.float64); N = np.asarray(N, np.float64)
    h = dem_en(E, N).astype(np.float64)
    inside = (E > ME0) & (E < ME1) & (N > MN0) & (N < MN1)
    deep = (E > ME0 + 30) & (E < ME1 - 30) & (N > MN0 + 30) & (N < MN1 - 30)
    bE, bN = np.clip(E, ME0, ME1), np.clip(N, MN0, MN1)
    d = np.hypot(E - bE, N - bN)
    corr = (mid_at(bE, bN) - dem_en(bE, bN))
    w = np.clip(1 - d / 400.0, 0, 1); w = w * w * (3 - 2 * w)
    h = np.where(inside, mid_at(E, N) - np.where(deep, 8.0, 0.0), h + corr * w)
    return h

def ring_radii(r0, r1, n, asp):
    q = 1 + 2 * math.pi / n * asp
    m = int(math.ceil(math.log(r1 / r0) / math.log(q)))
    return r0 * (r1 / r0) ** (np.arange(m + 1) / m)

def ring_heights(radii, n, sub=5):
    """per vertex: max of 'sub' radial samples across the vertex's radial cell (keeps ridge crests on the silhouette)"""
    th = np.arange(n) * 2 * math.pi / n
    H = np.zeros((len(radii), n), np.float64)
    lr = np.log(radii)
    for k, r in enumerate(radii):
        lo = lr[max(k - 1, 0)] * 0.5 + lr[k] * 0.5 if k > 0 else lr[k]
        hi = lr[min(k + 1, len(radii) - 1)] * 0.5 + lr[k] * 0.5 if k < len(radii) - 1 else lr[k]
        rs = np.exp(np.linspace(lo, hi, sub)) if hi > lo else np.array([r])
        E = CE + np.outer(rs, np.sin(th)); N = CN + np.outer(rs, np.cos(th))
        g = ground(E, N)
        g_c = ground(CE + r * np.sin(th), CN + r * np.cos(th))
        # crest-preserving: lift toward the cell max only where the cell holds a higher point (never below the true centre height)
        H[k] = np.maximum(g_c, g.max(0) * 0.85 + g_c * 0.15) if r > 3000 else g_c
    curv = (radii ** 2 / (2 * R_EARTH) * (1 - REFR))[:, None]
    return H - curv

rad1 = ring_radii(R0, R1, N1, ASP1)
rad2 = ring_radii(R1, R2, N2, ASP2)
print("near rings", len(rad1), "x", N1, " far rings", len(rad2), "x", N2, "verts", len(rad1) * N1 + len(rad2) * N2)
H1 = ring_heights(rad1, N1)
H2 = ring_heights(rad2, N2)
# far ring's first circle sits exactly on the near ring's outer circle: interpolate it from the near ring (no T-junction crack)
o = H1[-1]; t = np.arange(N2) * N1 / N2; i0 = np.floor(t).astype(int); f = t - i0
H2[0] = o[i0 % N1] * (1 - f) + o[(i0 + 1) % N1] * f
print("height range (m above z0)", float(H2.min()), float(H2.max()))

os.makedirs("public/terrain", exist_ok=True)
allh = np.concatenate([H1.ravel(), H2.ravel()])
np.clip(np.round(allh * 10), -32767, 32767).astype("<i2").tofile("public/terrain/mtn-ring.bin")

# ---------------- imagery ----------------
def usgs(z, x, y): return f"https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}"
def en_image(half, px, z, kind):
    lonA, latA = ll_of_en(np.array([CE - half * 1.05, CE + half * 1.05, CE - half * 1.05, CE + half * 1.05]), np.array([CN - half * 1.05] * 2 + [CN + half * 1.05] * 2))
    mos = mosaic(kind, z, lonA.min(), latA.min(), lonA.max(), latA.max(), usgs, dec_rgb)
    mpp = 2 * half / px
    out = np.zeros((px, px, 3), np.uint8)
    for r0 in range(0, px, 256):
        rows = np.arange(r0, min(px, r0 + 256))
        E, N = np.meshgrid(CE - half + (np.arange(px) + 0.5) * mpp, CN + half - (rows + 0.5) * mpp)
        lon, lat = ll_of_en(E, N)
        out[r0:r0 + len(rows)] = sample(mos, z, lon, lat, cv2.INTER_AREA if False else cv2.INTER_LINEAR)
    return out

def grade(img):
    # gentle: imagery already carries its light; slight contrast + saturation for crisp distant read
    f = img.astype(np.float32) / 255.0
    hsv = cv2.cvtColor(f, cv2.COLOR_BGR2HSV); hsv[..., 1] = np.clip(hsv[..., 1] * 1.08, 0, 1)
    f = cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR)
    return np.clip(f * 255, 0, 255).astype(np.uint8)

if "--no-tex" not in sys.argv:
    near = grade(en_image(NEAR_HALF, NEAR_PX, 14, "usgsimg"))
    cv2.imwrite("public/tex/mtn-near.webp", near, [cv2.IMWRITE_WEBP_QUALITY, 82])
    far = grade(en_image(FAR_HALF, FAR_PX, 12, "usgsimg"))
    cv2.imwrite("public/tex/mtn-far.webp", far, [cv2.IMWRITE_WEBP_QUALITY, 80])
    cv2.imwrite("public/tex/mtn-far-2k.webp", cv2.resize(far, (2048, 2048), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_WEBP_QUALITY, 82])  # phones: 1/4 the GPU memory

meta = {"note": "Polar terrain rings about (centre E/N, course aeqd metres). Heights: Int16 LE decimetres above z0 with earth curvature (k=0.13) applied about the centre; near ring then far ring, ring-major (ring k, azimuth i: angle i*2pi/n clockwise from north, E = cE + r sin, N = cN + r cos).",
        "sources": ["USGS 3DEP (NED) elevation via AWS Terrain Tiles (terrarium z12)", "USGS The National Map orthoimagery (USDA NAIP)"],
        "z0": Z0, "centre": [CE, CN], "bin": "terrain/mtn-ring.bin",
        "near": {"n": N1, "radii": [round(float(r), 2) for r in rad1]},
        "far": {"n": N2, "radii": [round(float(r), 2) for r in rad2]},
        "texNear": {"path": "tex/mtn-near.webp", "half": NEAR_HALF}, "texFar": {"path": "tex/mtn-far.webp", "half": FAR_HALF, "mobile": "tex/mtn-far-2k.webp"},
        "mid": [ME0, MN0, ME1, MN1]}
json.dump(meta, open("public/terrain/mtn-ring.json", "w"), separators=(",", ":"))
for p in ["public/terrain/mtn-ring.bin", "public/tex/mtn-near.webp", "public/tex/mtn-far.webp", "public/tex/mtn-far-2k.webp"]:
    if os.path.exists(p): print(p, os.path.getsize(p) // 1024, "KB")
