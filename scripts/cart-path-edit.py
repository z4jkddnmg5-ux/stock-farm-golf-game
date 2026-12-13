import sys, json, numpy as np, os
# usage: pathedit.py HOLE add "x,y x,y ..."  |  remove "x,y x,y ..." (polygon)   (pixels in the right panel of /tmp/pvHOLE.jpg)
n = int(sys.argv[1]); op = sys.argv[2]
V = json.load(open(f"/tmp/pv{n}.json")); D = json.load(open(f"public/holes/hole-{n}.json")); fr = D["frame"]
T = np.array(fr["teeEN"]); f = np.array(fr["fwd"]); r = np.array([f[1], -f[0]])
p = "course-data/cart-path-edits.json"
ED = json.load(open(p)) if os.path.exists(p) else {"add": [], "remove": []}
for arg in sys.argv[3:]:
    xy = np.array([[float(t) for t in q.split(",")] for q in arg.split()])
    u = V["u0"] + xy[:, 0] * V["M"]; v = V["v1"] - xy[:, 1] * V["M"]
    en = (T[None] + u[:, None] * r[None] + v[:, None] * f[None]).round(2).tolist()
    ED.setdefault(op, []).append(en)
    ED.setdefault("log", []).append({"hole": n, "op": op, "px": arg})
json.dump(ED, open(p, "w"), indent=0)
print(op, len(sys.argv) - 3)
