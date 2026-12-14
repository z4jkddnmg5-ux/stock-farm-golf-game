#!/usr/bin/env python3
"""Trace every Stock Farm Club cart path as smooth vector centre lines from the z19 satellite mosaic.

1. oriented line filter (16 directions, 14 m long): a cart path is a ~2.4 m concrete ribbon brighter than the ground on BOTH sides
   (sides clipped at the native-ground brightness so dark pine crowns do not fake contrast); hysteresis 14 / 6
2. thin to a 1-px skeleton, build the graph, prune spurs < 8 m and fragments < 30 m
3. bridge gaps where a path runs under pine crowns / shadow: an open end joins the nearest path ahead of it (<= 28 m, <= 40 deg)
4. hand-traced corrections from the imagery + club drone tours: course-data/cart-path-edits.json
   {"add": [[[E,N],...], ...] (bridges, paths hidden under trees), "remove": [[[E,N],...polygon], ...] (driveways, false lines)}
5. Douglas-Peucker 0.35 m + Chaikin smoothing, resampled every 1 m
Output: course-data/cart-paths.json {"width": 2.4, "paths": [[[E, N], ...], ...]} in course aeqd metres.
Run: /workspace/golf-app-design/prerender/pyenv/bin/python scripts/trace-cartpaths.py
"""
import json, math, os, sys
import numpy as np, cv2
from scipy import ndimage
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
SM = json.load(open("/workspace/sf-sat/course-en-025.json"))
M = 0.5
E0, N1 = SM["e0"], SM["n1"]
sat = cv2.imread("/workspace/sf-sat/course-en-025.jpg")
img = cv2.resize(sat, None, fx=SM["mpp"] / M, fy=SM["mpp"] / M, interpolation=cv2.INTER_AREA); del sat
H, W = img.shape[:2]
lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.float32)
L = lab[..., 0] / 2.55; A = lab[..., 1] - 128; B = lab[..., 2] - 128; del lab
def en2px(e, n): return (np.asarray(e) - E0) / M - 0.5, (N1 - np.asarray(n)) / M - 0.5
def px2en(x, y): return E0 + (np.asarray(x) + 0.5) * M, N1 - (np.asarray(y) + 0.5) * M

# ---- 1. oriented line filter ----
Lc = np.minimum(L, 85).astype(np.float32); Ls = np.clip(L, 44, 85).astype(np.float32)
Ln, hw, off, sw = 14.0, 0.8, 3.2, 1.2
sz = int(Ln / M) + 9
resp = np.full(L.shape, -99, np.float32)
for k in range(16):
    th = math.pi * k / 16; d = (math.cos(th), math.sin(th)); nr = (-d[1], d[0])
    ys, xs = np.mgrid[-sz // 2:sz // 2 + 1, -sz // 2:sz // 2 + 1] * M
    al = xs * d[0] + ys * d[1]; ac = xs * nr[0] + ys * nr[1]; inl = np.abs(al) <= Ln / 2
    kc = (inl & (np.abs(ac) <= hw)).astype(np.float32); kc /= kc.sum()
    kl = (inl & (np.abs(ac - off) <= sw / 2)).astype(np.float32); kl /= kl.sum()
    kr = (inl & (np.abs(ac + off) <= sw / 2)).astype(np.float32); kr /= kr.sum()
    c = cv2.filter2D(Lc, -1, kc); r_ = np.minimum(c - cv2.filter2D(Ls, -1, kl), c - cv2.filter2D(Ls, -1, kr))
    resp = np.maximum(resp, r_)
S0 = np.asarray(Image.open("course-data/traced-surfaces.png"))
nopath = cv2.dilate(cv2.resize(np.isin(S0, [4, 6, 9]).astype(np.uint8), (W, H), interpolation=cv2.INTER_NEAREST), np.ones((5, 5), np.uint8)) > 0
green_ish = (-A > 12) | nopath  # turf, bunkers, greens, water are never path
strong = (resp > 14) & ~green_ish
weak = (resp > 6) & ~green_ish
lw, nw = ndimage.label(weak, structure=np.ones((3, 3)))
hit = np.zeros(nw + 1, bool); hit[np.unique(lw[strong])] = True; hit[0] = False
pm = hit[lw]
pm = cv2.morphologyEx(pm.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8)) > 0
EDITS = "course-data/cart-path-edits.json"
ED = json.load(open(EDITS)) if os.path.exists(EDITS) else {"add": [], "remove": []}
for poly in ED.get("remove", []):
    x, y = en2px([p[0] for p in poly], [p[1] for p in poly])
    m = np.zeros((H, W), np.uint8); cv2.fillPoly(m, [np.round(np.c_[x, y] * 8).astype(np.int32)], 1, shift=3); pm &= m == 0

