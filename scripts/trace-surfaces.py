#!/usr/bin/env python3
"""Trace the Stock Farm Club playing surfaces from high-resolution satellite imagery (our "Google Earth" view).

Why: the OpenStreetMap fairway polygons the first extraction used are badly off (they wander through the native sagebrush and
miss most of the real mown fairway). Irrigated, mown turf is unmistakable from orbit in this dry Montana valley, so we trace it.

Inputs (read-only)
  /workspace/sf-sat/course-en-025.jpg(.json) - z19 satellite mosaic resampled north-up to the course aeqd frame at 0.25 m/px
                                               (scripts/fetch-satellite.py). Reference only: it is NOT shipped with the game.
  prerender OSM masks (renders/v6-3d-hole-1) - greens, tees, cart paths, water, fescue: kept where they agree with the imagery
  data-course/chm.npy                        - USGS 3DEP lidar canopy height (EPSG:6514, 1 m), so pines are not traced as turf
  course-data/trace-edits.json               - per-hole manual corrections traced by eye from the imagery + club drone tours
Output
  course-data/traced-surfaces.png  - uint8 class ids on the prerender 'hr' grid (0.35 m, north-up), read by extract-course.py
  /workspace/sf-sat/traced-overlay.jpg - preview
Classes: 0 native, 1 rough, 2 fairway, 3 tee, 4 green, 5 fringe, 6 bunker, 7 fescue, 8 cart, 9 water
Run: /workspace/golf-app-design/prerender/pyenv/bin/python scripts/trace-surfaces.py
"""
import json, os, sys
import numpy as np, cv2
from scipy import ndimage
from PIL import Image
from pyproj import Transformer
Image.MAX_IMAGE_PIXELS = None
PR = "/workspace/golf-app-design/prerender"
sys.path.insert(0, PR + "/scripts")
from geo import Frame
cfg1 = json.load(open(PR + "/configs/v5-hole-1.json"))
F = Frame(cfg1["lat0"], cfg1["lon0"], cfg1["z0"])
hx0, hx1, hy0, hy1, hres = cfg1["hr"]
R1 = PR + "/renders/v6-3d-hole-1"
ids = np.asarray(Image.open(R1 + "/ids_hr.png")); O_bunker = ids[..., 0] > 127; O_green = ids[..., 1] > 127; del ids
t_ = np.asarray(Image.open(R1 + "/turf_hr.png")); O_turf = t_[..., 0] > 127; O_fair = t_[..., 1] > 127; del t_
xa = np.asarray(Image.open(R1 + "/x3d_a.png")); O_tee = xa[..., 0] > 127; O_fringe = xa[..., 1] > 127; O_fescue = xa[..., 2] > 89; del xa
xb = np.asarray(Image.open(R1 + "/x3d_b.png")); O_cart = xb[..., 2] > 127; del xb
O_water = np.load(R1 + "/water_hr.npy") > 0.5
H, W = O_green.shape
PX = hres  # metres per pixel
def m2px(m): return max(1, int(round(m / PX)))
def disk(m):
    r = m2px(m); return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
def dist_m(mask): return ndimage.distance_transform_edt(~mask) * PX
def drop_small(mask, min_m2, keep=None):
    lab, n = ndimage.label(mask)
    if n == 0: return mask
    area = ndimage.sum(mask, lab, np.arange(1, n + 1)) * PX * PX
    ok = np.r_[False, area >= min_m2]
    if keep is not None:
        hit = ndimage.maximum(keep, lab, np.arange(1, n + 1)).astype(bool); ok |= np.r_[False, hit]
    return ok[lab]
def fill_small_holes(mask, max_m2):
    holes = ndimage.binary_fill_holes(mask) & ~mask
    lab, n = ndimage.label(holes)
    if n == 0: return mask
    area = ndimage.sum(holes, lab, np.arange(1, n + 1)) * PX * PX
    return mask | (np.r_[False, area <= max_m2][lab])

