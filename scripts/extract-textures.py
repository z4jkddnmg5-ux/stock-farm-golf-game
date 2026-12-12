#!/usr/bin/env python3
"""Bake the VR app's real imagery into game textures, aligned to the game frame (see extract-hole1.py).
  public/tex/hole1-naip.jpg  - USDA NAIP ortho (the VR app's course imagery) over the 340 x 550 m play corridor at 0.2 m/px,
                               with the VR app's photoreal Hole 1 green render inside the green + collar and crisp sand in the
                               mapped bunkers
  public/tex/mid.jpg         - NAIP / 10 m imagery for the 1.4 x 1.6 km ring around the hole
  public/tex/backdrop.jpg    - 10 m / 50 m imagery for the Bitterroot + Sapphire backdrop
  public/tex/pines.webp      - photoreal ponderosa impostor cards (rendered by render-tree-cards.py from the CC0 pine the VR renders use)
Run with /workspace/golf-app-design/prerender/pyenv/bin/python scripts/extract-textures.py
"""
import sys, json, math, base64, os
import numpy as np, cv2
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
PR = "/workspace/golf-app-design/prerender"
sys.path.insert(0, PR + "/scripts")
from geo import Frame, lonlat_to_merc
from pyproj import Transformer
TER = "/workspace/andrew-tanners-stock-farm/data/terrain/stock-farm"
cfg = json.load(open(PR + "/configs/v5-hole-1.json"))
F = Frame(cfg["lat0"], cfg["lon0"], cfg["z0"])
D = json.load(open("public/hole1-data.json"))
meta = json.load(open(TER + "/meta.json"))
os.makedirs("public/tex", exist_ok=True)

# game frame <-> local E/N (same construction as extract-hole1.py)
glat, glon = D["frame"]["goldTeeLatLon"]
T0 = np.array(F.xy(glon, glat))
PIN = np.array(cfg["pin_xy"])
fwd = (PIN - T0) / np.linalg.norm(PIN - T0)
right = np.array([fwd[1], -fwd[0]])
def toEN(u, v):
    return T0[0] + u * right[0] + v * fwd[0], T0[1] + u * right[1] + v * fwd[1]
def grid_lonlat(u0, u1, v0, v1, mpp):
    W = int(round((u1 - u0) / mpp)); H = int(round((v1 - v0) / mpp))
    uu = u0 + (np.arange(W) + 0.5) * mpp
    vv = v1 - (np.arange(H) + 0.5) * mpp  # image row 0 = far end (max v)
    U, V = np.meshgrid(uu, vv)
    E, N = toEN(U, V)
    lon, lat = F.lonlat(E, N)
    return U, V, np.asarray(lon), np.asarray(lat), W, H

