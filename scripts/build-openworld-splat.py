#!/usr/bin/env python3
"""Open-world terrain splat maps (1 m/px, north-up over the whole property + Stock Farm Rd corridor).

splat-a.png  R mown turf (fairway / tee / green / fringe)  G golf rough  B native + fescue  A bunker sand
splat-b.png  R mowing stripe phase (along each hole)       G OSM meadow / pasture           B classified (1 inside a hole's
             surface grid, so the shader trusts the classes; 0 = NAIP-guided natural ground)

Sources: every hole's 1 m surface class grid (public/holes/hole-N.json, OSM + NAIP + lidar derived, per-hole game frame
-> world E/N via its frame), lidar green rings and OSM meadows from public/openworld/world.json.
"""
import base64, json, math, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.join(os.path.dirname(__file__), "..")
W = json.load(open(os.path.join(ROOT, "public/openworld/world.json")))
E0, E1, N0, N1 = -2560.0, 296.0, -340.0, 1340.0
NX, NY = int(E1 - E0), int(N1 - N0)
print("splat", NX, "x", NY)

mown = np.zeros((NY, NX), np.float32); rough = np.zeros_like(mown); native = np.zeros_like(mown); sand = np.zeros_like(mown)
stripe = np.zeros_like(mown); meadow = np.zeros_like(mown); cls = np.zeros_like(mown)
# pixel centres
ee, nn = np.meshgrid(E0 + np.arange(NX) + 0.5, N1 - np.arange(NY) - 0.5)

def rle_decode(b64, n):
    b = base64.b64decode(b64); out = np.zeros(n, np.uint8); k = 0
    for i in range(0, len(b) - 1, 2):
        out[k:k + b[i + 1]] = b[i]; k += b[i + 1]
    return out

for h in range(1, 19):
    d = json.load(open(os.path.join(ROOT, "public/holes/hole-%d.json" % h)))
    f = d["frame"]; te, tn = f["teeEN"]; fe, fn = f["fwd"]; re_, rn = fn, -fe
    s = d["surface"]; u0, v0, nu, nv = s["u0"], s["v0"], s["nu"], s["nv"]
    C = rle_decode(s["rle"], nu * nv).reshape(nv, nu)
    # world bbox of this hole grid
    cs = [(te + u * re_ + v * fe, tn + u * rn + v * fn) for u in (u0, u0 + nu) for v in (v0, v0 + nv)]
    xe0 = max(0, int(min(c[0] for c in cs) - E0)); xe1 = min(NX, int(max(c[0] for c in cs) - E0) + 1)
    yn0 = max(0, int(N1 - max(c[1] for c in cs))); yn1 = min(NY, int(N1 - min(c[1] for c in cs)) + 1)
    E = ee[yn0:yn1, xe0:xe1]; N = nn[yn0:yn1, xe0:xe1]
    de, dn = E - te, N - tn
    u = de * re_ + dn * rn; v = de * fe + dn * fn
    i = np.floor(u - u0).astype(int); j = np.floor(v - v0).astype(int)
    ok = (i >= 0) & (j >= 0) & (i < nu) & (j < nv)
    c = np.full(E.shape, 255, np.uint8); c[ok] = C[j[ok], i[ok]]
    inside = ok
    sl = (slice(yn0, yn1), slice(xe0, xe1))
    m_m = np.isin(c, [2, 3, 4, 5]).astype(np.float32)
    m_r = (c == 1).astype(np.float32)
    m_n = np.where(c == 0, 1.0, np.where(c == 7, 0.75, 0.0)).astype(np.float32)
    m_s = (c == 6).astype(np.float32)
    mown[sl] = np.maximum(mown[sl], m_m); rough[sl] = np.maximum(rough[sl], m_r)
    native[sl] = np.where(inside & (m_m + m_r + m_s > 0), native[sl] * 0, np.maximum(native[sl], m_n * inside))
    sand[sl] = np.maximum(sand[sl], m_s)
    cls[sl] = np.maximum(cls[sl], inside.astype(np.float32))
    # mowing stripes: 9 m bands across the line of play (light / dark alternate along v), tee pads + fairway
    ph = (np.floor(v / 9.0) % 2).astype(np.float32)
    stripe[sl] = np.where(m_m > 0, ph, stripe[sl])
    print("hole", h, "grid", nu, nv, "mown px", int(m_m.sum()))

def poly_mask(polys, blur=0):
    im = Image.new("L", (NX, NY), 0); g = ImageDraw.Draw(im)
    for p in polys:
        if len(p) >= 3: g.polygon([(e - E0, N1 - n) for e, n in p], fill=255)
    if blur: im = im.filter(ImageFilter.GaussianBlur(blur))
    return np.asarray(im, np.float32) / 255.0

greens = poly_mask([hh["green"] for hh in W["holes"]])
mown = np.maximum(mown, greens); stripe = np.where(greens > 0.5, 0.5, stripe)
meadow = poly_mask([p["poly"] for p in W["pastures"]], 2)
# mown rings never inside meadows; native never under greens
native = native * (1 - greens)

def soft(a, r):
    return np.asarray(Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r)), np.uint8)

A = np.dstack([soft(mown, 0.8), soft(rough, 1.2), soft(native, 1.4), soft(sand, 0.6)])
B = np.dstack([soft(stripe, 0.9), soft(meadow, 1.5), soft(cls, 3.0)])
Image.fromarray(A, "RGBA").save(os.path.join(ROOT, "public/openworld/splat-a.png"), optimize=True)
Image.fromarray(B, "RGB").save(os.path.join(ROOT, "public/openworld/splat-b.png"), optimize=True)
meta = {"eMin": E0, "eMax": E1, "nMin": N0, "nMax": N1, "mpp": 1.0, "a": "openworld/splat-a.png", "b": "openworld/splat-b.png"}
json.dump(meta, open(os.path.join(ROOT, "public/openworld/splat.json"), "w"))
print("wrote", meta, os.path.getsize(os.path.join(ROOT, "public/openworld/splat-a.png")), os.path.getsize(os.path.join(ROOT, "public/openworld/splat-b.png")))