# ---- imagery on the hr grid ----
SM = json.load(open("/workspace/sf-sat/course-en-025.json"))
sat = cv2.imread("/workspace/sf-sat/course-en-025.jpg")
cols = (hx0 + (np.arange(W) + 0.5) * PX - SM["e0"]) / SM["mpp"] - 0.5
rows = (SM["n1"] - (hy1 - (np.arange(H) + 0.5) * PX)) / SM["mpp"] - 0.5
mx, my = np.meshgrid(cols.astype(np.float32), rows.astype(np.float32))
img = cv2.remap(sat, mx, my, cv2.INTER_AREA if False else cv2.INTER_LINEAR); del sat, mx, my
lab_ = cv2.cvtColor(cv2.GaussianBlur(img, (0, 0), 0.8), cv2.COLOR_BGR2LAB).astype(np.float32)
L = lab_[..., 0] * (100 / 255); A = lab_[..., 1] - 128; B = lab_[..., 2] - 128; del lab_
chroma = np.hypot(A, B)
# local texture: mown turf is smooth, willows / sage / shrubs are rough
Lr = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)[..., 0].astype(np.float32) * (100 / 255)
sg = 1.2 / PX
wg = (-A > 8).astype(np.float32)   # variance over green pixels only, so sand / path edges do not read as rough texture
gw = cv2.GaussianBlur(wg, (0, 0), sg) + 1e-3
mu = cv2.GaussianBlur(Lr * wg, (0, 0), sg) / gw
tex = np.sqrt(np.maximum(cv2.GaussianBlur(Lr * Lr * wg, (0, 0), sg) / gw - mu * mu, 0)); del Lr, mu, wg, gw

# ---- lidar canopy on the hr grid ----
CM = json.load(open(PR + "/data-course/chm.json")); chm = np.load(PR + "/data-course/chm.npy", mmap_mode="r")
E, N = np.meshgrid(hx0 + (np.arange(W) + 0.5) * PX, hy1 - (np.arange(H) + 0.5) * PX)
tr = Transformer.from_crs(F.proj, CM["crs"], always_xy=True)
canopy = np.zeros((H, W), bool)
for r0 in range(0, H, 800):
    sx, sy = tr.transform(E[r0:r0 + 800], N[r0:r0 + 800])
    c = np.round(np.asarray(sx) - CM["E0"] - 0.5).astype(int); r = np.round(CM["N0"] + CM["H"] - np.asarray(sy) - 0.5).astype(int)
    ok = (c >= 0) & (r >= 0) & (c < CM["W"]) & (r < CM["H"])
    v = np.zeros(c.shape, np.float32); v[ok] = chm[r[ok], c[ok]]
    canopy[r0:r0 + 800] = v > 2.0
del E, N

# ---- golf area: the course features from OSM, generously dilated (keeps neighbours' house lawns out) ----
golf_core = O_turf | O_fair | O_tee | O_green | O_bunker
golf_area = cv2.dilate(golf_core.astype(np.uint8), disk(30)) > 0

# ---- mown irrigated turf ----
green_ness = -A
turf = (green_ness > 12.5) & (L > 14)
if os.environ.get("TRACE_DEBUG"):
    def at(e, n_, r=6):
        c = int((e - hx0) / PX); rr = int((hy1 - n_) / PX); return tex[rr - r:rr + r, c - r:c + r]
    for nm, (e, n_) in {"fw4": (-200, 60), "fw3": (-150, 230), "creek": (-327, 39), "creek2": (-300, 50), "green3": (-292, 148)}.items():
        print(nm, np.round(np.percentile(at(e, n_, 20), [10, 50, 90]), 1))
    tt = turf & O_green; print("green tex", np.percentile(tex[tt], [50, 90, 98]))
    tt = turf & ~canopy & golf_core; print("turf tex", np.percentile(tex[tt], [50, 80, 90, 95, 98]))
turf &= cv2.GaussianBlur(tex, (0, 0), 2.0 / PX) < 7.0   # shrubs / willows along the creeks are green but rough
turf &= ~(canopy & (green_ness < 20))           # pine crowns are only weakly green; strong turf under a crown edge stays
turf = cv2.morphologyEx(turf.astype(np.uint8), cv2.MORPH_OPEN, disk(0.6)) > 0
turf = cv2.morphologyEx(turf.astype(np.uint8), cv2.MORPH_CLOSE, disk(1.4)) > 0
turf = fill_small_holes(turf, 260.0)            # trees standing in the fairway, their shadows, divots
# turf running under a pine's crown or its shadow (the canopy hides it from orbit): bridge gaps of up to ~9 m
bridge = (cv2.morphologyEx(turf.astype(np.uint8), cv2.MORPH_CLOSE, disk(4.5)) > 0) & ~turf & (canopy | (L < 24))
turf |= bridge
turf = fill_small_holes(turf, 260.0)
turf |= O_green | O_tee & (green_ness > 6)
turf = drop_small(turf, 45.0, keep=O_green | O_tee)
golf_turf = turf & golf_area
lawn = turf & ~golf_area

