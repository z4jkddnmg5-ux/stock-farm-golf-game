#!/usr/bin/env python3
"""Practice facilities from the real data: the Stock Farm Club driving range (north tee line hitting south) and the
practice putting green. Same pipeline + sources as scripts/extract-course.py (USGS 3DEP bare-earth DEM, course surface
masks traced from USDA NAIP / OSM, lidar canopy trees), OSM range / putting-green polygons (OpenStreetMap), and a 0.5 m
green surface gridded from the raw USGS 3DEP lidar ground returns (LAZ class 2, MT_RavalliGraniteCusterPowder_2019_B19).
Run with: /workspace/golf-app-design/prerender/pyenv/bin/python scripts/extract-practice.py [world.json]
"""
import sys, json, math, glob, base64
WORLD = sys.argv[1] if len(sys.argv) > 1 else "/tmp/world.json"
sys.argv = [sys.argv[0], "1"]
src = open("scripts/extract-course.py").read()
exec(compile(src[:src.index("for n in HOLES: extract(n)")], "extract-course", "exec"))
import laspy
from scipy.interpolate import griddata
W = json.load(open(WORLD))
LAZ = sorted(glob.glob("/workspace/golf-host-recon/laz/*.laz"))
sp2ll = Transformer.from_crs("EPSG:6514", "EPSG:4326", always_xy=True)
ll2sp = Transformer.from_crs("EPSG:4326", "EPSG:6514", always_xy=True)

def lidar_ground(e0, n0, e1, n1):
    """class-2 lidar ground returns inside a local E/N box -> (E, N, z metres NAVD88)"""
    lons, lats = F.lonlat(np.array([e0, e1, e1, e0]), np.array([n0, n0, n1, n1]))
    sx, sy = ll2sp.transform(np.asarray(lons), np.asarray(lats))
    bx0, bx1, by0, by1 = min(sx) - 2, max(sx) + 2, min(sy) - 2, max(sy) + 2
    out = []
    for f in LAZ:
        with laspy.open(f) as r:
            h = r.header
            if h.maxs[0] < bx0 or h.mins[0] > bx1 or h.maxs[1] < by0 or h.mins[1] > by1: continue
            for pts in r.chunk_iterator(2_000_000):
                x = np.asarray(pts.x); y = np.asarray(pts.y); c = np.asarray(pts.classification)
                m = (c == 2) & (x > bx0) & (x < bx1) & (y > by0) & (y < by1)
                if m.any(): out.append(np.c_[x[m], y[m], np.asarray(pts.z)[m]])
    P = np.vstack(out)
    lon, lat = sp2ll.transform(P[:, 0], P[:, 1]); E, N = F.xy(lon, lat)
    return np.asarray(E), np.asarray(N), P[:, 2]

def rle_of(S):
    flat = S.ravel(); rle = bytearray(); i = 0; L = len(flat)
    while i < L:
        v_ = flat[i]; j = i
        while j < L and flat[j] == v_ and j - i < 255: j += 1
        rle += bytes([v_, j - i]); i = j
    return base64.b64encode(bytes(rle)).decode()

