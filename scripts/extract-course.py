#!/usr/bin/env python3
"""Extract real Stock Farm Club 18 holes (Front 9 Holes 1-9 + Back 9 Holes 10-18) data + imagery for the game.

Per hole -> public/holes/hole-{n}.json and public/tex/hole{n}-naip.jpg
Shared   -> public/holes/course-shared.json (10 m mid-ring + 300 m Bitterroot/Sapphire backdrop heights, north-up E/N grids)
            public/tex/mid.jpg, public/tex/backdrop.jpg (north-up imagery for those grids, shared by every hole)
            public/front9-manifest.json (par, stroke index, card yardages per tee)

Sources (read-only):
  /workspace/andrew-tanners-stock-farm/data/terrain/stock-farm/heights.i16 - USGS 3DEP bare-earth course raster (2 m), near 10 m grid,
  /workspace/golf-app-design/prerender  -
                                          course surface masks from OSM + NAIP (ids/turf/x3d/water), lidar trees (trees.npz), hole pins (cfg pin_xy)
  /workspace/stockfarm-vr/web/public/greens/hole-{n}.json + hole-{n}-vr.jpg - 0.5 m lidar green surfaces + VR photoreal green renders
  /workspace/stockfarm-vr/web/public/elevation/hole-{n}.json                 - mapped tee boxes + centerlines
  /workspace/andrew-tanners-stock-farm/data/scorecards/stock-farm.json       - par, stroke index, Copper/Gold/Silver card yardages
  /workspace/andrew-tanners-stock-farm/data/terrain/stock-farm               - NAIP imagery + 10/50 m DEM / imagery for the surroundings
Run with: /workspace/golf-app-design/prerender/pyenv/bin/python scripts/extract-course.py [holes...]
"""
import sys, json, base64, math, os
import numpy as np, cv2
from scipy import ndimage
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
PR = "/workspace/golf-app-design/prerender"
VR = "/workspace/stockfarm-vr/web/public"
TER = "/workspace/andrew-tanners-stock-farm/data/terrain/stock-farm"
sys.path.insert(0, PR + "/scripts")
from geo import Frame, lonlat_to_merc
from pyproj import Transformer

HOLES = [int(a) for a in sys.argv[1:]] or list(range(1, 19))
os.makedirs("public/holes", exist_ok=True); os.makedirs("public/tex", exist_ok=True); os.makedirs("tmp-verify", exist_ok=True)
def rdir(n): return PR + ("/renders/v6-3d-hole-1" if n == 1 else f"/renders/v6f9-hole-{n}")
def cfg_of(n): return json.load(open(PR + "/configs/v5-hole-1.json" if n == 1 else rdir(n) + "/cfg.json"))
cfg1 = cfg_of(1)
F = Frame(cfg1["lat0"], cfg1["lon0"], cfg1["z0"])
SC = json.load(open("/workspace/andrew-tanners-stock-farm/data/scorecards/stock-farm.json"))
CARD = {t["color"]: t["holeYardages"] for t in SC["tees"] if t["id"] in ("stock-farm-usga-copper-m", "stock-farm-usga-gold-m", "stock-farm-usga-silver-m")}
meta = json.load(open(TER + "/meta.json"))

def b64i16(a, scale):
    return base64.b64encode(np.clip(np.round(np.asarray(a) * scale), -32767, 32767).astype("<i2").tobytes()).decode()

# ---------- course-wide USGS 3DEP bare-earth course raster (2 m posting, cm precision; the raster the VR app's yardages use) ----------
# NB: cross-checked at all nine pins against the independent 0.5 m lidar greens and the 10 m 3DEP grid (agree within ~1 m).
TM = meta["terrain"]
TH = np.fromfile(TER + "/" + TM["heights"], "<i2").astype(np.float32).reshape(TM["rows"], TM["cols"]) / 100.0 + TM["baseM"]
NM = meta["near"]
NH = np.fromfile(TER + "/" + NM["heights"], "<i2").astype(np.float32).reshape(NM["rows"], NM["cols"]) + NM["baseM"]
hx0, hx1, hy0, hy1, hres = cfg1["hr"]  # extent of the course surface masks
def _ter_px(lon, lat):
    X, Y = lonlat_to_merc(np.asarray(lon), np.asarray(lat))
    px = (X - TM["minX"]) / (TM["maxX"] - TM["minX"]) * TM["cols"] - 0.5
    py = (TM["maxY"] - Y) / (TM["maxY"] - TM["minY"]) * TM["rows"] - 0.5
    return px, py
def dem_ll(lon, lat, order=3):
    px, py = _ter_px(lon, lat)
    return ndimage.map_coordinates(TH, [np.ravel(py), np.ravel(px)], order=order, mode="nearest").reshape(np.shape(lon))
def in_dem(lon, lat, pad=4):
    px, py = _ter_px(lon, lat)
    return (px > pad) & (py > pad) & (px < TM["cols"] - 1 - pad) & (py < TM["rows"] - 1 - pad)