# ---- bunkers: bright low-chroma sand touching / inside turf, not the cart paths ----
cart = O_cart.copy()
if os.path.exists("course-data/cart-paths.json"):  # vector centre lines traced from the imagery (scripts/trace-cartpaths.py), 2.4 m wide
    CP = json.load(open("course-data/cart-paths.json"))
    cm = np.zeros((H, W), np.uint8)
    for P_ in CP["paths"]:
        P_ = np.array(P_); xy = np.c_[(P_[:, 0] - hx0) / PX - 0.5, (hy1 - P_[:, 1]) / PX - 0.5]
        cv2.polylines(cm, [np.round(xy * 16).astype(np.int32)], False, 255, max(1, int(round(CP["width"] / PX))), cv2.LINE_AA, shift=4)
    cart = cm >= 128; del cm
sand = (L > 60) & (chroma < 22) & (B > -2) & ~canopy
sand &= dist_m(golf_turf) < 6.0
sand &= ~(cv2.dilate(cart.astype(np.uint8), disk(1.8)) > 0)
sand = cv2.morphologyEx(sand.astype(np.uint8), cv2.MORPH_OPEN, disk(0.5)) > 0
sand = cv2.morphologyEx(sand.astype(np.uint8), cv2.MORPH_CLOSE, disk(0.5)) > 0
sand = fill_small_holes(sand, 6.0)
# thin, long strips are paths/tracks, not bunkers: require a 1.1 m inscribed radius
core = ndimage.distance_transform_edt(sand) * PX > 1.1
sand = drop_small(sand, 4.0) & (ndimage.label(sand)[0] > 0)
lab, n = ndimage.label(sand)
if n:
    keep = ndimage.maximum(core, lab, np.arange(1, n + 1)).astype(bool)
    dd, (iy, ix) = ndimage.distance_transform_edt(~sand, return_indices=True); dd *= PX
    ring = (dd > 0.8) & (dd < 3.5)
    rl = np.where(ring, lab[iy, ix], 0); del dd, iy, ix
    tot = ndimage.sum(ring, rl, np.arange(1, n + 1)); tf = ndimage.sum(ring & golf_turf, rl, np.arange(1, n + 1))
    print("bunker cands", n, "core ok", int(keep.sum()), "turf frac", np.round(np.percentile(tf / np.maximum(tot, 1), [10, 50, 90]), 2))
    keep &= (tf / np.maximum(tot, 1)) >= 0.15      # real bunkers sit in / against mown turf; path bends and bare dirt do not
    sand = np.r_[False, keep][lab]

# ---- water ----
water = O_water.copy()
wimg = (L < 30) & (B < 2) & (A > -14) & ~canopy
wimg = drop_small(cv2.morphologyEx(wimg.astype(np.uint8), cv2.MORPH_OPEN, disk(1.5)) > 0, 250.0)
water |= wimg & (cv2.dilate(O_water.astype(np.uint8), disk(12)) > 0)
water = fill_small_holes(water, 50.0)