def load(path):
    return cv2.cvtColor(cv2.imread(path, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB).astype(np.float32) / 255
course = load(TER + "/imagery.jpg"); near = load(TER + "/near-imagery.jpg"); wide = load(TER + "/wide-imagery.jpg")
def sample_course(lon, lat):
    t = meta["terrain"]; H, W = course.shape[:2]
    X, Y = lonlat_to_merc(lon, lat)
    px = (X - t["minX"]) / (t["maxX"] - t["minX"]) * W - 0.5
    py = (t["maxY"] - Y) / (t["maxY"] - t["minY"]) * H - 0.5
    inside = (px >= 0) & (py >= 0) & (px <= W - 1) & (py <= H - 1)
    return cv2.remap(course, px.astype(np.float32), py.astype(np.float32), cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT), inside
def sample_ll(img, spec, lon, lat):
    H, W = img.shape[:2]
    px = (lon - spec["west"]) / (spec["east"] - spec["west"]) * W - 0.5
    py = (spec["north"] - lat) / (spec["north"] - spec["south"]) * H - 0.5
    inside = (px >= 0) & (py >= 0) & (px <= W - 1) & (py <= H - 1)
    return cv2.remap(img, px.astype(np.float32), py.astype(np.float32), cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT), inside

def grade(rgb, sat=1.18, con=1.07, warm=(1.03, 1.0, 0.93), gain=1.04):
    lum = rgb.mean(-1, keepdims=True)
    rgb = lum + (rgb - lum) * sat
    rgb = (rgb - 0.45) * con + 0.45
    return np.clip(rgb * np.array(warm, np.float32) * gain, 0, 1)
def save(rgb, path, q):
    Image.fromarray((np.clip(rgb, 0, 1) * 255 + 0.5).astype(np.uint8)).save(path, quality=q, optimize=True, progressive=True)
    print(path, rgb.shape[1], "x", rgb.shape[0], os.path.getsize(path) // 1024, "KB")

# ---------- core corridor ----------
s = D["surface"]
MPP = 0.2
u0, v0 = s["u0"], s["v0"]; u1 = u0 + s["nu"] * s["step"]; v1 = v0 + s["nv"] * s["step"]
U, V, lon, lat, W, H = grid_lonlat(u0, u1, v0, v1, MPP)
base, inside = sample_course(lon, lat)
print("core inside NAIP", float(inside.mean()))
rgb = grade(base)
# NAIP tree shadows read blue-violet: pull them back to warm dark turf / earth
lum0 = rgb.mean(-1, keepdims=True)
shadow = np.clip((0.32 - lum0) / 0.2, 0, 1)
rgb = rgb * (1 - 0.6 * shadow) + (lum0 * np.array([1.05, 1.12, 0.78], np.float32)) * 0.6 * shadow
# class grid -> soft masks at 0.2 m
b = base64.b64decode(s["rle"]); cls = np.zeros(s["nu"] * s["nv"], np.uint8); k = 0
for i in range(0, len(b), 2): cls[k:k + b[i + 1]] = b[i]; k += b[i + 1]
cls = cls.reshape(s["nv"], s["nu"])[::-1]  # row 0 = far end
def mask(ids, blur):
    m = np.isin(cls, ids).astype(np.float32)
    m = cv2.resize(m, (W, H), interpolation=cv2.INTER_LINEAR)
    return cv2.GaussianBlur(m, (0, 0), blur)
lum = base.mean(-1, keepdims=True)
# crisp mapped turf colours (the same OSM/NAIP surface masks the physics uses) blended into the photo
TURF = {1: ([0.34, 0.47, 0.17], 0.42), 2: ([0.47, 0.63, 0.22], 0.45), 3: ([0.5, 0.66, 0.24], 0.5), 5: ([0.4, 0.6, 0.22], 0.45),
        7: ([0.72, 0.62, 0.36], 0.3), 0: ([0.58, 0.51, 0.33], 0.2), 8: ([0.74, 0.72, 0.68], 0.55)}
detail = (lum - lum.mean()) / (lum.std() + 1e-6)
vv_img = V  # metres along the hole, for mowing stripes
for cid, (colr, amt) in TURF.items():
    mk = mask([cid], 1.0)[..., None]
    c = np.array(colr, np.float32) * (1 + 0.12 * detail)
    if cid in (2, 3):
        c = c * (1 + np.where((np.floor(vv_img / 7) % 2) == 0, 0.07, -0.06)[..., None])
    rgb = rgb * (1 - amt * mk) + np.clip(c, 0, 1) * amt * mk
# bunkers: crisp warm sand that keeps NAIP rake/lip tone
bk = mask([6], 1.2)[..., None]
sand = np.array([0.90, 0.83, 0.67], np.float32) * (0.82 + 0.35 * (lum - lum.mean()) / (lum.std() + 1e-6) * 0.25)
rgb = rgb * (1 - 0.88 * bk) + np.clip(sand, 0, 1) * 0.88 * bk
# water: deepen
wt = mask([9], 1.5)[..., None]
rgb = rgb * (1 - 0.5 * wt) + np.array([0.16, 0.27, 0.30], np.float32) * 0.5 * wt
# VR app photoreal green render inside the green + collar
G = json.load(open("/workspace/stockfarm-vr/web/public/greens/hole-1.json"))
gimg = load("/workspace/stockfarm-vr/web/public/greens/hole-1-vr.jpg"); gh_, gw_ = gimg.shape[:2]
gproj = Transformer.from_crs("EPSG:4326", f"+proj=aeqd +lat_0={G['origin']['lat']} +lon_0={G['origin']['lon']} +datum=WGS84 +units=m", always_xy=True)
ge, gn = gproj.transform(lon, lat)
ge = np.asarray(ge); gn = np.asarray(gn)
spanE = G["cols"] * G["step"]; spanN = G["rows"] * G["step"]
gpx = ((ge - G["e0"] + G["step"] / 2) / spanE * gw_ - 0.5).astype(np.float32)
gpy = ((G["n0"] - G["step"] / 2 + spanN - gn) / spanN * gh_ - 0.5).astype(np.float32)
gsamp = cv2.remap(gimg, gpx, gpy, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)
ring = np.array(D["green"]["ring"])
rp = np.c_[(ring[:, 0] - u0) / MPP, (v1 - ring[:, 1]) / MPP]
gm = np.zeros((H, W), np.uint8); cv2.fillPoly(gm, [np.round(rp * 8).astype(np.int32)], 255, lineType=cv2.LINE_AA, shift=3)
gdist = cv2.distanceTransform((gm < 128).astype(np.uint8), cv2.DIST_L2, 5) * MPP  # metres outside the green
gwt = np.clip(1 - (gdist - 1.6) / 1.4, 0, 1)[..., None]  # green + 1.6 m collar, 1.4 m feather
inimg = ((gpx > 2) & (gpy > 2) & (gpx < gw_ - 3) & (gpy < gh_ - 3)).astype(np.float32)[..., None]
gwt *= inimg
rgb = rgb * (1 - gwt) + grade(gsamp, sat=1.05, con=1.03, warm=(1.0, 1.0, 0.97), gain=1.02) * gwt
save(rgb, "public/tex/hole1-naip.jpg", 84)
# alignment overlay for inspection
ov = (np.clip(rgb, 0, 1) * 255).astype(np.uint8).copy()
cv2.polylines(ov, [np.round(rp).astype(np.int32)], True, (255, 0, 255), 2)
edge = cv2.Canny((np.isin(cls, [6]).astype(np.uint8) * 255), 50, 150); edge = cv2.resize(edge, (W, H), interpolation=cv2.INTER_NEAREST) > 0
ov[edge] = (0, 255, 255)
edge2 = cv2.resize(cv2.Canny((np.isin(cls, [2, 3]).astype(np.uint8) * 255), 50, 150), (W, H), interpolation=cv2.INTER_NEAREST) > 0
ov[edge2] = (255, 255, 0)
Image.fromarray(ov).save("tmp-verify/naip-align.jpg", quality=80)

# ---------- mid ring ----------
m = D["mid"]
mu1 = m["u0"] + (m["nu"] - 1) * m["step"]; mv1 = m["v0"] + (m["nv"] - 1) * m["step"]
U, V, lon, lat, W, H = grid_lonlat(m["u0"], mu1, m["v0"], mv1, 1.25)
c_, cin = sample_course(lon, lat)
n_, _ = sample_ll(near, meta["near"], lon, lat)
w = cv2.GaussianBlur(cin.astype(np.float32), (0, 0), 6)[..., None]
save(grade(c_ * w + n_ * (1 - w)), "public/tex/mid.jpg", 80)

# ---------- backdrop ----------
bd = D["backdrop"]
bu1 = bd["u0"] + (bd["nu"] - 1) * bd["step"]; bv1 = bd["v0"] + (bd["nv"] - 1) * bd["step"]
U, V, lon, lat, W, H = grid_lonlat(bd["u0"], bu1, bd["v0"], bv1, 30.0)
n_, nin = sample_ll(near, meta["near"], lon, lat)
w_, _ = sample_ll(wide, meta["wide"], lon, lat)
w = cv2.GaussianBlur(nin.astype(np.float32), (0, 0), 8)[..., None]
save(grade(n_ * w + w_ * (1 - w), sat=1.1), "public/tex/backdrop.jpg", 80)

# ---------- pine impostor atlas ----------
cards = [Image.open(f"tmp-verify/cards/pine_{v}.png").convert("RGBA") for v in "abc"]
atlas = Image.new("RGBA", (1536, 1024), (0, 0, 0, 0))
for i, c in enumerate(cards): atlas.alpha_composite(c, (i * 512, 0))
# bleed colour into transparent texels so mipmaps don't halo
a = np.asarray(atlas).astype(np.float32); al = a[..., 3:] / 255
col = a[..., :3] * al; blur_c = cv2.GaussianBlur(col, (0, 0), 6); blur_a = cv2.GaussianBlur(al, (0, 0), 6)
fill = blur_c / np.maximum(blur_a, 1e-4)[..., None]
a[..., :3] = np.where(al > 0.02, a[..., :3], fill)
atlas = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA").resize((1152, 768), Image.LANCZOS)
atlas.save("public/tex/pines.webp", quality=82, method=6)
print("public/tex/pines.webp", os.path.getsize("public/tex/pines.webp") // 1024, "KB")
