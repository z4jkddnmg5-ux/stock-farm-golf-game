#!/usr/bin/env python3
"""Botanical alpha-cutout atlas for the native Montana vegetation (public/tex/veg-atlas.webp, 2048 x 2048, 2 x 2 tiles of 1024 px).
  tile 0 (top-left)     Big Sagebrush (Artemisia tridentata) A - twisted shredded-bark stems, clustered silvery lobed foliage
  tile 1 (top-right)    Big Sagebrush B - taller, more open crown
  tile 2 (bottom-left)  Mountain shrub (bitterbrush / serviceberry / chokecherry scrub) - olive / bronze-green leaf clusters on fine twigs
  tile 3 (bottom-right) Idaho fescue / bluebunch wheatgrass (Festuca idahoensis) - arching blades, dark crown, pale gold tips, seed stalks
Each tile is drawn at 2x and Lanczos-downsampled; colour is bled into the transparent texels so mipmaps never halo.
Run: /workspace/golf-app-design/prerender/pyenv/bin/python scripts/build-veg-atlas.py
"""
import math, random
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage

S = 2048  # working size per tile (downsampled to 1024)

def lerp(a, b, t): return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(len(a)))
def jitter(c, r, k=1.0):
    return tuple(max(0, min(255, int(v * (1 + (r.random() - 0.5) * 0.16 * k) + (r.random() - 0.5) * 10 * k))) for v in c)

def branch(d, r, x, y, ang, length, width, depth, tips, segs, bark, bark_hi, spread=0.5, upbias=0.12):
    """random-walk woody stem, recursive forks; records tip and along-branch foliage anchors"""
    n = max(4, int(length / 26))
    step = length / n
    for i in range(n):
        ang += (r.random() - 0.5) * 0.32 + (-ang) * upbias * 0.25  # wander, drift back toward vertical
        nx = x + math.sin(ang) * step; ny = y - math.cos(ang) * step
        w = max(2, width * (1 - 0.55 * i / n))
        segs.append((x, y, nx, ny, w, depth))
        if i > n * 0.35 and r.random() < 0.5: tips.append((nx, ny, depth, i / n))
        x, y = nx, ny
    tips.append((x, y, depth, 1.0))
    if depth > 0:
        for _ in range(2):
            branch(d, r, x, y, ang + (r.random() - 0.5) * 2 * spread + r.choice([-1, 1]) * 0.25, length * (0.5 + r.random() * 0.25),
                   width * 0.62, depth - 1, tips, segs, bark, bark_hi, spread, upbias)

def draw_segs(d, segs, bark, bark_hi, r):
    for (x0, y0, x1, y1, w, dep) in sorted(segs, key=lambda s: -s[4]):
        c = jitter(bark, r, 0.6)
        d.line([(x0, y0), (x1, y1)], fill=c + (255,), width=int(w))
        d.ellipse([x1 - w / 2, y1 - w / 2, x1 + w / 2, y1 + w / 2], fill=c + (255,))
        if w > 5:  # shredded-bark highlight streak on the sun side
            o = w * 0.22
            d.line([(x0 - o, y0), (x1 - o, y1)], fill=jitter(bark_hi, r, 0.6) + (255,), width=max(1, int(w * 0.25)))

def lobed_leaf(d, r, x, y, ang, L, W, col, lobes=3):
    """small wedge leaf with a lobed tip (sagebrush / bitterbrush style)"""
    ca, sa = math.cos(ang), math.sin(ang)
    def P(u, v): return (x + u * sa + v * ca, y - u * ca + v * sa)
    pts = [P(0, 0), P(L * 0.55, -W * 0.42)]
    for k in range(lobes):
        t = -1 + 2 * (k + 0.5) / lobes
        pts.append(P(L * (0.93 + 0.07 * (1 - abs(t))), W * 0.5 * t - W * 0.08))
        if k < lobes - 1: pts.append(P(L * 0.8, W * 0.5 * (t + 1 / lobes)))
    pts += [P(L * 0.55, W * 0.42)]
    d.polygon(pts, fill=col + (255,))

