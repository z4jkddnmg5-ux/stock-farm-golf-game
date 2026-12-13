# Cart path review view: python scripts/cart-path-view.py HOLE [M] [u0 u1 v0 v1] -> /tmp/pvHOLE.jpg (raw satellite | traced lines) + /tmp/pvHOLE.json for scripts/cart-path-edit.py
import sys, json, numpy as np, cv2
n = int(sys.argv[1]); M = float(sys.argv[2]) if len(sys.argv) > 2 else 0.5
D = json.load(open(f"public/holes/hole-{n}.json")); fr = D["frame"]; s = D["surface"]
T = np.array(fr["teeEN"]); f = np.array(fr["fwd"]); r = np.array([f[1], -f[0]])
u0, v0 = s["u0"] - 40, s["v0"] - 30; u1 = s["u0"] + s["nu"] + 40; v1 = s["v0"] + s["nv"] + 30
if len(sys.argv) > 6: u0, u1, v0, v1 = map(float, sys.argv[3:7])
else: M = max(M, (v1 - v0) / 1000.0, (u1 - u0) / 1000.0)
W = int((u1 - u0) / M); H = int((v1 - v0) / M)
U, V = np.meshgrid(u0 + (np.arange(W) + 0.5) * M, v1 - (np.arange(H) + 0.5) * M)
E = T[0] + U * r[0] + V * f[0]; N = T[1] + U * r[1] + V * f[1]
SM = json.load(open("/workspace/sf-sat/course-en-025.json")); sat = cv2.imread("/workspace/sf-sat/course-en-025.jpg")
img = cv2.remap(sat, ((E - SM["e0"]) / SM["mpp"] - 0.5).astype(np.float32), ((SM["n1"] - N) / SM["mpp"] - 0.5).astype(np.float32), cv2.INTER_LINEAR)
P = json.load(open("course-data/cart-paths.json"))["paths"]
raw = img.copy()
import os
if os.path.exists("/workspace/sf-sat/cart-debug.json"):
    for p, why in json.load(open("/workspace/sf-sat/cart-debug.json"))["rej"]:
        p = np.array(p); d = p - T; pts = np.c_[((d @ r) - u0) / M, (v1 - (d @ f)) / M]
        if why == "far": continue
        cv2.polylines(img, [np.round(pts * 4).astype(np.int32)], False, (255, 255, 0), 1, cv2.LINE_AA, shift=2)
        cv2.putText(img, why, tuple(np.round(pts[len(pts)//2]).astype(int)), cv2.FONT_HERSHEY_SIMPLEX, 0.3, (255, 255, 0), 1)
for k, p in enumerate(P):
    p = np.array(p); d = p - T; uu = d @ r; vv = d @ f
    pts = np.c_[(uu - u0) / M, (v1 - vv) / M]
    if ((pts[:, 0] > -20) & (pts[:, 0] < W + 20) & (pts[:, 1] > -20) & (pts[:, 1] < H + 20)).any():
        cv2.polylines(img, [np.round(pts * 4).astype(np.int32)], False, (255, 0, 255), 1, cv2.LINE_AA, shift=2)
# grid labels every 50 m in E/N? label in u,v
for gv in range(int(v0 // 50 * 50), int(v1), 50):
    y = int((v1 - gv) / M); cv2.line(img, (0, y), (12, y), (0, 255, 255), 1); cv2.putText(img, f"v{gv}", (14, y + 4), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (0, 255, 255), 1)
for gu in range(int(u0 // 50 * 50), int(u1), 50):
    x = int((gu - u0) / M); cv2.line(img, (x, 0), (x, 12), (0, 255, 255), 1); cv2.putText(img, f"u{gu}", (x + 2, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (0, 255, 255), 1)
cv2.imwrite(f"/tmp/pv{n}.jpg", np.hstack([raw, img]), [cv2.IMWRITE_JPEG_QUALITY, 88])
json.dump({"u0": u0, "v1": v1, "M": M}, open(f"/tmp/pv{n}.json", "w"))
