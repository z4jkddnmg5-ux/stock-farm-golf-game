#!/usr/bin/env python3
"""Extract real Stock Farm Club Hole 1 data into public/hole1-data.json for the game.

Sources (read-only):
  /workspace/golf-app-design/prerender  - USGS 3DEP lidar/DEM meshes (0.5 m core, 1 m hr, 2 m mid, 4 m ext),
                                          surface masks from OSM + NAIP (ids/turf/x3d), lidar trees (trees.npz)
  /workspace/stockfarm-vr/web/public/greens/hole-1.json     - 0.5 m lidar green surface + green ring
  /workspace/stockfarm-vr/web/public/elevation/hole-1.json  - mapped tee boxes
Run with: /workspace/golf-app-design/prerender/pyenv/bin/python scripts/extract-hole1.py
"""
import sys, json, base64, math
import numpy as np
from scipy import ndimage
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
PR = "/workspace/golf-app-design/prerender"
sys.path.insert(0, PR + "/scripts")
from geo import Frame
from pyproj import Transformer

OUT = "public/hole1-data.json"
cfg = json.load(open(PR + "/configs/v5-hole-1.json"))
R = PR + "/renders/v6-3d-hole-1"
F = Frame(cfg["lat0"], cfg["lon0"], cfg["z0"])
elevj = json.load(open("/workspace/stockfarm-vr/web/public/elevation/hole-1.json"))
greenj = json.load(open("/workspace/stockfarm-vr/web/public/greens/hole-1.json"))

# ---------- 1 m east/north height raster over the hr extent (z = metres relative to z0) ----------
hx0, hx1, hy0, hy1, _ = cfg["hr"]
W = int(hx1 - hx0) + 1; H = int(hy1 - hy0) + 1
Z = np.full((H, W), np.nan, np.float32)
m = np.load(R + "/mesh_hr.npz")["verts"]
ci = np.round(m[:, 0] - hx0).astype(int); ri = np.round(hy1 - m[:, 1]).astype(int)
Z[ri, ci] = m[:, 2]
c = np.load(R + "/mesh_core.npz")["verts"]
ok = (np.abs(c[:, 0] - np.round(c[:, 0])) < 1e-3) & (np.abs(c[:, 1] - np.round(c[:, 1])) < 1e-3)
c = c[ok]
Z[np.round(hy1 - c[:, 1]).astype(int), np.round(c[:, 0] - hx0).astype(int)] = c[:, 2]
miss = np.isnan(Z)
if miss.any():
    idx = ndimage.distance_transform_edt(miss, return_distances=False, return_indices=True)
    Z = Z[tuple(idx)]
print("height raster", Z.shape, "filled", int(miss.sum()))

def zEN(e, n):
    e = np.asarray(e, np.float64); n = np.asarray(n, np.float64); shp = e.shape
    out = ndimage.map_coordinates(Z, [hy1 - n.reshape(-1), e.reshape(-1) - hx0], order=1, mode="nearest")
    return out.reshape(shp) if shp else out[0]

# ---------- game frame: origin = Gold tee, forward = tee -> pin ----------
TEE_NAMES = {418: ("copper", "Copper", 420), 373: ("gold", "Gold", 375), 348: ("silver", "Silver", 350)}
tees_en = []
for t in elevj["tees"]:
    e, n = F.xy(t["lon"], t["lat"]); tees_en.append((t["yards"], e, n))
gold = [t for t in tees_en if t[0] == 373][0]
T0 = np.array([gold[1], gold[2]])
PIN = np.array(cfg["pin_xy"])
fwd = (PIN - T0) / np.linalg.norm(PIN - T0)
right = np.array([fwd[1], -fwd[0]])
zTee = float(zEN(T0[0], T0[1]))
def toGame(e, n):
    d = np.stack([np.asarray(e) - T0[0], np.asarray(n) - T0[1]], -1)
    return d @ right, d @ fwd
def toEN(u, v):
    u = np.asarray(u); v = np.asarray(v)
    return T0[0] + u * right[0] + v * fwd[0], T0[1] + u * right[1] + v * fwd[1]
print("gold tee->pin m", np.linalg.norm(PIN - T0), "yd", np.linalg.norm(PIN - T0) / 0.9144)

# ---------- terrain heights, 2 m grid in game frame ----------
U0, U1, V0, V1, ST = -170.0, 170.0, -70.0, 480.0, 2.0
nu = int((U1 - U0) / ST) + 1; nv = int((V1 - V0) / ST) + 1
uu, vv = np.meshgrid(U0 + np.arange(nu) * ST, V0 + np.arange(nv) * ST)
E, N = toEN(uu, vv)
hgt = zEN(E, N) - zTee
print("terrain grid", nu, nv, "h range", hgt.min(), hgt.max())