# ---- 2. skeleton + graph ----
def thin(m):
    m = m.astype(np.uint8).copy()
    while True:
        changed = False
        for it in (0, 1):
            P = np.pad(m, 1)
            p2, p3, p4, p5 = P[:-2, 1:-1], P[:-2, 2:], P[1:-1, 2:], P[2:, 2:]
            p6, p7, p8, p9 = P[2:, 1:-1], P[2:, :-2], P[1:-1, :-2], P[:-2, :-2]
            nb = [p2, p3, p4, p5, p6, p7, p8, p9]
            Bn = sum(x.astype(np.int32) for x in nb)
            An = sum(((nb[i] == 0) & (nb[(i + 1) % 8] == 1)).astype(np.int32) for i in range(8))
            c = ((p2 * p4 * p6 == 0) & (p4 * p6 * p8 == 0)) if it == 0 else ((p2 * p4 * p8 == 0) & (p2 * p6 * p8 == 0))
            rm = (m == 1) & (Bn >= 2) & (Bn <= 6) & (An == 1) & c
            if rm.any(): m[rm] = 0; changed = True
        if not changed: return m.astype(bool)
sk = thin(pm)
NB = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]
def graph(sk):
    pts = set(map(tuple, np.argwhere(sk)))
    RING = [(-1, 0), (-1, 1), (0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1)]
    deg = {}
    for p in pts:
        ring = [(p[0] + a, p[1] + b) in pts for a, b in RING]
        cn = sum((not ring[i]) and ring[(i + 1) % 8] for i in range(8))
        n_ = sum(ring)
        deg[p] = 1 if n_ == 1 else (0 if n_ == 0 else (3 if cn >= 3 else 2))
    # a junction is one pixel per cluster: keep the first, demote touching junction pixels to chain pixels
    nodes = set()
    for p in sorted(p for p, d in deg.items() if d != 2):
        if deg[p] == 3 and any((p[0] + a, p[1] + b) in nodes and deg[(p[0] + a, p[1] + b)] == 3 for a, b in NB): deg[p] = 2; continue
        nodes.add(p)
    edges = []; seen = set()
    for s in nodes:
        for a, b in NB:
            q = (s[0] + a, s[1] + b)
            if q not in pts or (s, q) in seen: continue
            chain = [s, q]; seen.add((s, q)); prev, cur = s, q
            while cur not in nodes:
                nxt = [(cur[0] + a2, cur[1] + b2) for a2, b2 in NB if (cur[0] + a2, cur[1] + b2) in pts and (cur[0] + a2, cur[1] + b2) != prev and (cur[0] + a2, cur[1] + b2) not in chain[-3:]]
                if not nxt: break
                nxt.sort(key=lambda t: abs(t[0] - cur[0]) + abs(t[1] - cur[1]))
                prev, cur = cur, nxt[0]; chain.append(cur)
            seen.add((chain[-1], chain[-2]))
            edges.append(chain)
    # loops without nodes
    used = set(p for e in edges for p in e)
    for p in pts - used - nodes:
        if p in used: continue
        chain = [p]; used.add(p); cur = p
        while True:
            nxt = [(cur[0] + a, cur[1] + b) for a, b in NB if (cur[0] + a, cur[1] + b) in pts and (cur[0] + a, cur[1] + b) not in used]
            if not nxt: break
            cur = nxt[0]; chain.append(cur); used.add(cur)
        if len(chain) > 4: edges.append(chain + [chain[0]])
    return edges, deg