def oval_leaf(d, r, x, y, ang, L, W, col):
    ca, sa = math.cos(ang), math.sin(ang)
    pts = []
    for k in range(10):
        t = k / 9 * math.pi
        u = (1 - math.cos(t)) / 2 * L; v = math.sin(t) * W / 2
        pts.append((x + u * sa + v * ca, y - u * ca + v * sa))
    for k in range(10):
        t = (9 - k) / 9 * math.pi
        u = (1 - math.cos(t)) / 2 * L; v = -math.sin(t) * W / 2
        pts.append((x + u * sa + v * ca, y - u * ca + v * sa))
    d.polygon(pts, fill=col + (255,))

def shrub(seed, kind):
    r = random.Random(seed)
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    base_y = S - 40
    if kind == "sage":
        bark, bark_hi = (62, 56, 50), (116, 108, 98)
        shades = {"deep": (54, 60, 42), "mid": (104, 112, 82), "silver": (156, 162, 130), "warm": (156, 150, 108), "cool": (120, 134, 108)}
        stems, H, leafL, leafW, clusterN, env = r.randint(8, 10), S * 0.26, 18, 8, 75, (0.45, 0.6)
    else:
        bark, bark_hi = (70, 56, 46), (118, 98, 80)
        shades = {"deep": (30, 42, 24), "mid": (60, 78, 38), "silver": (100, 112, 56), "warm": (116, 96, 52), "cool": (46, 72, 48)}
        stems, H, leafL, leafW, clusterN, env = r.randint(7, 9), S * 0.36, 22, 11, 80, (0.44, 0.8)
    if seed % 2 == 1 and kind == "sage": H *= 1.12; env = (0.42, 0.7)
    tips, segs = [], []
    for k in range(stems):
        x0 = S / 2 + (r.random() - 0.5) * 140
        a = (k / (stems - 1) - 0.5) * 1.5 + (r.random() - 0.5) * 0.3
        branch(d, r, x0, base_y, a, H * (0.55 + r.random() * 0.25), 34 if kind == "sage" else 22, 3, tips, segs, bark, bark_hi,
               spread=0.42, upbias=0.12 if kind == "sage" else 0.16)
    cx, cy = S / 2, base_y - S * env[1] * 0.5
    def inside(x, y, k=1.0):
        ex = (x - cx) / (S * env[0]); ey = (y - cy) / (S * env[1] * 0.52)
        return ex * ex + ey * ey < k and y < base_y - (190 if kind == 'sage' else 120)
    draw_segs(d, segs, bark, bark_hi, r)
    # foliage anchors sampled along the finer branches (never floating), dense crown
    anchors = []
    for (x0, y0, x1, y1, w, dep) in segs:
        if dep > 2 and r.random() < 0.7: continue
        for t in (0.3, 0.75):
            x, y = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
            if inside(x, y, 1.05): anchors.append((x, y))
    for (x, y, dep, f) in tips:
        if inside(x, y, 1.1): anchors.append((x, y))
    # inner shadow mass first so the crown never shows holes, then outer lit clusters
    clusters = [(x + (r.random() - 0.5) * 30, y + (r.random() - 0.5) * 30, r.random() * 0.45) for (x, y) in anchors if inside(x, y, 0.55)]
    clusters += [(x + (r.random() - 0.5) * 40, y + (r.random() - 0.5) * 40, 0.3 + r.random() * 0.7) for (x, y) in anchors]
    # fill between the arms (only near real branch anchors) so the crown reads as one rounded, irregular mass
    if anchors:
        A = np.array(anchors)
        for _ in range(500):
            x = cx + (r.random() - 0.5) * 2 * S * env[0]; y = cy + (r.random() - 0.5) * 2 * S * env[1] * 0.52
            if not inside(x, y, 0.82): continue
            if np.min(np.hypot(A[:, 0] - x, A[:, 1] - y)) < 120: clusters.append((x, y, r.random() * 0.8))
    clusters.sort(key=lambda c: c[2])
    top = base_y - S * env[1]
    for (x, y, depth) in clusters:
        height = 1 - (y - top) / (S * env[1])
        edge = min(1.0, math.hypot((x - cx) / (S * env[0]), (y - cy) / (S * env[1] * 0.52)))
        light = max(0, min(1, -0.05 + 0.5 * height + 0.5 * depth + 0.2 * edge + (r.random() - 0.5) * 0.2))
        if light < 0.4: base = lerp(shades["deep"], shades["mid"], light / 0.4)
        elif light < 0.8: base = lerp(shades["mid"], shades["silver"], (light - 0.4) / 0.4)
        else: base = shades["silver"]
        tint = shades["warm"] if r.random() < 0.45 else shades["cool"]
        base = lerp(base, tint, 0.15 + r.random() * 0.15)
        n = int(clusterN * (0.6 + r.random() * 0.6))
        rad = 30 + r.random() * 34
        for _ in range(n):
            a = r.random() * math.pi * 2; q = math.sqrt(r.random()) * rad
            lx, ly = x + math.cos(a) * q, y + math.sin(a) * q * 0.75
            ang = (r.random() - 0.5) * 2.2 + (lx - x) / rad * 0.5
            col = jitter(lerp(base, shades["deep"], max(0, (ly - y) / rad) * 0.4), r, 0.8)
            L = leafL * (0.7 + r.random() * 0.6); W = leafW * (0.75 + r.random() * 0.5)
            if kind == "sage": lobed_leaf(d, r, lx, ly, ang, L, W, col, 3)
            elif r.random() < 0.6: oval_leaf(d, r, lx, ly, ang, L * 1.1, W * 0.9, col)
            else: lobed_leaf(d, r, lx, ly, ang, L * 0.8, W, col, 3)
    for (x0, y0, x1, y1, w, dep) in segs:
        if dep == 0 and kind != 'sage' and r.random() < 0.15 and inside(x1, y1, 1.15):
            d.line([(x0, y0), (x1, y1)], fill=jitter(bark, r) + (255,), width=max(2, int(w * 0.8)))
    return im