# ---------- surface classes, 1 m grid ----------
SU = 1.0
su = int((U1 - U0) / SU); sv = int((V1 - V0) / SU)
uu1, vv1 = np.meshgrid(U0 + (np.arange(su) + 0.5) * SU, V0 + (np.arange(sv) + 0.5) * SU)
E1, N1 = toEN(uu1, vv1)
x0, x1, y0, y1, res = cfg["hr"]
pc = (E1 - x0) / res - 0.5; pr = (y1 - N1) / res - 0.5
def chan(path, ch, arr=None):
    a = arr if arr is not None else np.asarray(Image.open(R + "/" + path))[..., ch].astype(np.float32) / 255
    return ndimage.map_coordinates(a, [pr, pc], order=1, mode="nearest")
ids = np.asarray(Image.open(R + "/ids_hr.png")); bunker = chan(None, 0, ids[..., 0].astype(np.float32) / 255); green = chan(None, 0, ids[..., 1].astype(np.float32) / 255)
del ids
turf_im = np.asarray(Image.open(R + "/turf_hr.png")); turf = chan(None, 0, turf_im[..., 0].astype(np.float32) / 255); fair = chan(None, 0, turf_im[..., 1].astype(np.float32) / 255)
del turf_im
xa = np.asarray(Image.open(R + "/x3d_a.png")); tee = chan(None, 0, xa[..., 0].astype(np.float32) / 255); fringe = chan(None, 0, xa[..., 1].astype(np.float32) / 255); fescue = chan(None, 0, xa[..., 2].astype(np.float32) / 255)
del xa
xb = np.asarray(Image.open(R + "/x3d_b.png")); cart = chan(None, 0, xb[..., 2].astype(np.float32) / 255)
del xb
water = ndimage.map_coordinates(np.load(R + "/water_hr.npy").astype(np.float32), [pr, pc], order=1, mode="nearest")
# classes: 0 native, 1 rough, 2 fairway, 3 tee, 4 green, 5 fringe, 6 bunker, 7 fescue, 8 cart path, 9 water
S = np.zeros(uu1.shape, np.uint8)
S[fescue > 0.35] = 7
S[turf > 0.5] = 1
S[fair > 0.5] = 2
S[tee > 0.5] = 3
S[fringe > 0.5] = 5
S[green > 0.5] = 4
S[cart > 0.5] = 8
S[bunker > 0.5] = 6
S[water > 0.5] = 9
names = ["native", "rough", "fairway", "tee", "green", "fringe", "bunker", "fescue", "cart", "water"]
print("surface counts", {names[i]: int((S == i).sum()) for i in range(10)})
flat = S.ravel(); rle = bytearray(); i = 0
while i < len(flat):
    v = flat[i]; j = i
    while j < len(flat) and flat[j] == v and j - i < 255: j += 1
    rle += bytes([v, j - i]); i = j

# ---------- green: 0.5 m lidar surface, resampled into game frame ----------
G = greenj
graw = np.frombuffer(base64.b64decode(G["zMm"]), "<i2").reshape(G["rows"], G["cols"])
gvalid = (graw != -32768).astype(np.float32)
gz = graw.astype(np.float32) / 1000 + G["baseM"]
if (gvalid < 1).any():
    idx = ndimage.distance_transform_edt(gvalid < 1, return_distances=False, return_indices=True); gz = gz[tuple(idx)]
