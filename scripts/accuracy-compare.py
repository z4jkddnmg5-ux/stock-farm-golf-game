#!/usr/bin/env python3
"""Course accuracy check: satellite crop vs our hole data, in the hole's own frame (Gold tee at the bottom, pin at the top).
Usage: python scripts/accuracy-compare.py N [--game shot.png] [--drone frame.jpg --gamecam cam.png] [--out path]
Without --game it draws a data map (surface classes + lidar trees) from public/holes/hole-N.json.
"""
import sys, json, base64, argparse
import numpy as np, cv2
ap = argparse.ArgumentParser(); ap.add_argument("n", type=int); ap.add_argument("--game"); ap.add_argument("--drone"); ap.add_argument("--gamecam"); ap.add_argument("--pathshot")
ap.add_argument("--out"); ap.add_argument("--mpp", type=float, default=0.5); ap.add_argument("--overlay", action="store_true")
a = ap.parse_args(); n = a.n
D = json.load(open(f"public/holes/hole-{n}.json")); fr = D["frame"]; s = D["surface"]
T = np.array(fr["teeEN"]); f = np.array(fr["fwd"]); r = np.array([f[1], -f[0]])
u0, v0 = s["u0"], s["v0"]; u1 = u0 + s["nu"] * s["step"]; v1 = v0 + s["nv"] * s["step"]
M = a.mpp; W = int((u1 - u0) / M); H = int((v1 - v0) / M)
U, V = np.meshgrid(u0 + (np.arange(W) + 0.5) * M, v1 - (np.arange(H) + 0.5) * M)
E = T[0] + U * r[0] + V * f[0]; N = T[1] + U * r[1] + V * f[1]
SM = json.load(open("/workspace/sf-sat/course-en-025.json")); sat = cv2.imread("/workspace/sf-sat/course-en-025.jpg")
left = cv2.remap(sat, ((E - SM["e0"]) / SM["mpp"] - 0.5).astype(np.float32), ((SM["n1"] - N) / SM["mpp"] - 0.5).astype(np.float32), cv2.INTER_AREA if False else cv2.INTER_LINEAR)
del sat
raw = base64.b64decode(s["rle"]); vals = np.frombuffer(raw, np.uint8)
cls = np.repeat(vals[0::2], vals[1::2]).reshape(s["nv"], s["nu"])
ci = np.clip(((U - u0) / s["step"]).astype(int), 0, s["nu"] - 1); vi = np.clip(((V - v0) / s["step"]).astype(int), 0, s["nv"] - 1)
C = cls[vi, ci]
PAL = np.array([[92, 120, 150], [45, 110, 70], [60, 165, 95], [80, 190, 110], [100, 210, 120], [70, 180, 100], [190, 225, 238], [110, 160, 185], [205, 205, 205], [130, 85, 40]], np.uint8)  # BGR
def pt(u, v): return int((u - u0) / M), int((v1 - v) / M)
if a.game:
    mid = cv2.resize(cv2.imread(a.game), (W, H), interpolation=cv2.INTER_AREA)
else:
    mid = PAL[C].copy()
    t = np.array(D["trees"]["near"]).reshape(-1, 4)
    for tu, tv, th, _ in t:
        cv2.circle(mid, pt(tu / 10, tv / 10), max(2, int(th / 10 * 0.28 / M)), (30, 60, 30), -1, cv2.LINE_AA)
for img in (left, mid):
    for te in D["tees"]:
        cv2.circle(img, pt(te["u"], te["v"]), 7, (0, 0, 255), 2, cv2.LINE_AA)
    cv2.circle(img, pt(D["pin"]["u"], D["pin"]["v"]), 7, (255, 255, 255), 2, cv2.LINE_AA)
if a.overlay:
    for ids, col in (([2], (0, 255, 255)), ([4], (255, 0, 255)), ([6], (255, 255, 0)), ([3], (0, 0, 255))):
        ed = cv2.Canny(np.isin(C, ids).astype(np.uint8) * 255, 50, 150) > 0; left[cv2.dilate(ed.astype(np.uint8), np.ones((2, 2))) > 0] = col