# ---- assemble ----
S = np.zeros((H, W), np.uint8)
# open bunchgrass (smooth, light tan) vs sagebrush (dark crowns speckling the ground): both visible from orbit
Lr = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)[..., 0].astype(np.float32) * (100 / 255)
sg = 1.5 / PX
mu = cv2.GaussianBlur(Lr, (0, 0), sg); txa = np.sqrt(np.maximum(cv2.GaussianBlur(Lr * Lr, (0, 0), sg) - mu * mu, 0)); del mu
txs = cv2.GaussianBlur(txa, (0, 0), 3.0 / PX); Ls = cv2.GaussianBlur(Lr, (0, 0), 3.0 / PX); del Lr, txa
grass = (txs < 6.5) & (Ls > 40) & ~canopy & ~turf & golf_area
grass = cv2.morphologyEx(grass.astype(np.uint8), cv2.MORPH_OPEN, disk(2.0)) > 0
grass = cv2.morphologyEx(grass.astype(np.uint8), cv2.MORPH_CLOSE, disk(2.0)) > 0
grass = drop_small(grass, 150.0) & ~turf
S[grass] = 7
S[lawn] = 1
edge = dist_m(~golf_turf)                       # metres from the nearest non-turf pixel
fair = golf_turf & (edge > 2.6)
fair = cv2.morphologyEx(fair.astype(np.uint8), cv2.MORPH_OPEN, disk(2.0)) > 0
fair = drop_small(fair, 120.0)
S[golf_turf] = 1
S[fair] = 2
tee = O_tee & (turf | (green_ness > 6))
tee = drop_small(tee, 12.0)
# every mapped tee marker (VR elevation tees): the small mown pad it sits on is a tee box, even if OSM missed it
VRE = "/workspace/stockfarm-vr/web/public/elevation"
lab_t, nt = ndimage.label(turf)
area_t = ndimage.sum(turf, lab_t, np.arange(1, nt + 1)) * PX * PX if nt else np.zeros(0)
dd_t, (iy_t, ix_t) = ndimage.distance_transform_edt(~turf, return_indices=True)
for hn in range(1, 19):
    for t in json.load(open(f"{VRE}/hole-{hn}.json"))["tees"]:
        te, tn = F.xy(t["lon"], t["lat"]); c = int((te - hx0) / PX); rr = int((hy1 - tn) / PX)
        if not (0 <= c < W and 0 <= rr < H): continue
        if dd_t[rr, c] * PX <= 4.0:
            k = lab_t[iy_t[rr, c], ix_t[rr, c]]
            if k and area_t[k - 1] < 900: tee |= lab_t == k; continue
        if not tee[max(rr - 6, 0):rr + 7, max(c - 6, 0):c + 7].any():
            cv2.circle(tee.view(np.uint8), (c, rr), m2px(2.6), 1, -1)
del dd_t, iy_t, ix_t
S[tee] = 3
green = O_green
fringe = golf_turf & ~green & (dist_m(green) <= 1.6)
S[fringe] = 5
S[green] = 4
S[sand] = 6
S[cart] = 8
S[water] = 9

# ---- manual per-hole corrections (polygons in course E/N metres), traced by eye from imagery + drone tours ----
EDITS = "course-data/trace-edits.json"
if os.path.exists(EDITS):
    for ed in json.load(open(EDITS)).get("edits", []):
        pts = np.array([[(e - hx0) / PX - 0.5, (hy1 - n_) / PX - 0.5] for e, n_ in ed["poly"]])
        m = np.zeros((H, W), np.uint8); cv2.fillPoly(m, [np.round(pts * 8).astype(np.int32)], 1, shift=3)
        m = m.astype(bool)
        if "from" in ed: m &= np.isin(S, ed["from"])
        S[m] = ed["to"]
os.makedirs("course-data", exist_ok=True)
# open mown turf with no crown visible from orbit: extract-course.py drops lidar 'trees' standing on it (2019 lidar noise / removed trees)
open_turf = (green_ness > 12) & (L > 22) & (tex < 6.0) & ~sand
Image.fromarray((open_turf * 255).astype(np.uint8)).save("course-data/open-turf.png", optimize=True)
Image.fromarray(S).save("course-data/traced-surfaces.png", optimize=True)
names = ["native", "rough", "fairway", "tee", "green", "fringe", "bunker", "fescue", "cart", "water"]
print({names[i]: round(float((S == i).sum()) * PX * PX / 1e4, 2) for i in range(10)}, "ha")
print("osm fairway ha", round(float(O_fair.sum()) * PX * PX / 1e4, 2), "traced fairway ha", round(float((S == 2).sum()) * PX * PX / 1e4, 2))
ov = img.copy()
for ids_, col in (([2], (0, 255, 255)), ([1], (0, 140, 255)), ([4], (255, 0, 255)), ([6], (255, 255, 0)), ([3], (0, 0, 255)), ([9], (255, 80, 0))):
    ov[cv2.Canny(np.isin(S, ids_).astype(np.uint8) * 255, 50, 150) > 0] = col
cv2.imwrite("/workspace/sf-sat/traced-overlay.jpg", ov, [cv2.IMWRITE_JPEG_QUALITY, 88])