def fescue(seed):
    r = random.Random(seed)
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    base_y = S - 30; cx = S / 2
    # dark root crown
    crowns = [cx + (r.random() - 0.5) * S * 0.46 for _ in range(7)] + [cx]
    for k in range(140):
        x = r.choice(crowns) + (r.random() - 0.5) * 160; y = base_y - r.random() * 46
        d.ellipse([x - 22, y - 12, x + 22, y + 12], fill=jitter((48, 44, 28), r) + (255,))
    blades = []
    for k in range(700):
        side = (r.random() - 0.5) * 2
        x0 = r.choice(crowns) + side * 90 * r.random(); y0 = base_y - r.random() ** 2 * 240
        a0 = side * 0.3 + (r.random() - 0.5) * 0.3
        L = S * (0.3 + r.random() ** 0.8 * 0.55) * (1 - 0.25 * abs(side)) * (1 - 0.35 * abs(x0 - cx) / (S * 0.5))
        curl = (0.3 + r.random() * 1.1) * (1 if a0 >= 0 else -1)
        live = r.random() < 0.18
        blades.append((r.random(), x0, y0, a0, L, curl, live))
    blades.sort()
    for (depth, x0, y0, a0, L, curl, live) in blades:
        n = 28; x, y, a = x0, y0, a0
        root = (62, 66, 34) if not live else (58, 74, 36)
        mid = (176, 152, 92) if not live else (128, 136, 66)
        tip = (228, 204, 150) if not live else (196, 188, 112)
        shade = 0.72 + 0.28 * depth
        for i in range(n):
            t = i / n
            a += curl * 0.06 * t  # arching: droops more toward the tip
            nx, ny = x + math.sin(a) * L / n, y - math.cos(a) * L / n
            c = lerp(root, mid, min(1, t * 1.8)) if t < 0.55 else lerp(mid, tip, (t - 0.55) / 0.45)
            c = tuple(int(v * shade) for v in c)
            w = max(1, int(8 * (1 - t) ** 0.8 + 1))
            d.line([(x, y), (nx, ny)], fill=c + (255,), width=w)
            x, y = nx, ny
    # delicate seed stalks with spikelet heads above the crown
    for k in range(r.randint(34, 44)):
        x0 = r.choice(crowns) + (r.random() - 0.5) * 80; a = (r.random() - 0.5) * 0.5
        L = S * (0.6 + r.random() * 0.3) * (1 - 0.3 * abs(x0 - cx) / (S * 0.5)); n = 30; x, y = x0, base_y - 10
        for i in range(n):
            a += (r.random() - 0.5) * 0.04 + 0.004 * (1 if a > 0 else -1)
            nx, ny = x + math.sin(a) * L / n, y - math.cos(a) * L / n
            d.line([(x, y), (nx, ny)], fill=lerp((120, 104, 60), (200, 170, 124), i / n) + (255,), width=2)
            if i > n * 0.72 and i % 2 == 0:
                for s in (-1, 1):
                    sx, sy = nx + s * 12 * math.cos(a), ny + s * 4
                    oval_leaf(d, r, sx, sy, a + s * 0.45, 20, 7, jitter(r.choice([(206, 178, 132), (196, 156, 128), (214, 192, 140)]), r))
            x, y = nx, ny
    return im