def elen(e): return sum(math.hypot(e[i + 1][0] - e[i][0], e[i + 1][1] - e[i][1]) for i in range(len(e) - 1)) * M
for _ in range(3):  # prune spurs
    edges, deg = graph(sk)
    for e in edges:
        a, b = e[0], e[-1]
        if (deg.get(a, 0) == 1) != (deg.get(b, 0) == 1) and elen(e) < 8.0:
            for p in e:
                if deg.get(p, 0) <= 2: sk[p] = False
lab_s, ns = ndimage.label(sk, structure=np.ones((3, 3)))
cnt = ndimage.sum(sk, lab_s, np.arange(1, ns + 1)) * M
sk = np.r_[False, cnt >= 12.0][lab_s]
edges, deg = graph(sk)
print("skeleton km", round(float(sk.sum()) * M / 1000, 2), "edges", len(edges))

# ---- 3. bridge gaps at open ends ----
skp = np.argwhere(sk)
from scipy.spatial import cKDTree
kd = cKDTree(skp)
labs2, _ = ndimage.label(sk, structure=np.ones((3, 3)))
links = []
for e in edges:
    for end, inner in ((e[0], e[min(len(e) - 1, 12)]), (e[-1], e[max(0, len(e) - 13)])):
        if deg.get(end, 0) != 1: continue
        t = np.array(end, float) - np.array(inner, float); nt = np.linalg.norm(t)
        if nt == 0: continue
        t /= nt
        best = None
        for j in kd.query_ball_point(end, 40.0 / M):
            q = skp[j]; dv = q - np.array(end); dist = np.linalg.norm(dv)
            if dist < 2.5 / M: continue
            if labs2[tuple(q)] == labs2[end] and dist < 20 / M: continue
            cosang = dv @ t / dist
            if cosang < math.cos(math.radians(38)) and dist > 8 / M: continue
            score = dist * (2 - cosang)
            if best is None or score < best[0]: best = (score, tuple(q))
        if best: links.append([end, best[1]])
print("gap links", len(links))

# ---- 4/5. vectorise + smooth ----
def dp(P, eps):
    if len(P) < 3: return P
    a, b = P[0], P[-1]; ab = b - a; L2 = ab @ ab
    if L2 == 0: d = np.linalg.norm(P - a, axis=1)
    else: d = np.abs(ab[0] * (P[:, 1] - a[1]) - ab[1] * (P[:, 0] - a[0])) / math.sqrt(L2)
    i = int(np.argmax(d))
    if d[i] <= eps: return np.array([a, b])
    return np.vstack([dp(P[:i + 1], eps)[:-1], dp(P[i:], eps)])
def chaikin(P, it=3):
    for _ in range(it):
        if len(P) < 3: return P
        Q = [P[0]]
        for i in range(len(P) - 1):
            Q += [0.75 * P[i] + 0.25 * P[i + 1], 0.25 * P[i] + 0.75 * P[i + 1]]
        Q.append(P[-1]); P = np.array(Q)
    return P
def resample(P, step=1.0):
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    if d[-1] < step: return P
    s = np.linspace(0, d[-1], max(2, int(round(d[-1] / step)) + 1))
    return np.c_[np.interp(s, d, P[:, 0]), np.interp(s, d, P[:, 1])]
# keep only course cart paths: near the golf turf, and bright concrete along their length (dirt tracks / fences / ditches fail)
S_ = np.asarray(Image.open("course-data/traced-surfaces.png"))
turf_ = cv2.resize(np.isin(S_, [2, 3, 4, 5, 6]).astype(np.uint8), (W, H), interpolation=cv2.INTER_NEAREST) > 0
dturf = ndimage.distance_transform_edt(~turf_) * M
def along(e, a):
    yx = np.array(e); return a[yx[:, 0], yx[:, 1]]