gfwd = Transformer.from_crs("EPSG:4326", f"+proj=aeqd +lat_0={G['origin']['lat']} +lon_0={G['origin']['lon']} +datum=WGS84 +units=m", always_xy=True)
ring = np.array(G["ring"])
rlon, rlat = Transformer.from_crs(f"+proj=aeqd +lat_0={G['origin']['lat']} +lon_0={G['origin']['lon']} +datum=WGS84 +units=m", "EPSG:4326", always_xy=True).transform(ring[:, 0], ring[:, 1])
re_, rn_ = F.xy(rlon, rlat); ru, rv = toGame(re_, rn_)
gu0, gu1 = math.floor(ru.min() - 6), math.ceil(ru.max() + 6); gv0, gv1 = math.floor(rv.min() - 6), math.ceil(rv.max() + 6)
GS = 0.5
gnu = int((gu1 - gu0) / GS) + 1; gnv = int((gv1 - gv0) / GS) + 1
guu, gvv = np.meshgrid(gu0 + np.arange(gnu) * GS, gv0 + np.arange(gnv) * GS)
gE, gN = toEN(guu, gvv)
glon, glat = F.lonlat(gE, gN)
ge, gn = gfwd.transform(glon, glat)
gcol = (ge - G["e0"]) / G["step"]; grow = (gn - G["n0"]) / G["step"]
gh = ndimage.map_coordinates(gz, [grow, gcol], order=3, mode="nearest") - F.z0 - zTee
inside = (gcol >= 0) & (grow >= 0) & (gcol <= G["cols"] - 1) & (grow <= G["rows"] - 1)
inside &= ndimage.map_coordinates(gvalid, [grow, gcol], order=1, mode="constant", cval=0) > 0.999
# align absolute datum with the DEM terrain over the green, then blend into DEM outside the lidar patch
dem = zEN(gE, gN) - zTee
off = float(np.median((dem - gh)[inside]))
gh = gh + off
gh[~inside] = dem[~inside]
print("green grid", gnu, gnv, "datum offset m", round(off, 3), "relief m", float(np.ptp(gh[inside])))
pu, pv = toGame(PIN[0], PIN[1])

# ---------- lidar trees ----------
T = np.load(PR + "/data/trees.npz")
tu, tv = toGame(T["x"], T["y"])
# sanity: tree base elevation vs DEM
sel = (np.abs(tu) < 150) & (tv > -50) & (tv < 450)
print("tree base vs DEM median diff", float(np.median(T["elev"][sel] - F.z0 - zEN(T["x"][sel], T["y"][sel]))))
h = T["h"]
near = (tu > U0 + 2) & (tu < U1 - 2) & (tv > V0 + 2) & (tv < V1 - 2) & (h > 2.5)
far = ~near & (np.abs(tu) < 900) & (tv > -500) & (tv < 1400) & (h > 6)
ni = np.where(near)[0]; fi = np.where(far)[0]
rng = np.random.default_rng(1)
if len(ni) > 5200: ni = np.sort(rng.choice(ni, 5200, replace=False))
if len(fi) > 2600: fi = np.sort(rng.choice(fi, 2600, replace=False))
def trees(ix):
    out = []
    for k in ix:
        out += [int(round(tu[k] * 10)), int(round(tv[k] * 10)), int(round(h[k] * 10)), int(T["kind"][k])]
    return out
farZ = (T["elev"][fi] - F.z0 - zTee).round(1).tolist()
print("trees near", len(ni), "far", len(fi), "kinds", np.unique(T["kind"][ni], return_counts=True))

# ---------- backdrop: Bitterroot + Sapphire ranges from the 50 m USGS wide DEM ----------
WM = json.load(open("/workspace/andrew-tanners-stock-farm/data/terrain/stock-farm/meta.json"))["wide"]
WA = np.fromfile("/workspace/andrew-tanners-stock-farm/data/terrain/stock-farm/wide-heights.i16", "<i2").astype(np.float32).reshape(WM["rows"], WM["cols"]) + WM["baseM"]
def wide_at(lon, lat, north_first):
    c = (np.asarray(lon) - WM["west"]) / (WM["east"] - WM["west"]) * (WM["cols"] - 1)
    rr = (np.asarray(lat) - WM["south"]) / (WM["north"] - WM["south"]) * (WM["rows"] - 1)
    if north_first: rr = (WM["rows"] - 1) - rr
    return ndimage.map_coordinates(WA, [np.ravel(rr), np.ravel(c)], order=1, mode="nearest").reshape(np.shape(lon))
tlon, tlat = F.lonlat(*T0)
nf = abs(float(wide_at(np.array([tlon]), np.array([tlat]), True)[0]) - (zTee + F.z0)) < abs(float(wide_at(np.array([tlon]), np.array([tlat]), False)[0]) - (zTee + F.z0))
print("wide DEM north-first rows:", nf, "tee check", float(wide_at(np.array([tlon]), np.array([tlat]), nf)[0]), zTee + F.z0)
BS = 250.0; BU0, BU1, BV0, BV1 = -16000.0, 31000.0, -12000.0, 20000.0
bnu = int((BU1 - BU0) / BS) + 1; bnv = int((BV1 - BV0) / BS) + 1
bu, bv = np.meshgrid(BU0 + np.arange(bnu) * BS, BV0 + np.arange(bnv) * BS)
bE, bN = toEN(bu, bv); blon, blat = F.lonlat(bE, bN)
B = wide_at(blon, blat, nf) - F.z0 - zTee - (bu ** 2 + bv ** 2) / (2 * 6371000) * 0.87
print("backdrop", bnu, bnv, "range", float(B.min()), float(B.max()), "west(right) max", float(B[:, bu[0] > 5000].max()), "east(left) max", float(B[:, bu[0] < -5000].max()))