# ---- cart path check: the game's traced path ribbons (2.4 m) over the satellite; satellite path evidence not covered = cyan ----
chk = left.copy(); cov_txt = ""
CPD = D.get("cartPaths")
if CPD:
    band = np.zeros((H, W), np.uint8)
    for ln in CPD["lines"]:
        P_ = np.array(ln); xy = np.c_[(P_[:, 0] - u0) / M, (v1 - P_[:, 1]) / M]
        cv2.polylines(band, [np.round(xy * 16).astype(np.int32)], False, 255, max(1, int(round(CPD["width"] / M))), cv2.LINE_AA, shift=4)
    edge = cv2.morphologyEx((band > 127).astype(np.uint8), cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8)) > 0
    chk[edge] = (255, 0, 255)
    try:
        EV = json.load(open("course-data/cart-evidence.json")); ev = np.unpackbits(np.load("course-data/cart-evidence.npy"))[:EV["shape"][0] * EV["shape"][1]].reshape(EV["shape"]).astype(bool)
        ec = np.clip(((E - EV["e0"]) / EV["m"]).astype(int), 0, ev.shape[1] - 1); er = np.clip(((EV["n1"] - N) / EV["m"]).astype(int), 0, ev.shape[0] - 1)
        evh = ev[er, ec] & (U > u0 + 3) & (U < u1 - 3) & (V > v0 + 3) & (V < v1 - 3)
        dist = cv2.distanceTransform((band < 128).astype(np.uint8), cv2.DIST_L2, 5) * M
        covd = evh & (dist <= 2.0); miss = evh & (dist > 2.0)
        cov = covd.sum() / max(evh.sum(), 1)
        chk[cv2.dilate(miss.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0] = (255, 255, 0)
        cov_txt = f" | coverage {cov * 100:.0f}%"
        json.dump({"hole": n, "coverage": round(float(cov), 3), "evidence_m": round(float(evh.sum() * M), 1), "missing_m": round(float(miss.sum() * M), 1),
                   "path_m": round(sum(float(np.linalg.norm(np.diff(np.array(l_), axis=0), axis=1).sum()) for l_ in CPD["lines"]), 1), "lines": len(CPD["lines"])},
                  open(f"tmp-verify/accuracy/hole-{n}-paths.json", "w"))
    except FileNotFoundError: pass
def label(img, txt):
    cv2.rectangle(img, (0, 0), (img.shape[1], 34), (0, 0, 0), -1); cv2.putText(img, txt, (8, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2, cv2.LINE_AA); return img
panels = [label(left, f"Hole {n}: satellite (z19), tee bottom"), label(chk, "Cart paths: game (magenta) vs satellite" + cov_txt), label(mid, "Game: " + ("top-down render" if a.game else "surface data + lidar trees"))]
if a.drone:
    dr = cv2.imread(a.drone); gc = cv2.imread(a.gamecam) if a.gamecam else None
    w3 = int(W * 1.1); h3 = H // (3 if a.pathshot else 2)
    def fit(im):
        if im is None: return np.zeros((h3, w3, 3), np.uint8)
        sc = min(w3 / im.shape[1], h3 / im.shape[0]); im2 = cv2.resize(im, (int(im.shape[1] * sc), int(im.shape[0] * sc)), interpolation=cv2.INTER_AREA)
        out = np.zeros((h3, w3, 3), np.uint8); y = (h3 - im2.shape[0]) // 2; x = (w3 - im2.shape[1]) // 2; out[y:y + im2.shape[0], x:x + im2.shape[1]] = im2; return out
    rows_ = [label(fit(dr), "Club drone tour"), label(fit(gc), "Game, approach camera")]
    if a.pathshot: rows_.append(label(fit(cv2.imread(a.pathshot)), "Game: cart path close-up"))
    right = np.vstack(rows_)
    right = cv2.resize(right, (w3, H)); panels.append(right)
out = np.hstack(panels)
mx = 3200
if out.shape[1] > mx: out = cv2.resize(out, (mx, int(out.shape[0] * mx / out.shape[1])), interpolation=cv2.INTER_AREA)
p = a.out or f"tmp-verify/accuracy/hole-{n}-data.jpg"
cv2.imwrite(p, out, [cv2.IMWRITE_JPEG_QUALITY, 86]); print(p, out.shape)