def near_ll(lon, lat):
    c = (np.asarray(lon) - NM["west"]) / (NM["east"] - NM["west"]) * NM["cols"] - 0.5
    r = (NM["north"] - np.asarray(lat)) / (NM["north"] - NM["south"]) * NM["rows"] - 0.5
    return ndimage.map_coordinates(NH, [np.ravel(r), np.ravel(c)], order=1, mode="nearest").reshape(np.shape(lon))
def zEN(e, n):
    """metres relative to z0 at local E/N"""
    e = np.asarray(e, np.float64); n = np.asarray(n, np.float64)
    lon, lat = F.lonlat(e, n)
    out = dem_ll(np.asarray(lon), np.asarray(lat)) - F.z0
    return out if np.ndim(out) else float(out)

# ---------- course-wide surface masks (identical in every render dir) ----------
R1 = rdir(1)
ids = np.asarray(Image.open(R1 + "/ids_hr.png")); M_bunker = ids[..., 0].copy(); M_green = ids[..., 1].copy(); del ids
t_ = np.asarray(Image.open(R1 + "/turf_hr.png")); M_turf = t_[..., 0].copy(); M_fair = t_[..., 1].copy(); del t_
xa = np.asarray(Image.open(R1 + "/x3d_a.png")); M_tee = xa[..., 0].copy(); M_fringe = xa[..., 1].copy(); M_fescue = xa[..., 2].copy(); del xa
xb = np.asarray(Image.open(R1 + "/x3d_b.png")); M_cart = xb[..., 2].copy(); del xb
M_water = np.load(R1 + "/water_hr.npy").astype(np.float32)
NAMES = ["native", "rough", "fairway", "tee", "green", "fringe", "bunker", "fescue", "cart", "water"]
# Satellite-traced surfaces (scripts/trace-surfaces.py) replace the OSM fairway / rough / bunker polygons, which were badly off.
TRACED = "course-data/traced-surfaces.png"
M_traced = np.asarray(Image.open(TRACED)) if os.path.exists(TRACED) else None
def classes_at(E1, N1):
    pc = (E1 - hx0) / hres - 0.5; pr = (hy1 - N1) / hres - 0.5
    if M_traced is not None:
        r_ = np.clip(np.round(pr).astype(int), 0, M_traced.shape[0] - 1); c_ = np.clip(np.round(pc).astype(int), 0, M_traced.shape[1] - 1)
        return M_traced[r_, c_].astype(np.uint8)
    def ch(a, s=255.0): return ndimage.map_coordinates(a, [pr, pc], order=1, mode="nearest").astype(np.float32) / s
    S = np.zeros(E1.shape, np.uint8)
    S[ch(M_fescue) > 0.35] = 7; S[ch(M_turf) > 0.5] = 1; S[ch(M_fair) > 0.5] = 2; S[ch(M_tee) > 0.5] = 3
    S[ch(M_fringe) > 0.5] = 5; S[ch(M_green) > 0.5] = 4; S[ch(M_cart) > 0.5] = 8; S[ch(M_bunker) > 0.5] = 6
    S[ch(M_water, 1.0) > 0.5] = 9
    return S

# ---------- wide 50 m USGS DEM ----------
WM = meta["wide"]
WA = np.fromfile(TER + "/wide-heights.i16", "<i2").astype(np.float32).reshape(WM["rows"], WM["cols"]) + WM["baseM"]
def wide_at(lon, lat, north_first):
    c = (np.asarray(lon) - WM["west"]) / (WM["east"] - WM["west"]) * (WM["cols"] - 1)
    rr = (np.asarray(lat) - WM["south"]) / (WM["north"] - WM["south"]) * (WM["rows"] - 1)
    if north_first: rr = (WM["rows"] - 1) - rr
    return ndimage.map_coordinates(WA, [np.ravel(rr), np.ravel(c)], order=1, mode="nearest").reshape(np.shape(lon))
plon, plat = F.lonlat(-258.0, 629.0); zref = float(zEN(-258.0, 629.0)) + F.z0
NF = abs(float(wide_at(np.array([plon]), np.array([plat]), True)[0]) - zref) < abs(float(wide_at(np.array([plon]), np.array([plat]), False)[0]) - zref)
print("wide DEM north-first:", NF)