# ---------- mid ring: 10 m grid from the 1 m 3DEP raster (wide DEM outside it) ----------
MS = 10.0; MU0, MU1, MV0, MV1 = -700.0, 700.0, -450.0, 1150.0
mnu = int((MU1 - MU0) / MS) + 1; mnv = int((MV1 - MV0) / MS) + 1
mu_, mv_ = np.meshgrid(MU0 + np.arange(mnu) * MS, MV0 + np.arange(mnv) * MS)
mE, mN = toEN(mu_, mv_)
inhr = (mE > hx0 + 2) & (mE < hx1 - 2) & (mN > hy0 + 2) & (mN < hy1 - 2)
mlon, mlat = F.lonlat(mE, mN)
MID = np.where(inhr, zEN(mE, mN) - zTee, wide_at(mlon, mlat, nf) - F.z0 - zTee)
print("mid", mnu, mnv, "in 1m raster", float(inhr.mean()))

def b64i16(a, scale):
    return base64.b64encode(np.clip(np.round(np.asarray(a) * scale), -32767, 32767).astype("<i2").tobytes()).decode()

tees = []
for yd, e, n in tees_en:
    if yd not in TEE_NAMES: continue
    tid, name, card = TEE_NAMES[yd]; u, v = toGame(e, n)
    tees.append({"id": tid, "name": name, "cardYards": card, "u": round(float(u), 2), "v": round(float(v), 2), "h": round(float(zEN(e, n) - zTee), 2), "default": tid == "gold"})
cl = []
for p in elevj["centerline"]:
    e, n = F.xy(p["lon"], p["lat"]); u, v = toGame(e, n); cl.append([round(float(u), 1), round(float(v), 1)])

data = {
    "hole": 1, "par": 4, "course": "Stock Farm Club", "place": "Hamilton, Montana",
    "frame": {"note": "u = metres right of the tee->pin line, v = metres from the Gold tee toward the pin, h = metres above the Gold tee. Three.js: x=u, y=h, z=-v",
              "goldTeeLatLon": [float(F.lonlat(*T0)[1]), float(F.lonlat(*T0)[0])], "goldTeeElevM": round(zTee + F.z0, 2), "headingDeg": round(math.degrees(math.atan2(fwd[0], fwd[1])) % 360, 2)},
    "terrain": {"u0": U0, "v0": V0, "step": ST, "nu": nu, "nv": nv, "scale": 100, "h": b64i16(hgt, 100)},
    "surface": {"u0": U0, "v0": V0, "step": SU, "nu": su, "nv": sv, "classes": names, "rle": base64.b64encode(bytes(rle)).decode()},
    "green": {"u0": float(gu0), "v0": float(gv0), "step": GS, "nu": gnu, "nv": gnv, "scale": 1000, "h": b64i16(gh, 1000),
              "ring": [[round(float(a), 2), round(float(b), 2)] for a, b in zip(ru, rv)], "stimp": 11, "stats": G["stats"]},
    "pin": {"u": round(float(pu), 2), "v": round(float(pv), 2)},
    "tees": tees, "centerline": cl,
    "trees": {"scale": 10, "near": trees(ni), "far": trees(fi), "farH": farZ},
    "mid": {"u0": MU0, "v0": MV0, "step": MS, "nu": mnu, "nv": mnv, "scale": 10, "h": b64i16(MID, 10)},
    "backdrop": {"u0": BU0, "v0": BV0, "step": BS, "nu": bnu, "nv": bnv, "scale": 10, "h": b64i16(B, 10)},
    "sources": ["USGS 3DEP lidar / QL2 bare-earth DEM (MT_RavalliGraniteCusterPowder_2019_B19)", "OpenStreetMap course features", "USDA NAIP 2021 imagery", "USGS 3DEP lidar canopy (trees)"],
}
s = json.dumps(data, separators=(",", ":"))
open(OUT, "w").write(s)
print("pin game", pu, pv, "pin h", float(ndimage.map_coordinates(gh, [[(pv - gv0) / GS], [(pu - gu0) / GS]], order=1)[0]))
print("tees", tees)
print("wrote", OUT, len(s) // 1024, "KB")
