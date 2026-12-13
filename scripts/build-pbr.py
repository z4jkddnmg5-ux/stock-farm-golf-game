#!/usr/bin/env python3
"""CC0 tileable PBR texture sets for Stock Farm, generated from physical micro-structure (no photos, no licences).

Every map is seamlessly periodic (FFT-filtered noise, wrapped Voronoi, rolled gradients), so it tiles on the GPU with no
seams. Output: public/textures/pbr/<set>_{albedo,normal,rough,ao}.webp  (OpenGL +Y normals, linear rough / ao);
terrain roughness + AO are packed in terrain_ra.webp.
  turf    : blade-scale combed grass micro-normal + roughness + AO (fairway / tee / green / rough)
  sand    : fine quartz grain + raked ripple normal, granular roughness (bunkers)
  native  : dusty grey-tan Montana high-desert soil with pebbles + sage litter (albedo / normal / rough)
  bark    : deep-furrowed reddish ponderosa pine plate bark (albedo / normal / rough)
  granite : Bitterroot granite aggregate for boulders + cart-path gravel (albedo / normal / rough / ao)
  needles : RGBA ponderosa needle-bough card (long 3-needle fascicles) for the hero pine .glb
  sage    : RGBA Big Sagebrush leaf-spray card (silver-grey-green 3-lobed wedge leaves on woody twigs) for sagebrush.glb
Usage: python3 scripts/build-pbr.py
"""
import os
import numpy as np
from PIL import Image
from scipy.spatial import cKDTree

OUT = "public/textures/pbr"
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(1971)


def fnoise(n, beta, lo=1.0, hi=None, aniso=(1.0, 1.0)):
    """periodic 1/f^beta noise, normalised to 0..1"""
    fx = np.fft.fftfreq(n)[None, :] * n * aniso[0]
    fy = np.fft.fftfreq(n)[:, None] * n * aniso[1]
    f = np.sqrt(fx * fx + fy * fy)
    f[0, 0] = 1
    amp = 1.0 / f ** beta
    amp[f < lo] = 0
    if hi:
        amp[f > hi] = 0
    ph = rng.normal(size=(n, n)) + 1j * rng.normal(size=(n, n))
    x = np.real(np.fft.ifft2(amp * ph))
    x -= x.min()
    return x / (x.max() + 1e-9)


def voronoi(n, cells, stretch=(1.0, 1.0)):
    """wrapped Voronoi: returns (F1, F2 - F1, cell id) on an n x n periodic tile; stretch elongates cells"""
    pts = rng.random((cells, 2))
    tiled = np.concatenate([pts + [dx, dy] for dx in (-1, 0, 1) for dy in (-1, 0, 1)])
    ids = np.tile(np.arange(cells), 9)
    sx, sy = stretch
    tree = cKDTree(tiled * [sx, sy])
    yy, xx = np.mgrid[0:n, 0:n] / n
    q = np.stack([xx.ravel() * sx, yy.ravel() * sy], 1)
    dd, ii = tree.query(q, k=2)
    return dd[:, 0].reshape(n, n), (dd[:, 1] - dd[:, 0]).reshape(n, n), ids[ii[:, 0]].reshape(n, n)