def bleed(tile):
    a = np.asarray(tile).astype(np.float32)
    alpha = a[..., 3]
    solid = alpha > 8
    idx = ndimage.distance_transform_edt(~solid, return_distances=False, return_indices=True)
    rgb = a[..., :3][idx[0], idx[1]]
    out = np.dstack([rgb, alpha]).astype(np.uint8)
    return Image.fromarray(out, "RGBA")

def finish(im, ragged=False):
    im = im.resize((1024, 1024), Image.LANCZOS)
    rgb = im.convert("RGB").filter(ImageFilter.UnsharpMask(radius=2, percent=90, threshold=2)); rgb.putalpha(im.getchannel("A")); im = rgb
    a = np.asarray(im).astype(np.float32)
    # crisp cutout edges after the resample, keep soft 1-px antialiasing
    a[..., 3] = np.clip((a[..., 3] - 40) * 1.35, 0, 255)
    # soft fade at the tile sides / top so no blade is ever hard-cut and mips never bleed between tiles
    yy, xx = np.mgrid[0:1024, 0:1024]
    edge = np.minimum(np.minimum(xx, 1023 - xx), yy).astype(np.float32)
    a[..., 3] *= np.clip((edge - 6) / 40.0, 0, 1)
    if ragged:  # irregular ground line: the clump base fades out at varying heights so it melts into the turf
        rng = np.random.default_rng(3)
        prof = np.convolve(rng.random(1024 + 60), np.ones(60) / 60, "valid")[:1024]
        cut = 1023 - (20 + prof * 150)
        a[..., 3] *= np.clip((cut[None, :] - yy) / 22.0, 0, 1)
    return bleed(Image.fromarray(a.astype(np.uint8), "RGBA"))

tiles = [finish(shrub(11, "sage")), finish(shrub(23, "sage")), finish(shrub(37, "shrub")), finish(fescue(5), ragged=True)]
atlas = Image.new("RGBA", (2048, 2048))
for i, t in enumerate(tiles): atlas.paste(t, ((i % 2) * 1024, (i // 2) * 1024))
atlas.save("public/tex/veg-atlas.webp", quality=88, method=6)
prev = Image.new("RGB", (2048, 2048), (120, 150, 190)); prev.paste(atlas, (0, 0), atlas)
prev.resize((1024, 1024), Image.LANCZOS).save("tmp-verify/veg-atlas-preview.jpg", quality=88)
import os; print("veg-atlas.webp", os.path.getsize("public/tex/veg-atlas.webp") // 1024, "KB")