# ---------- imagery ----------
def load(path): return cv2.cvtColor(cv2.imread(path, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB).astype(np.float32) / 255
IMG = load(TER + "/imagery.jpg"); NEAR = load(TER + "/near-imagery.jpg"); WIDE = load(TER + "/wide-imagery.jpg")
def sample_course(lon, lat):
    t = meta["terrain"]; H, W = IMG.shape[:2]
    X, Y = lonlat_to_merc(lon, lat)
    px = (X - t["minX"]) / (t["maxX"] - t["minX"]) * W - 0.5; py = (t["maxY"] - Y) / (t["maxY"] - t["minY"]) * H - 0.5
    inside = (px >= 0) & (py >= 0) & (px <= W - 1) & (py <= H - 1)
    return cv2.remap(IMG, px.astype(np.float32), py.astype(np.float32), cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT), inside
def sample_ll(img, spec, lon, lat):
    H, W = img.shape[:2]
    px = (lon - spec["west"]) / (spec["east"] - spec["west"]) * W - 0.5; py = (spec["north"] - lat) / (spec["north"] - spec["south"]) * H - 0.5
    inside = (px >= 0) & (py >= 0) & (px <= W - 1) & (py <= H - 1)
    return cv2.remap(img, px.astype(np.float32), py.astype(np.float32), cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT), inside
def grade(rgb, sat=1.18, con=1.07, warm=(1.03, 1.0, 0.93), gain=1.04):
    lum = rgb.mean(-1, keepdims=True); rgb = lum + (rgb - lum) * sat; rgb = (rgb - 0.45) * con + 0.45
    return np.clip(rgb * np.array(warm, np.float32) * gain, 0, 1)
def save(rgb, path, q):
    Image.fromarray((np.clip(rgb, 0, 1) * 255 + 0.5).astype(np.uint8)).save(path, quality=q, optimize=True, progressive=True)
    print("  ", path, rgb.shape[1], "x", rgb.shape[0], os.path.getsize(path) // 1024, "KB")

TREES = dict(np.load(PR + "/data-course/trees.npz"))  # course-wide lidar canopy
# Cross-check every lidar tree against the satellite: drop clamped-height outliers (45 m 'trees' are lidar noise) and any 'tree'
# whose crown footprint is open mown turf in the imagery (removed since the 2019 flight, or a spurious return).
if os.path.exists("course-data/open-turf.png"):
    OT = cv2.GaussianBlur((np.asarray(Image.open("course-data/open-turf.png")) > 127).astype(np.float32), (0, 0), 1.4 / hres)
    pc_ = ((TREES["x"] - hx0) / hres - 0.5).round().astype(int); pr_ = ((hy1 - TREES["y"]) / hres - 0.5).round().astype(int)
    ins = (pc_ >= 0) & (pr_ >= 0) & (pc_ < OT.shape[1]) & (pr_ < OT.shape[0])
    ot = np.zeros(len(pc_), np.float32); ot[ins] = OT[pr_[ins], pc_[ins]]
    bad = (TREES["h"] > 40) | (ot > 0.7)
    print("lidar trees dropped by the satellite check:", int(bad.sum()), "of", len(bad), "(on open turf:", int((ot > 0.7).sum()), ")")
    TREES = {k: v[~bad] for k, v in TREES.items()}
TEE_ORDER = [("copper", "Copper"), ("gold", "Gold"), ("silver", "Silver")]
manifest = {"course": "Stock Farm Club", "place": "Hamilton, Montana", "designer": SC.get("designer"), "nine": "Full 18", "holes": []}
corridors_en = []

# Hole 2: the elevation json mapped a single tee box (pad A, 359 yd) so Copper/Gold/Silver all started on it. Pad A sits inside a grove of real
# 8-14 m pines (lidar canopy + NAIP agree) 8-35 m ahead of it, so a driver along the fairway line hits trees at ~20 m. The satellite-traced tee
# masks show four pads in a row; pads B (379 yd to the pin, the back tee the traced centerline starts from) and C (357 yd) match the card
# (Copper 375, Gold/Silver 355) as well as pad A does and both have a clear line to the fairway. Centres in course E/N metres (tee-mask centroids).
TEE_PADS = {2: [(-252.63, 535.08), (-245.72, 513.15)]}
# Tee pads re-assigned from the satellite-traced tee masks (pad mask points whose straight distance to the pin best matches the card yardage, with an
# open driver/approach lane through the lidar canopy; tests/tee-lanes.test.ts). Course E/N metres. Tees not listed keep the mapped elevation-json pick.
TEE_OVR = {4: {'silver': (-316.92, 83.48)}, 6: {'gold': (-286.95, -60.85), 'silver': (-305.17, -75.58)}, 7: {'gold': (-763.85, 116.9)}, 8: {'copper': (-715.52, 290.32)}, 9: {'copper': (-222.31, 586.35), 'gold': (-196.18, 612.38), 'silver': (-172.17, 626.47)}, 10: {'silver': (-497.15, 858.79)}, 14: {'copper': (-921.64, 349.27), 'silver': (-882.33, 340.72)}, 16: {'copper': (-252.42, 511.61), 'silver': (-209.12, 538.74)}, 18: {'copper': (167.34, 951.22)}}
def extract(n):
    cfg = cfg_of(n)
    assert abs(cfg["lat0"] - cfg1["lat0"]) < 1e-9 and abs(cfg["lon0"] - cfg1["lon0"]) < 1e-9
    elevj = json.load(open(f"{VR}/elevation/hole-{n}.json")); G = json.load(open(f"{VR}/greens/hole-{n}.json"))
    hs = SC["holes"][n - 1]; par = hs["par"]
    # mapped tee boxes -> card tees (closest measured yardage to each card yardage)
    mapped = [(t["yards"],) + tuple(F.xy(t["lon"], t["lat"])) for t in elevj["tees"]]
    if n in TEE_PADS:  # holes whose elevation json mapped fewer tee boxes than the card has: use the satellite-traced tee pads (see TEE_PADS)
        PINYD = lambda e_, n_: float(np.hypot(e_ - cfg["pin_xy"][0], n_ - cfg["pin_xy"][1])) / 0.9144
        mapped = [(round(PINYD(e_, n_)), e_, n_) for e_, n_ in TEE_PADS[n]]
    pick = {}
    for tid, _ in TEE_ORDER:
        card = CARD[tid][n - 1]
        pick[tid] = min(mapped, key=lambda t: abs(t[0] - card))
    for tid_, (e_, n_) in TEE_OVR.get(n, {}).items():
        pick[tid_] = (round(float(np.hypot(e_ - cfg["pin_xy"][0], n_ - cfg["pin_xy"][1])) / 0.9144),) + (e_, n_)
    gold = pick["gold"]
    T0 = np.array([gold[1], gold[2]]); PIN = np.array(cfg["pin_xy"], float)
    fwd = (PIN - T0) / np.linalg.norm(PIN - T0); right = np.array([fwd[1], -fwd[0]])
    zTee = float(zEN(T0[0], T0[1]))
    def toGame(e, n_):
        d = np.stack([np.asarray(e, float) - T0[0], np.asarray(n_, float) - T0[1]], -1); return d @ right, d @ fwd
    def toEN(u, v):
        u = np.asarray(u, float); v = np.asarray(v, float); return T0[0] + u * right[0] + v * fwd[0], T0[1] + u * right[1] + v * fwd[1]
    # green ring in game frame
    ginv = Transformer.from_crs(f"+proj=aeqd +lat_0={G['origin']['lat']} +lon_0={G['origin']['lon']} +datum=WGS84 +units=m", "EPSG:4326", always_xy=True)
    gfwd = Transformer.from_crs("EPSG:4326", f"+proj=aeqd +lat_0={G['origin']['lat']} +lon_0={G['origin']['lon']} +datum=WGS84 +units=m", always_xy=True)
    ring = np.array(G["ring"]); rlon, rlat = ginv.transform(ring[:, 0], ring[:, 1]); ru, rv = toGame(*F.xy(rlon, rlat))
    cl = []
    for p in elevj["centerline"]:
        u, v = toGame(*F.xy(p["lon"], p["lat"])); cl.append([round(float(u), 1), round(float(v), 1)])
    tvs = [toGame(t[1], t[2]) for t in mapped]
    # play corridor: every tee, the centerline (doglegs), the green + generous margins
    us = [p[0] for p in cl] + list(ru) + [float(a) for a, _ in tvs]; vs = [p[1] for p in cl] + list(rv) + [float(b) for _, b in tvs]
    U0 = 2 * math.floor((min(min(us) - 120, -150)) / 2); U1 = 2 * math.ceil(max(max(us) + 120, 150) / 2)
    V0 = 2 * math.floor((min(vs) - 60) / 2); V1 = 2 * math.ceil((max(vs) + 95) / 2)
    corridors_en.append(np.c_[toEN(np.array([U0, U1, U1, U0]), np.array([V0, V0, V1, V1]))])
    ST = 2.0
    nu = int((U1 - U0) / ST) + 1; nv = int((V1 - V0) / ST) + 1
    uu, vv = np.meshgrid(U0 + np.arange(nu) * ST, V0 + np.arange(nv) * ST)
    hgt = zEN(*toEN(uu, vv)) - zTee
    su = int(U1 - U0); sv = int(V1 - V0)
    uu1, vv1 = np.meshgrid(U0 + np.arange(su) + 0.5, V0 + np.arange(sv) + 0.5)
    S = classes_at(*toEN(uu1, vv1))
    flat = S.ravel(); rle = bytearray(); i = 0; L = len(flat)
    while i < L:
        v_ = flat[i]; j = i
        while j < L and flat[j] == v_ and j - i < 255: j += 1
        rle += bytes([v_, j - i]); i = j
    # green: 0.5 m lidar surface
    graw = np.frombuffer(base64.b64decode(G["zMm"]), "<i2").reshape(G["rows"], G["cols"])
    gvalid = (graw != -32768).astype(np.float32)
    gz = graw.astype(np.float32) / 1000 + G["baseM"]
    if (gvalid < 1).any():
        idx = ndimage.distance_transform_edt(gvalid < 1, return_distances=False, return_indices=True); gz = gz[tuple(idx)]
    gu0, gu1 = math.floor(ru.min() - 6), math.ceil(ru.max() + 6); gv0, gv1 = math.floor(rv.min() - 6), math.ceil(rv.max() + 6)
    GS = 0.5; gnu = int((gu1 - gu0) / GS) + 1; gnv = int((gv1 - gv0) / GS) + 1
    guu, gvv = np.meshgrid(gu0 + np.arange(gnu) * GS, gv0 + np.arange(gnv) * GS)
    gE, gN = toEN(guu, gvv); glon, glat = F.lonlat(gE, gN); ge, gn = gfwd.transform(glon, glat)
    gcol = (np.asarray(ge) - G["e0"]) / G["step"]; grow = (np.asarray(gn) - G["n0"]) / G["step"]
    gh = ndimage.map_coordinates(gz, [grow, gcol], order=3, mode="nearest") - F.z0 - zTee
    inside = (gcol >= 0) & (grow >= 0) & (gcol <= G["cols"] - 1) & (grow <= G["rows"] - 1)
    inside &= ndimage.map_coordinates(gvalid, [grow, gcol], order=1, mode="constant", cval=0) > 0.999
    dem = zEN(gE, gN) - zTee
    off = float(np.median((dem - gh)[inside])); gh = gh + off
    resid = float(np.percentile(np.abs((dem - gh)[inside]), 90))
    gh[~inside] = dem[~inside]
    pu, pv = toGame(PIN[0], PIN[1])
    # lidar trees
    tu, tv = toGame(TREES["x"], TREES["y"]); h = TREES["h"]
    near = (tu > U0 + 2) & (tu < U1 - 2) & (tv > V0 + 2) & (tv < V1 - 2) & (h > 2.5)
    far = ~near & (tu > U0 - 750) & (tu < U1 + 750) & (tv > V0 - 450) & (tv < V1 + 700) & (h > 6)
    ni = np.where(near)[0]; fi = np.where(far)[0]; rng = np.random.default_rng(n)
    if len(ni) > 5200: ni = np.sort(rng.choice(ni, 5200, replace=False))
    if len(fi) > 2600: fi = np.sort(rng.choice(fi, 2600, replace=False))
    def trees(ix):
        out = []
        for k in ix: out += [int(round(tu[k] * 10)), int(round(tv[k] * 10)), int(round(h[k] * 10)), int(TREES["kind"][k])]
        return out
    tees = []
    for tid, name in TEE_ORDER:
        yd, e, nn = pick[tid]; u, v = toGame(e, nn)
        tees.append({"id": tid, "name": name, "cardYards": CARD[tid][n - 1], "mappedYards": yd, "u": round(float(u), 2), "v": round(float(v), 2), "h": round(float(zEN(e, nn) - zTee), 2), "default": tid == "gold"})
    lat_, lon_ = F.lonlat(*T0)[1], F.lonlat(*T0)[0]
    data = {
        "hole": n, "par": par, "strokeIndex": hs.get("strokeIndex"), "course": "Stock Farm Club", "place": "Hamilton, Montana",
        "frame": {"note": "u = metres right of the Gold tee->pin line, v = metres from the Gold tee toward the pin, h = metres above the Gold tee. Three.js: x=u, y=h, z=-v. E/N = course aeqd metres (shared grids).",
                  "goldTeeLatLon": [float(lat_), float(lon_)], "goldTeeElevM": round(zTee + F.z0, 2), "headingDeg": round(math.degrees(math.atan2(fwd[0], fwd[1])) % 360, 2),
                  "teeEN": [round(float(T0[0]), 3), round(float(T0[1]), 3)], "fwd": [float(fwd[0]), float(fwd[1])], "zTee": round(zTee, 3)},
        "terrain": {"u0": U0, "v0": V0, "step": ST, "nu": nu, "nv": nv, "scale": 100, "h": b64i16(hgt, 100)},
        "surface": {"u0": U0, "v0": V0, "step": 1.0, "nu": su, "nv": sv, "classes": NAMES, "rle": base64.b64encode(bytes(rle)).decode()},
        "green": {"u0": float(gu0), "v0": float(gv0), "step": GS, "nu": gnu, "nv": gnv, "scale": 1000, "h": b64i16(gh, 1000),
                  "ring": [[round(float(a), 2), round(float(b), 2)] for a, b in zip(ru, rv)], "stimp": 11, "stats": G["stats"]},
        "pin": {"u": round(float(pu), 2), "v": round(float(pv), 2)},
        "tees": tees, "centerline": cl, "cartPaths": cart_paths(toGame, U0, V0, U0 + su, V0 + sv),
        "trees": {"scale": 10, "near": trees(ni), "far": trees(fi), "farH": (zEN(TREES["x"][fi], TREES["y"][fi]) - zTee).round(1).tolist()},
        "naip": f"tex/hole{n}-naip.jpg",
        "sources": ["USGS 3DEP lidar / QL2 bare-earth DEM (MT_RavalliGraniteCusterPowder_2019_B19)", "Satellite-traced fairways, rough, bunkers, tees (z19 imagery, checked against the club drone tours)", "OpenStreetMap greens, cart paths, water", "USDA NAIP imagery", "USGS 3DEP lidar canopy (trees)", "MSGA / USGA scorecard"],
    }
    s = json.dumps(data, separators=(",", ":"))
    open(f"public/holes/hole-{n}.json", "w").write(s)
    counts = {NAMES[i]: int((S == i).sum()) for i in range(10)}
    print(f"hole {n}: par {par} gold {CARD['gold'][n-1]} (mapped {gold[0]}, straight {np.linalg.norm(PIN-T0)/0.9144:.0f} yd) heading {data['frame']['headingDeg']} corridor u {U0}..{U1} v {V0}..{V1}",
          "pin h", round(float(ndimage.map_coordinates(gh, [[(pv - gv0) / GS], [(pu - gu0) / GS]], order=1)[0]), 2), "trees", len(ni), len(fi), "green off", round(off, 2), "resid90", round(resid, 2), "json", len(s) // 1024, "KB")
    print("   surfaces", counts, "tees", [(t["id"], t["cardYards"], t["mappedYards"]) for t in tees])
    manifest["holes"].append({"hole": n, "par": par, "strokeIndex": hs.get("strokeIndex"), "data": f"holes/hole-{n}.json", "naip": f"tex/hole{n}-naip.jpg",
                              "tees": {t["id"]: t["cardYards"] for t in tees}, "elevChangeFt": round(float(ndimage.map_coordinates(gh, [[(pv - gv0) / GS], [(pu - gu0) / GS]], order=1)[0]) / 0.3048, 1)})
    bake_naip(n, data, S, G, toEN)

CARTP = json.load(open("course-data/cart-paths.json")) if os.path.exists("course-data/cart-paths.json") else None
def cart_paths(toGame, u0, v0, u1, v1):
    """traced cart path centre lines in the hole frame (u, v), clipped to the surface box + 6 m; smooth, ~1 m vertices"""
    if CARTP is None: return None
    out = []
    for P_ in CARTP["paths"]:
        P_ = np.array(P_); u, v = toGame(P_[:, 0], P_[:, 1]); u = np.asarray(u); v = np.asarray(v)
        ins = (u > u0 - 6) & (u < u1 + 6) & (v > v0 - 6) & (v < v1 + 6)
        if not ins.any(): continue
        idx = np.where(ins)[0]; runs = np.split(idx, np.where(np.diff(idx) > 1)[0] + 1)
        for rr in runs:
            a, b = max(rr[0] - 1, 0), min(rr[-1] + 2, len(u))
            if b - a >= 2: out.append([[round(float(x), 2), round(float(y), 2)] for x, y in zip(u[a:b], v[a:b])])
    return {"width": CARTP["width"], "lines": out}
def bake_naip(n, D, S, G, toEN):
    s = D["surface"]; u0, v0 = s["u0"], s["v0"]; u1 = u0 + s["nu"]; v1 = v0 + s["nv"]
    MPP = max(0.2, max(u1 - u0, v1 - v0) / 2900)
    W = int(round((u1 - u0) / MPP)); H = int(round((v1 - v0) / MPP))
    U, V = np.meshgrid(u0 + (np.arange(W) + 0.5) * MPP, v1 - (np.arange(H) + 0.5) * MPP)
    E, N = toEN(U, V); lon, lat = F.lonlat(E, N); lon = np.asarray(lon); lat = np.asarray(lat)
    base, inside = sample_course(lon, lat)
    rgb = grade(base)
    lum0 = rgb.mean(-1, keepdims=True); shadow = np.clip((0.32 - lum0) / 0.2, 0, 1)
    rgb = rgb * (1 - 0.6 * shadow) + (lum0 * np.array([1.05, 1.12, 0.78], np.float32)) * 0.6 * shadow
    cls = S[::-1]
    def mask(ids_, blur):
        mm = cv2.resize(np.isin(cls, ids_).astype(np.float32), (W, H), interpolation=cv2.INTER_LINEAR); return cv2.GaussianBlur(mm, (0, 0), blur)
    lum = base.mean(-1, keepdims=True); detail = (lum - lum.mean()) / (lum.std() + 1e-6)
    TURF = {1: ([0.34, 0.47, 0.17], 0.42), 2: ([0.47, 0.63, 0.22], 0.45), 3: ([0.5, 0.66, 0.24], 0.5), 5: ([0.4, 0.6, 0.22], 0.45),
            7: ([0.72, 0.62, 0.36], 0.3), 0: ([0.58, 0.51, 0.33], 0.2)}
    for cid, (colr, amt) in TURF.items():
        mk = mask([cid], 1.0)[..., None]; c = np.array(colr, np.float32) * (1 + 0.12 * detail)
        if cid in (2, 3): c = c * (1 + np.where((np.floor(V / 7) % 2) == 0, 0.07, -0.06)[..., None])
        rgb = rgb * (1 - amt * mk) + np.clip(c, 0, 1) * amt * mk
    bk = mask([6], 1.2)[..., None]
    sand = np.array([0.90, 0.83, 0.67], np.float32) * (0.82 + 0.35 * detail * 0.25)
    rgb = rgb * (1 - 0.88 * bk) + np.clip(sand, 0, 1) * 0.88 * bk
    wt = mask([9], 1.5)[..., None]
    rgb = rgb * (1 - 0.5 * wt) + np.array([0.16, 0.27, 0.30], np.float32) * 0.5 * wt
    if D.get("cartPaths"):  # cart paths painted from the smooth vector centre lines: crisp anti-aliased edges, real 2.4 m width
        cm = np.zeros((H, W), np.uint8); wpx = D["cartPaths"]["width"] / MPP
        for ln in D["cartPaths"]["lines"]:
            P_ = np.array(ln); xy = np.c_[(P_[:, 0] - u0) / MPP, (v1 - P_[:, 1]) / MPP]
            cv2.polylines(cm, [np.round(xy * 16).astype(np.int32)], False, 255, max(1, int(round(wpx))), cv2.LINE_AA, shift=4)
        # erase the photographed path first (it can sit ~1 m off the traced line): inpaint a band 1.8 m wider each side from the ground around it
        bm = np.zeros((H, W), np.uint8)
        for ln in D["cartPaths"]["lines"]:
            P_ = np.array(ln); xy = np.c_[(P_[:, 0] - u0) / MPP, (v1 - P_[:, 1]) / MPP]
            cv2.polylines(bm, [np.round(xy * 16).astype(np.int32)], False, 255, max(1, int(round(wpx + 3.6 / MPP))), cv2.LINE_8, shift=4)
        if bm.any():
            u8 = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)
            rgb = cv2.inpaint(u8, bm, max(3, int(1.5 / MPP)), cv2.INPAINT_TELEA).astype(np.float32) / 255
        cmf = (cm.astype(np.float32) / 255)[..., None]
        edge = np.clip(cmf * (1 - cmf) * 4, 0, 1)
        conc = np.array([0.76, 0.74, 0.70], np.float32) * (0.95 + 0.05 * np.clip(detail, -2, 2))
        rgb = rgb * (1 - 0.85 * cmf) + conc * 0.85 * cmf
        rgb = rgb * (1 - 0.25 * edge)
    gp = f"{VR}/greens/hole-{n}-vr.jpg"
    ring = np.array(D["green"]["ring"]); rp = np.c_[(ring[:, 0] - u0) / MPP, (v1 - ring[:, 1]) / MPP]
    if os.path.exists(gp):
        gimg = load(gp); gh_, gw_ = gimg.shape[:2]
        gproj = Transformer.from_crs("EPSG:4326", f"+proj=aeqd +lat_0={G['origin']['lat']} +lon_0={G['origin']['lon']} +datum=WGS84 +units=m", always_xy=True)
        ge, gn = gproj.transform(lon, lat); ge = np.asarray(ge); gn = np.asarray(gn)
        spanE = G["cols"] * G["step"]; spanN = G["rows"] * G["step"]
        gpx = ((ge - G["e0"] + G["step"] / 2) / spanE * gw_ - 0.5).astype(np.float32)
        gpy = ((G["n0"] - G["step"] / 2 + spanN - gn) / spanN * gh_ - 0.5).astype(np.float32)
        gsamp = cv2.remap(gimg, gpx, gpy, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)
        gm = np.zeros((H, W), np.uint8); cv2.fillPoly(gm, [np.round(rp * 8).astype(np.int32)], 255, lineType=cv2.LINE_AA, shift=3)
        gdist = cv2.distanceTransform((gm < 128).astype(np.uint8), cv2.DIST_L2, 5) * MPP
        gwt = np.clip(1 - (gdist - 1.6) / 1.4, 0, 1)[..., None]
        gwt *= ((gpx > 2) & (gpy > 2) & (gpx < gw_ - 3) & (gpy < gh_ - 3)).astype(np.float32)[..., None]
        rgb = rgb * (1 - gwt) + grade(gsamp, sat=1.05, con=1.03, warm=(1.0, 1.0, 0.97), gain=1.02) * gwt
    q = 84
    path = f"public/tex/hole{n}-naip.jpg"
    save(rgb, path, q)
    while os.path.getsize(path) > 620 * 1024 and q > 66:
        q -= 4; save(rgb, path, q)
    ov = (np.clip(rgb, 0, 1) * 255).astype(np.uint8).copy()
    cv2.polylines(ov, [np.round(rp).astype(np.int32)], True, (255, 0, 255), 2)
    for ids_, col in (([6], (0, 255, 255)), ([2, 3], (255, 255, 0)), ([9], (0, 120, 255))):
        ed = cv2.resize(cv2.Canny((np.isin(cls, ids_).astype(np.uint8) * 255), 50, 150), (W, H), interpolation=cv2.INTER_NEAREST) > 0
        ov[ed] = col
    Image.fromarray(ov).resize((W // 2, H // 2), Image.LANCZOS).save(f"tmp-verify/naip-align-hole{n}.jpg", quality=80)

for n in HOLES: extract(n)

# ---------- shared surroundings (north-up E/N grids, only when extracting the whole nine) ----------
if len(HOLES) == 18:
    allc = np.vstack(corridors_en)
    ME0 = 10 * math.floor((allc[:, 0].min() - 650) / 10); ME1 = 10 * math.ceil((allc[:, 0].max() + 650) / 10)
    MN0 = 10 * math.floor((allc[:, 1].min() - 650) / 10); MN1 = 10 * math.ceil((allc[:, 1].max() + 650) / 10)
    MS = 10.0; mnu = int((ME1 - ME0) / MS) + 1; mnv = int((MN1 - MN0) / MS) + 1
    mE, mN = np.meshgrid(ME0 + np.arange(mnu) * MS, MN0 + np.arange(mnv) * MS)  # row 0 = south
    mlon, mlat = F.lonlat(mE, mN); mlon = np.asarray(mlon); mlat = np.asarray(mlat)
    ind = in_dem(mlon, mlat)
    MID = np.where(ind, dem_ll(mlon, mlat, 1) - F.z0, near_ll(mlon, mlat) - F.z0)
    print("mid ring inside the 1 m DEM:", round(float(ind.mean()), 3))
    cE, cN = (ME0 + ME1) / 2, (MN0 + MN1) / 2
    BS = 300.0; BR = 27000.0
    BE0, BN0 = 300 * math.floor((cE - BR) / 300), 300 * math.floor((cN - BR) / 300)
    bnu = bnv = int(2 * BR / BS) + 1
    bE, bN = np.meshgrid(BE0 + np.arange(bnu) * BS, BN0 + np.arange(bnv) * BS)
    blon, blat = F.lonlat(bE, bN)
    B = wide_at(blon, blat, NF) - F.z0
    shared = {"note": "North-up grids in course aeqd metres (E/N), heights in metres relative to z0; row 0 = south edge. Client converts to each hole's game frame.",
              "z0": F.z0, "mid": {"e0": ME0, "n0": MN0, "step": MS, "nu": mnu, "nv": mnv, "scale": 10, "h": b64i16(MID, 10), "tex": "tex/mid.jpg"},
              "backdrop": {"e0": BE0, "n0": BN0, "step": BS, "nu": bnu, "nv": bnv, "scale": 10, "h": b64i16(B, 10), "tex": "tex/backdrop.jpg"}}
    s = json.dumps(shared, separators=(",", ":")); open("public/holes/course-shared.json", "w").write(s)
    print("shared mid", mnu, mnv, "backdrop", bnu, bnv, "json", len(s) // 1024, "KB")
    def en_img(e0, n0, e1, n1, mpp):
        W = int(round((e1 - e0) / mpp)); H = int(round((n1 - n0) / mpp))
        E, N = np.meshgrid(e0 + (np.arange(W) + 0.5) * mpp, n1 - (np.arange(H) + 0.5) * mpp)
        lon, lat = F.lonlat(E, N); return np.asarray(lon), np.asarray(lat)
    lon, lat = en_img(ME0, MN0, ME0 + (mnu - 1) * MS, MN0 + (mnv - 1) * MS, 2.0)
    c_, cin = sample_course(lon, lat); n_, _ = sample_ll(NEAR, meta["near"], lon, lat)
    w = cv2.GaussianBlur(cin.astype(np.float32), (0, 0), 6)[..., None]
    save(grade(c_ * w + n_ * (1 - w)), "public/tex/mid.jpg", 80)
    lon, lat = en_img(BE0, BN0, BE0 + (bnu - 1) * BS, BN0 + (bnv - 1) * BS, 30.0)
    n_, nin = sample_ll(NEAR, meta["near"], lon, lat); w_, _ = sample_ll(WIDE, meta["wide"], lon, lat)
    w = cv2.GaussianBlur(nin.astype(np.float32), (0, 0), 8)[..., None]
    save(cv2.resize(grade(n_ * w + w_ * (1 - w), sat=1.1), (1500, 1500), interpolation=cv2.INTER_AREA), "public/tex/backdrop.jpg", 78)
    manifest["shared"] = "holes/course-shared.json"
    manifest["sources"] = ["USGS 3DEP lidar DEM", "OpenStreetMap course features", "Satellite-traced fairways, rough, bunkers, tees (z19 imagery)", "USDA NAIP imagery", "USGS 3DEP lidar canopy", "MSGA scorecard (SFC-Scorecard-8-28-23) / USGA NCRDB"]
    if os.path.exists("public/course-manifest.json"):  # keep keys other scripts own (practice facilities)
        for k_, v_ in json.load(open("public/course-manifest.json")).items():
            manifest.setdefault(k_, v_)
    json.dump(manifest, open("public/course-manifest.json", "w"), indent=1)
    print("manifest", [(h["hole"], h["par"], h["tees"]["gold"]) for h in manifest["holes"]])