def normal_from_height(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5 * strength
    nz = np.ones_like(h)
    l = np.sqrt(dx * dx + dy * dy + 1)
    # OpenGL convention (+Y up in texture space = -row direction)
    n = np.stack([-dx / l, dy / l, nz / l], -1)
    return ((n * 0.5 + 0.5) * 255).clip(0, 255).astype(np.uint8)


def cavity_ao(h, r=6, k=3.0):
    from scipy.ndimage import uniform_filter
    blur = uniform_filter(h, size=r * 2 + 1, mode="wrap")
    ao = 1 - np.clip((blur - h) * k, 0, 1)
    return ao


def save(name, arr, q=88, size=None):
    im = Image.fromarray(arr)
    if size:
        im = im.resize((size, size), Image.LANCZOS)
    p = os.path.join(OUT, name + ".webp")
    im.save(p, "WEBP", quality=q, method=6)
    print(f"{p:48s} {os.path.getsize(p) / 1024:7.1f} KB")


def g8(x):
    return (np.clip(x, 0, 1) * 255).astype(np.uint8)


def rgb(*chs):
    return np.stack([g8(c) for c in chs], -1)


N = 1024
# ---------------------------------------------------------------- turf: combed blades + thatch
h = np.zeros((N, N))
yy, xx = np.mgrid[0:N, 0:N]
nb = 26000
bx, by = rng.random(nb) * N, rng.random(nb) * N
ang = rng.normal(0.35, 0.35, nb)  # mower-combed: blades lean mostly one way
ln = rng.uniform(8, 22, nb)
for t in np.linspace(0, 1, 12):
    px = ((bx + np.cos(ang) * ln * t) % N).astype(int)
    py = ((by + np.sin(ang) * ln * t * 0.35 - ln * t) % N).astype(int)
    np.add.at(h, (py, px), (1 - t) * 0.6 + 0.4)
from scipy.ndimage import gaussian_filter
h = gaussian_filter(h, 0.9, mode="wrap")
h = h / h.max()
h = h * 0.75 + fnoise(N, 1.4, lo=6) * 0.25
save("turf_normal", normal_from_height(h, 9.0), q=90)
rough = 0.74 + 0.18 * (1 - h) + (fnoise(N, 1.0, lo=4) - 0.5) * 0.12
turf_r = rough
turf_ao = 0.55 + 0.45 * cavity_ao(h, 3, 4.0)

# ---------------------------------------------------------------- bunker sand: grains + rake ripples
grain = fnoise(N, 0.2, lo=180)
mid = fnoise(N, 1.6, lo=3)
warp = fnoise(N, 2.0, lo=1, hi=8)
rake = 0.5 + 0.5 * np.sin((yy / N) * 2 * np.pi * 36 + warp * 6.0)
hs = rake * 0.5 + grain * 0.35 + mid * 0.3
save("sand_normal", normal_from_height(hs, 5.5), q=90)
rs = 0.82 + (grain - 0.5) * 0.22 - rake * 0.05

# ---------------------------------------------------------------- native high-desert soil + pebbles + litter
f1, f21, cid = voronoi(N, 2600)
peb = np.clip(1 - f1 * N / 7.5, 0, 1) * (rng.random(2600)[cid] > 0.55)
dust = fnoise(N, 1.7, lo=2)
fine = fnoise(N, 0.4, lo=120)
crack = np.clip(1 - fnoise(N, 1.8, lo=6) * 0, 0, 1)
hn = dust * 0.4 + fine * 0.25 + peb * 0.9
save("native_normal", normal_from_height(hn, 6.0), q=88)
tone = 0.5 + (dust - 0.5) * 0.35 + (fine - 0.5) * 0.12
pebc = rng.random(2600)[cid]
r_ = tone * 0.74 + peb * (0.18 + pebc * 0.2)
g_ = tone * 0.68 + peb * (0.16 + pebc * 0.18)
b_ = tone * 0.56 + peb * (0.16 + pebc * 0.2)
save("native_albedo", rgb(r_, g_, b_), q=86)
nat_r = 0.9 - peb * 0.18 + (fine - 0.5) * 0.08
# terrain roughness / AO packed in one RGBA map (R turf rough, G turf AO, B bunker-sand rough, A native rough):
# the terrain shader already binds many samplers, so four maps share one texture unit
ra = np.stack([g8(turf_r), g8(turf_ao), g8(rs), g8(nat_r)], -1)
im = Image.fromarray(ra, "RGBA").resize((512, 512), Image.LANCZOS)
im.save(os.path.join(OUT, "terrain_ra.webp"), "WEBP", quality=92, method=6, exact=True)
print("terrain_ra.webp", os.path.getsize(os.path.join(OUT, "terrain_ra.webp")) // 1024, "KB")

# ---------------------------------------------------------------- ponderosa bark: orange-cinnamon plates, black furrows
f1, f21, cid = voronoi(N, 70, stretch=(1.0, 0.33))  # plates elongated along the trunk (v)
plate = np.clip(f21 * N / 22.0, 0, 1) ** 0.6
flake = fnoise(N, 1.1, lo=20)
jig = voronoi(N, 900)[1]
scale = np.clip(jig * N / 6.0, 0, 1)
hb = plate * 0.75 + scale * 0.18 + flake * 0.15
save("bark_normal", normal_from_height(hb, 14.0), q=90)
pc = rng.random(70)[cid]
r_ = 0.10 + plate * (0.50 + pc * 0.16) + (flake - 0.5) * 0.08
g_ = 0.06 + plate * (0.27 + pc * 0.08) + (flake - 0.5) * 0.05
b_ = 0.04 + plate * (0.17 + pc * 0.04)
grey = (scale < 0.25) * plate * 0.12  # thin grey-lichen flake edges
save("bark_albedo", rgb(r_ + grey, g_ + grey, b_ + grey * 1.1), q=86)
save("bark_rough", g8(0.78 + (1 - plate) * 0.18 + (flake - 0.5) * 0.06), size=512)

# ---------------------------------------------------------------- Bitterroot granite (boulders + gravel cart paths)
f1, f21, cid = voronoi(N, 5200)
crystal = rng.random(5200)[cid]
feld = crystal > 0.72
bio = crystal < 0.14
weather = fnoise(N, 1.6, lo=2)
hg = weather * 0.55 + np.clip(f21 * N / 5.0, 0, 1) * 0.3 + fnoise(N, 0.6, lo=90) * 0.2
save("granite_normal", normal_from_height(hg, 7.0), q=90)
base = 0.56 + (weather - 0.5) * 0.25
r_ = np.where(feld, base * 1.12 + 0.06, np.where(bio, 0.14, base))
g_ = np.where(feld, base * 0.98 + 0.02, np.where(bio, 0.13, base * 0.98))
b_ = np.where(feld, base * 0.9, np.where(bio, 0.13, base * 0.95))
lich = (fnoise(N, 2.2, lo=3) > 0.72) * 0.5
save("granite_albedo", rgb(r_ * (1 - lich * 0.3) + lich * 0.12, g_ * (1 - lich * 0.25) + lich * 0.13, b_ * (1 - lich * 0.4) + lich * 0.05), q=86)
save("granite_rough", g8(0.7 + (1 - weather) * 0.15 - bio * 0.2 - feld * 0.06), size=512)
save("granite_ao", g8(0.6 + 0.4 * cavity_ao(hg, 5, 3.0)), size=512)

# ---------------------------------------------------------------- needle bough card (RGBA, 512)
M = 512
img = np.zeros((M, M, 4), np.float32)
from PIL import ImageDraw
card = Image.new("RGBA", (M, M), (0, 0, 0, 0))
dr = ImageDraw.Draw(card)
# twig runs from bottom-centre (attachment) up the card; long 3-needle ponderosa fascicles fan out in tufts
for tuft in range(9):
    t = tuft / 8.0
    cx = M * 0.5 + rng.normal(0, M * 0.06)
    cy = M * (0.92 - t * 0.78)
    dr.line([(M * 0.5, M * 0.98 - t * M * 0.1), (cx, cy)], fill=(70, 44, 26, 255), width=4)
    for k in range(110):
        a = rng.uniform(-np.pi, np.pi)
        L = rng.uniform(0.11, 0.2) * M * (0.75 + 0.35 * t)
        ex, ey = cx + np.cos(a) * L, cy + np.sin(a) * L * 0.9 - L * 0.15
        sh = rng.uniform(0.55, 1.0)
        tip = rng.uniform(0, 1)
        col = (int(36 * sh + 18 * tip), int(70 * sh + 22 * tip), int(34 * sh + 6 * tip), 255)
        dr.line([(cx, cy), (ex, ey)], fill=col, width=3)
arr = np.asarray(card).astype(np.float32) / 255.0
p = os.path.join(OUT, "needles.webp")
Image.fromarray((arr * 255).astype(np.uint8), "RGBA").save(p, "WEBP", quality=88, method=6)
print(f"{p:48s} {os.path.getsize(p) / 1024:7.1f} KB")

# ---------------------------------------------------------------- Big Sagebrush leaf spray (RGBA, 512)
card = Image.new("RGBA", (M, M), (0, 0, 0, 0))
dr = ImageDraw.Draw(card)
for spray in range(7):
    bx0 = M * (0.2 + 0.6 * rng.random()); by0 = M * 0.98
    tx, ty = bx0 + rng.normal(0, M * 0.12), M * (0.08 + 0.3 * rng.random())
    dr.line([(bx0, by0), (tx, ty)], fill=(92, 78, 60, 255), width=3)  # shreddy grey-brown woody twig
    for k in range(150):
        t = rng.random() ** 0.6
        cx, cy = bx0 + (tx - bx0) * t + rng.normal(0, 18), by0 + (ty - by0) * t + rng.normal(0, 14)
        a = rng.uniform(0, 2 * np.pi); L = rng.uniform(7, 15)
        ex, ey = cx + np.cos(a) * L, cy + np.sin(a) * L
        sh = rng.uniform(0.7, 1.0); silver = rng.uniform(0, 1)
        col = (int((112 + 40 * silver) * sh), int((128 + 34 * silver) * sh), int((104 + 30 * silver) * sh), 255)
        dr.line([(cx, cy), (ex, ey)], fill=col, width=4)
        dr.ellipse([ex - 2.5, ey - 2.5, ex + 2.5, ey + 2.5], fill=col)  # the blunt 3-toothed leaf tip
p = os.path.join(OUT, "sage.webp")
card.save(p, "WEBP", quality=88, method=6)
print(f"{p:48s} {os.path.getsize(p) / 1024:7.1f} KB")