# satellite path evidence for the per-hole coverage check: strong concrete-ribbon skeleton near the golf holes
ev = sk & (resp > 14) & (dturf <= 70) & (L > 56)
np.save("course-data/cart-evidence.npy", np.packbits(ev)); json.dump({"shape": list(ev.shape), "e0": E0, "n1": N1, "m": M}, open("course-data/cart-evidence.json", "w"))
KEEP = [np.array(poly, np.float32).reshape(-1, 1, 2) for poly in ED.get("keep", [])]
def inkeep(e):
    if not KEEP: return False
    yx = np.array(e, float); en_ = np.c_[px2en(yx[:, 1], yx[:, 0])]
    return any(np.mean([cv2.pointPolygonTest(cp, (float(a), float(b)), False) >= 0 for a, b in en_[::3]]) > 0.5 for cp in KEEP)
kept = []; rej = []
for e in edges:
    why = ""
    if (along(e, dturf) <= 70).mean() < 0.8 and not inkeep(e): why = "far"
    elif np.median(along(e, resp)) < 9: why = "resp%.1f" % np.median(along(e, resp))
    elif np.median(along(e, L)) < 56: why = "L%.0f" % np.median(along(e, L))
    if why: rej.append((e, why)); continue
    kept.append(e)
def toen(e):
    yx = np.array(e, float); return np.c_[px2en(yx[:, 1], yx[:, 0])].round(1).tolist()
json.dump({"rej": [[toen(e), w] for e, w in rej]}, open("/workspace/sf-sat/cart-debug.json", "w"))
keptpts = cKDTree(np.array([p for e in kept for p in e])) if kept else None
def onturf(l):
    a, b = np.array(l[0], float), np.array(l[1], float); n_ = int(np.linalg.norm(b - a)) + 2
    yy = np.linspace(a[0], b[0], n_).round().astype(int); xx = np.linspace(a[1], b[1], n_).round().astype(int)
    return (turf_[yy, xx] | nopath[yy, xx]).mean()
links = [l for l in links if keptpts is not None and keptpts.query(l[0])[0] < 2 and keptpts.query(l[1])[0] < 2 and onturf(l) < 0.15]
print("kept edges", len(kept), "of", len(edges), "links", len(links))
edges = kept
paths = []
for e in edges + links:
    yx = np.array(e, float); en = np.c_[px2en(yx[:, 1], yx[:, 0])]
    if len(en) >= 2 and np.linalg.norm(en[-1] - en[0]) + 0 >= 0:
        P = resample(chaikin(dp(en, 0.35)), 1.0)
        if len(P) >= 2: paths.append(P)
for poly in ED.get("remove", []):  # hand removals also drop any traced / linked line lying in them
    cp = np.array(poly, np.float32).reshape(-1, 1, 2)
    paths = [P for P in paths if np.mean([cv2.pointPolygonTest(cp, (float(x), float(y)), False) >= 0 for x, y in P]) < 0.4]
NOSNAP = os.environ.get("NOSNAP") == "1"
def snap(P):
    """pull a hand-traced line onto the bright ribbon it follows (perpendicular search +-4 m, only where the imagery shows a path)"""
    Q = P.copy()
    for k in range(len(P)):
        a, b = P[max(k - 2, 0)], P[min(k + 2, len(P) - 1)]; t = b - a; t /= (np.linalg.norm(t) or 1); nr = np.array([-t[1], t[0]])
        offs = np.arange(-4.0, 4.01, 0.5); cand = P[k] + offs[:, None] * nr
        x, y = en2px(cand[:, 0], cand[:, 1]); xi = np.clip(np.round(x).astype(int), 0, W - 1); yi = np.clip(np.round(y).astype(int), 0, H - 1)
        rv = resp[yi, xi] - 0.6 * np.abs(offs)
        j = int(np.argmax(rv))
        if resp[yi[j], xi[j]] > 9: Q[k] = cand[j]
    sm = Q.copy()  # light smoothing of the snapped offsets
    for _ in range(3): sm[1:-1] = 0.25 * sm[:-2] + 0.5 * sm[1:-1] + 0.25 * sm[2:]
    return sm