def build(key, hole_no, T0, PIN, ring_en, box, tees_en, label):
    T0 = np.array(T0, float); PIN = np.array(PIN, float)
    fwd = (PIN - T0) / np.linalg.norm(PIN - T0); right = np.array([fwd[1], -fwd[0]])
    zTee = float(zEN(T0[0], T0[1]))
    def toGame(e, n_):
        d = np.stack([np.asarray(e, float) - T0[0], np.asarray(n_, float) - T0[1]], -1); return d @ right, d @ fwd
    def toEN(u, v):
        u = np.asarray(u, float); v = np.asarray(v, float); return T0[0] + u * right[0] + v * fwd[0], T0[1] + u * right[1] + v * fwd[1]
    U0, U1, V0, V1 = box
    ST = 2.0; nu = int((U1 - U0) / ST) + 1; nv = int((V1 - V0) / ST) + 1
    uu, vv = np.meshgrid(U0 + np.arange(nu) * ST, V0 + np.arange(nv) * ST)
    hgt = zEN(*toEN(uu, vv)) - zTee
    su = int(U1 - U0); sv = int(V1 - V0)
    uu1, vv1 = np.meshgrid(U0 + np.arange(su) + 0.5, V0 + np.arange(sv) + 0.5)
    S = classes_at(*toEN(uu1, vv1))
    ring = np.array(ring_en, float); ru, rv = toGame(ring[:, 0], ring[:, 1])
    # 0.5 m green surface from the raw lidar ground returns
    gu0, gu1 = math.floor(ru.min() - 6), math.ceil(ru.max() + 6); gv0, gv1 = math.floor(rv.min() - 6), math.ceil(rv.max() + 6)
    GS = 0.5; gnu = int((gu1 - gu0) / GS) + 1; gnv = int((gv1 - gv0) / GS) + 1
    guu, gvv = np.meshgrid(gu0 + np.arange(gnu) * GS, gv0 + np.arange(gnv) * GS)
    gE, gN = toEN(guu, gvv)
    LE, LN, LZ = lidar_ground(gE.min() - 3, gN.min() - 3, gE.max() + 3, gN.max() + 3)
    lu, lv = toGame(LE, LN)
    gz = griddata(np.c_[lu, lv], LZ, (guu, gvv), method="linear")
    hole_m = np.isnan(gz)
    if hole_m.any(): gz[hole_m] = griddata(np.c_[lu, lv], LZ, (guu[hole_m], gvv[hole_m]), method="nearest")
    gz = ndimage.gaussian_filter(gz, 2.0)  # ~1 m: knocks down return noise, keeps the real contours
    dem = zEN(gE, gN) - zTee
    gh = gz - F.z0 - zTee
    off = float(np.median(dem - gh)); gh = gh + off
    resid = float(np.percentile(np.abs(dem - gh), 90))
    # slope stats inside the ring
    inside = np.zeros(guu.shape, np.uint8)
    cv2.fillPoly(inside, [np.round(np.c_[(ru - gu0) / GS, (rv - gv0) / GS] * 8).astype(np.int32)], 1, shift=3)
    inside = inside > 0
    gy, gx = np.gradient(gh, GS)
    slope = np.hypot(gx, gy) * 100
    mgx, mgy = float(gx[inside].mean()), float(gy[inside].mean())
    # fall direction in E/N (downhill): -(gradient) in game u/v -> E/N
    de, dn = -(mgx * right[0] + mgy * fwd[0]), -(mgx * right[1] + mgy * fwd[1])
    stats = {"meanPercent": round(float(slope[inside].mean()), 2), "maxPercent": round(float(np.percentile(slope[inside], 98)), 2), "fallBearing": round(math.degrees(math.atan2(de, dn)) % 360, 1)}
    pu, pv = toGame(PIN[0], PIN[1])
    tu, tv = toGame(TREES["x"], TREES["y"]); h = TREES["h"]
    near = (tu > U0 + 2) & (tu < U1 - 2) & (tv > V0 + 2) & (tv < V1 - 2) & (h > 2.5)
    far = ~near & (tu > U0 - 750) & (tu < U1 + 750) & (tv > V0 - 450) & (tv < V1 + 700) & (h > 6)
    ni = np.where(near)[0]; fi = np.where(far)[0]; rng = np.random.default_rng(hole_no)
    if len(ni) > 5200: ni = np.sort(rng.choice(ni, 5200, replace=False))
    if len(fi) > 2600: fi = np.sort(rng.choice(fi, 2600, replace=False))
    def trees(ix):
        out = []
        for k in ix: out += [int(round(tu[k] * 10)), int(round(tv[k] * 10)), int(round(h[k] * 10)), int(TREES["kind"][k])]
        return out
    tees = []
    for i, (tid, name, e, nn) in enumerate(tees_en):
        u, v = toGame(e, nn)
        tees.append({"id": tid, "name": name, "cardYards": 0, "mappedYards": 0, "u": round(float(u), 2), "v": round(float(v), 2), "h": round(float(zEN(e, nn) - zTee), 2), "default": i == 0})
    lon_, lat_ = F.lonlat(*T0)
    data = {
        "hole": hole_no, "par": 3 if key == "putting" else 4, "strokeIndex": None, "course": "Stock Farm Club", "place": "Hamilton, Montana", "practice": key, "label": label,
        "frame": {"note": "u = metres right of the tee->target line, v = metres toward the target, h = metres above the tee. Three.js: x=u, y=h, z=-v. E/N = course aeqd metres (shared grids).",
                  "goldTeeLatLon": [float(lat_), float(lon_)], "goldTeeElevM": round(zTee + F.z0, 2), "headingDeg": round(math.degrees(math.atan2(fwd[0], fwd[1])) % 360, 2),
                  "teeEN": [round(float(T0[0]), 3), round(float(T0[1]), 3)], "fwd": [float(fwd[0]), float(fwd[1])], "zTee": round(zTee, 3)},
        "terrain": {"u0": U0, "v0": V0, "step": ST, "nu": nu, "nv": nv, "scale": 100, "h": b64i16(hgt, 100)},
        "surface": {"u0": U0, "v0": V0, "step": 1.0, "nu": su, "nv": sv, "classes": NAMES, "rle": rle_of(S)},
        "green": {"u0": float(gu0), "v0": float(gv0), "step": GS, "nu": gnu, "nv": gnv, "scale": 1000, "h": b64i16(gh, 1000),
                  "ring": [[round(float(a), 2), round(float(b), 2)] for a, b in zip(ru, rv)], "stimp": 11, "stats": stats},
        "pin": {"u": round(float(pu), 2), "v": round(float(pv), 2)},
        "tees": tees, "centerline": [[0.0, 0.0], [round(float(pu), 1), round(float(pv), 1)]],
        "trees": {"scale": 10, "near": trees(ni), "far": trees(fi), "farH": (zEN(TREES["x"][fi], TREES["y"][fi]) - zTee).round(1).tolist()},
        "naip": "tex/practice-" + key + "-naip.jpg",
        "sources": ["USGS 3DEP lidar / QL2 bare-earth DEM (MT_RavalliGraniteCusterPowder_2019_B19)", "USGS 3DEP lidar ground returns (LAZ class 2) for the green surface", "OpenStreetMap practice facilities", "USDA NAIP imagery", "USGS 3DEP lidar canopy (trees)"],
    }
    return data, S, toGame, toEN, (len(LZ), round(off, 2), round(resid, 2))