for poly in ED.get("add", []):
    P = resample(chaikin(np.array(poly, float), 4), 1.0); paths.append(resample(chaikin(P, 2), 1.0)) if NOSNAP else paths.append(resample(chaikin(snap(P), 2), 1.0))
paths = [P for P in paths if np.linalg.norm(np.diff(P, axis=0), axis=1).sum() >= 1.5]
# de-duplicate: a line lying mostly on top of a longer one (auto trace + hand trace / two links) is dropped
paths.sort(key=lambda P: -np.linalg.norm(np.diff(P, axis=0), axis=1).sum())
acc = []
for P in paths:
    if acc:
        kd_ = cKDTree(np.vstack(acc)); dd_ = kd_.query(P)[0]
        if (dd_ < 2.0).mean() > 0.6: continue
    acc.append(P)
paths = acc
# ---- 6. satellite path evidence still uncovered (short connectors the graph pruned or the link pass missed): add it if it joins the network
band = np.zeros((H, W), np.uint8)
for P in paths:
    x, y = en2px(P[:, 0], P[:, 1]); cv2.polylines(band, [np.round(np.c_[x, y] * 4).astype(np.int32)], False, 255, max(1, int(round(2.4 / M))), cv2.LINE_8, shift=2)
far_ = cv2.distanceTransform((band == 0).astype(np.uint8), cv2.DIST_L2, 5) * M > 2.0
for poly in ED.get("remove", []):
    x, y = en2px([p[0] for p in poly], [p[1] for p in poly]); mm = np.zeros((H, W), np.uint8)
    cv2.fillPoly(mm, [np.round(np.c_[x, y] * 8).astype(np.int32)], 1, shift=3); far_ &= mm == 0
miss = ev & far_
lm, nm = ndimage.label(miss, structure=np.ones((3, 3)))
allP = cKDTree(np.vstack(paths)); added = 0
for e in graph(miss)[0]:
    yx = np.array(e, float); en = np.c_[px2en(yx[:, 1], yx[:, 0])]
    if len(en) < 2 or np.linalg.norm(np.diff(en, axis=0), axis=1).sum() < 6: continue
    d0, i0 = allP.query(en[0]); d1, i1 = allP.query(en[-1])
    if min(d0, d1) > 6: continue
    pts = ([allP.data[i0]] if d0 <= 6 else []) + list(en) + ([allP.data[i1]] if d1 <= 6 else [])
    P = resample(chaikin(dp(np.array(pts), 0.35)), 1.0); paths.append(P); added += 1
print("evidence connectors added", added)
json.dump({"width": 2.4, "note": "cart path centre lines, course aeqd metres (E, N); traced from z19 satellite imagery + hand corrections",
           "paths": [[[round(float(x), 2), round(float(y), 2)] for x, y in P] for P in paths]}, open("course-data/cart-paths.json", "w"), separators=(",", ":"))
print("paths", len(paths), "km", round(sum(np.linalg.norm(np.diff(P, axis=0), axis=1).sum() for P in paths) / 1000, 2))
# preview
ov = img.copy()
for P in paths:
    x, y = en2px(P[:, 0], P[:, 1]); cv2.polylines(ov, [np.round(np.c_[x, y] * 4).astype(np.int32)], False, (255, 0, 255), 2, cv2.LINE_AA, shift=2)
cv2.imwrite("/workspace/sf-sat/cart-vectors.jpg", ov, [cv2.IMWRITE_JPEG_QUALITY, 85])