R = W["range"]
# ---- driving range: centre of the north tee line, hitting south toward the real target greens / yardage markers
tee_c = R["north"]["c"]; tgt = R["targetGreens"][0]
yard = {y["yd"]: y["EN"] for y in R["yardage"]}
rng_data, S, toGame, toEN, info = build("range", 101, tee_c, tgt["c"], tgt["poly"], (-150, 150, -60, 330),
    [("range", "Range Tee", tee_c[0], tee_c[1])], "Driving Range")
def game_pt(e, n): u, v = toGame(e, n); return [round(float(u), 2), round(float(v), 2)]
rng_data["range"] = {
    "yardage": [{"yd": y["yd"], "uv": game_pt(*y["EN"])} for y in R["yardage"]],
    "targets": [{"uv": game_pt(*g["c"]), "ring": [game_pt(*p) for p in g["poly"]]} for g in R["targetGreens"]],
    "bays": [game_pt(*s["c"]) for s in R["north"]["strips"]],
}
print("range", rng_data["frame"]["headingDeg"], "lidar pts", info, "targets", [t["uv"] for t in rng_data["range"]["targets"]], "yardage", [(y["yd"], y["uv"]) for y in rng_data["range"]["yardage"]])
open("public/holes/practice-range.json", "w").write(json.dumps(rng_data, separators=(",", ":")))
bake_naip("x", rng_data, S, None, toEN)
import shutil; shutil.move("public/tex/holex-naip.jpg", "public/tex/practice-range-naip.jpg")

# ---- practice putting green: frame looks west toward the Bitterroots; the cup sits 6 m west of the green's centre
PG = W["puttingGreen"]; c = np.array(PG["c"], float)
pdata, S2, toGame2, toEN2, info2 = build("putting", 102, (c[0] + 7, c[1]), (c[0] - 5, c[1]), PG["poly"], (-90, 90, -70, 90),
    [("putting", "Practice Green", c[0] + 7, c[1])], "Putting Green")
print("putting", pdata["frame"]["headingDeg"], "lidar pts", info2, "stats", pdata["green"]["stats"], "ring pts", len(pdata["green"]["ring"]))
open("public/holes/practice-putting.json", "w").write(json.dumps(pdata, separators=(",", ":")))
bake_naip("y", pdata, S2, None, toEN2)
shutil.move("public/tex/holey-naip.jpg", "public/tex/practice-putting-naip.jpg")
m = json.load(open("public/course-manifest.json"))
m["practice"] = {"range": {"data": "holes/practice-range.json", "naip": "tex/practice-range-naip.jpg"}, "putting": {"data": "holes/practice-putting.json", "naip": "tex/practice-putting-naip.jpg"}}
json.dump(m, open("public/course-manifest.json", "w"), indent=1)
print("ok")
