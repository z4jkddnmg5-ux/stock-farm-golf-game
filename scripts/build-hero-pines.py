#!/usr/bin/env python3
"""Hero course assets as glTF 2.0 binaries (then Draco-compressed by scripts/build-hero-assets.sh).

Blender is not installed on this box, so the meshes are modelled procedurally here with the same construction a
Blender geometry-nodes setup would use (tapered trunk spline -> whorled branch splines -> needle-bough cards).
Geometry is unit-height (y up, base at 0) so each lidar tree instances it at its real canopy height.

  pine-a.glb  mature Montana ponderosa: tall clear bole, open flat-topped crown, upswept branch tips
  pine-b.glb  younger ponderosa: fuller conical crown starting lower
  pine-c.glb  old leaning-crown ponderosa: sparse lower whorls, heavy tufts toward the tips
  sagebrush.glb  Big Sagebrush (Artemisia tridentata): gnarled multi-stem woody base, dome of silver leaf sprays (LOD0 + LOD1)
  boulders.glb  3 weathered Bitterroot granite boulders (unit size, flattened bed)
  tee-marker.glb  Stock Farm rustic wooden A-frame tee marker, painted ridge cap + brass plate (0.32 m)
Materials are named (PineBark / PineNeedles / Granite / MarkerWood / MarkerPaint / MarkerBrass); the game binds its PBR texture
sets to them, so the .glb files stay geometry-only and tiny.
"""
import json, os, struct, math
import numpy as np

OUT = "public/models/foliage"
os.makedirs(OUT, exist_ok=True)


class Mesh:
    def __init__(self):
        self.p, self.n, self.uv, self.c, self.i = [], [], [], [], []

    def add(self, p, n, uv, c, idx):
        base = sum(len(x) for x in self.p)
        self.p.append(np.asarray(p, np.float32)); self.n.append(np.asarray(n, np.float32))
        self.uv.append(np.asarray(uv, np.float32)); self.c.append(np.asarray(c, np.float32))
        self.i.append(np.asarray(idx, np.uint32) + base)

    def arrays(self):
        P = np.concatenate(self.p); N = np.concatenate(self.n)
        N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-9
        return P, N, np.concatenate(self.uv), np.concatenate(self.c), np.concatenate(self.i)


def tube(mesh, pts, radii, seg, uv_rep=(1.0, 1.0), color=(1, 1, 1, 1), cap=False):
    pts = np.asarray(pts, float); m = len(pts)
    P, N, UV, idx = [], [], [], []
    run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    up = np.array([0, 0, 1.0])
    for k in range(m):
        t = pts[min(k + 1, m - 1)] - pts[max(k - 1, 0)]; t /= np.linalg.norm(t) + 1e-9
        a = np.cross(t, up)
        if np.linalg.norm(a) < 1e-4: a = np.cross(t, [1, 0, 0])
        a /= np.linalg.norm(a); b = np.cross(t, a)
        for s in range(seg + 1):
            th = 2 * math.pi * s / seg
            d = a * math.cos(th) + b * math.sin(th)
            P.append(pts[k] + d * radii[k]); N.append(d)
            UV.append([s / seg * uv_rep[0], run[k] * uv_rep[1]])
    for k in range(m - 1):
        for s in range(seg):
            a0 = k * (seg + 1) + s; a1 = a0 + 1; b0 = a0 + seg + 1; b1 = b0 + 1
            idx += [a0, b0, a1, a1, b0, b1]
    mesh.add(P, N, UV, [color] * len(P), idx)


def card(mesh, center, out_dir, up_dir, w, h, color_in, color_out, rng):
    """one needle-bough quad; normals bowed outward from the crown axis so the crown shades like a volume"""
    o = np.asarray(out_dir, float); o /= np.linalg.norm(o) + 1e-9
    u = np.asarray(up_dir, float); u /= np.linalg.norm(u) + 1e-9
    side = np.cross(u, o); side /= np.linalg.norm(side) + 1e-9
    c = np.asarray(center, float)
    corners = [c - side * w / 2 - u * h * 0.1, c + side * w / 2 - u * h * 0.1, c + side * w / 2 + u * h * 0.9, c - side * w / 2 + u * h * 0.9]
    radial = np.array([c[0], 0, c[2]]); radial = radial / (np.linalg.norm(radial) + 1e-9)
    nrm = radial * 0.75 + np.array([0, 0.55, 0])
    flip = rng.random() < 0.5
    uv = [[0, 0], [1, 0], [1, 1], [0, 1]] if not flip else [[1, 0], [0, 0], [0, 1], [1, 1]]
    cols = [color_in, color_in, color_out, color_out]
    mesh.add(corners, [nrm] * 4, uv, cols, [0, 1, 2, 0, 2, 3])


def pine(seed, crown_base, crown_shape, whorls, lean, tufts_per_branch, branches_per_whorl, lod=0):
    """lod 0: hero mesh; lod 1: same silhouette (same seed / branches) with ~40 % of the tufts as larger cards"""
    rng = np.random.default_rng(seed)
    bseg = 5 if lod == 0 else 3
    tseg = 12 if lod == 0 else 7
    bark, needles = Mesh(), Mesh()
    # trunk: gentle sweep, strong taper, root flare
    ys = np.linspace(0, 1.0, 18)
    lean_x = lean * ys ** 2
    sway = 0.006 * np.sin(ys * 7 + seed)
    trunk = np.stack([lean_x + sway, ys, sway * 0.6], 1)
    r = 0.021 * (1 - ys * 0.86) + 0.012 * np.exp(-ys * 40)  # root flare
    tube(bark, trunk, r, tseg, uv_rep=(1.0, 3.5))
    for wi in range(whorls):
        t = crown_base + (0.985 - crown_base) * (wi / (whorls - 1)) ** 0.85
        rel = (t - crown_base) / (1 - crown_base)
        reach = crown_shape(rel) * (0.85 + rng.random() * 0.3)
        nb = branches_per_whorl + int(rng.integers(-1, 2))
        phase = rng.random() * 2 * math.pi
        for bi in range(nb):
            az = phase + 2 * math.pi * bi / nb + rng.normal(0, 0.25)
            d = np.array([math.cos(az), 0, math.sin(az)])
            root = np.array([lean * t * t, t, 0.0])
            droop = -0.08 * (1 - rel) * reach
            upsweep = 0.16 * reach
            pts = [root + d * reach * s + np.array([0, droop * math.sin(s * math.pi) + upsweep * s ** 2.4, 0]) for s in np.linspace(0, 1, 6)]
            rad = np.linspace(0.0055 * (0.5 + reach * 2.2), 0.0012, 6)
            tube(bark, pts, rad, bseg, uv_rep=(0.5, 3.5), color=(0.36, 0.32, 0.3, 1))  # shaded grey-brown limbs
            # needle tufts: dense at the outer half of each branch, the ponderosa "bottle-brush" ends
            nt = tufts_per_branch if lod == 0 else max(3, int(round(tufts_per_branch * 0.4)))
            grow = 1.0 if lod == 0 else 1.5
            for k in range(nt):
                s = 0.3 + 0.7 * (k / max(1, nt - 1)) ** 0.7
                idx = s * 5; i0 = int(min(4, idx)); f = idx - i0
                c = pts[i0] * (1 - f) + pts[i0 + 1] * f
                c = c + rng.normal(0, 0.012, 3)
                size = (0.075 + 0.065 * reach) * (0.75 + rng.random() * 0.5) * grow
                depth = 0.35 + 0.65 * s
                top = 0.75 + 0.25 * rel
                cin = (0.42 * depth, 0.46 * depth, 0.42 * depth, 1)
                cout = (min(1, 0.95 * top + 0.08), min(1, 1.0 * top), 0.9 * top, 1)
                for rot in (0.0, 1.9):  # two crossed cards per tuft
                    ca, sa = math.cos(rot + rng.normal(0, 0.3)), math.sin(rot + rng.normal(0, 0.3))
                    od = np.array([d[0] * ca - d[2] * sa, 0.0, d[0] * sa + d[2] * ca])
                    upd = d * 0.85 + np.array([0, 0.55 + rng.random() * 0.35, 0])
                    card(needles, c, od, upd, size, size * 1.15, cin, cout, rng)
    # terminal leader tuft
    for k in range(4):
        a = k * math.pi / 2
        card(needles, [lean, 0.975, 0], [math.cos(a), 0, math.sin(a)], [0, 1, 0], 0.075, 0.09, (0.5, 0.55, 0.5, 1), (1, 1, 0.92, 1), rng)
    return bark, needles


def sage(seed, lod=0):
    """unit-height (crown top = 1), unit-diameter Big Sagebrush"""
    rng = np.random.default_rng(seed)
    wood, leaves = Mesh(), Mesh()
    nst = 5 if lod == 0 else 3
    tips = []
    for k in range(nst):
        az = 2 * math.pi * k / nst + rng.normal(0, 0.3)
        d = np.array([math.cos(az), 0, math.sin(az)])
        pts = [np.array([0, 0, 0]) + d * 0.02, d * 0.1 + [0, 0.18, 0], d * (0.2 + rng.random() * 0.08) + [0, 0.36 + rng.random() * 0.08, 0]]  # stems stay inside the crown
        tube(wood, pts, [0.03, 0.02, 0.008], 4 if lod == 0 else 3, uv_rep=(1, 2), color=(0.55, 0.5, 0.44, 1))
        tips.append(pts[-1])
    n = 46 if lod == 0 else 18
    grow = 1.0 if lod == 0 else 1.55
    for k in range(n):
        # leaf sprays fill an irregular flattened dome (sagebrush crowns are wider than tall, lumpy on top)
        u, v = rng.random(), rng.random()
        th, r = 2 * math.pi * u, math.sqrt(v) * 0.5
        y = 0.35 + 0.6 * math.sqrt(max(0.0, 1 - (r / 0.52) ** 2)) * (0.75 + 0.25 * rng.random())
        c = np.array([math.cos(th) * r, y - 0.18, math.sin(th) * r])
        out = np.array([c[0], 0, c[2]]) + rng.normal(0, 0.1, 3) * [1, 0, 1]
        if np.linalg.norm(out) < 1e-3: out = np.array([1.0, 0, 0])
        up = np.array([0, 1, 0]) + out * 0.5
        size = (0.3 + 0.12 * rng.random()) * grow
        depth = 0.45 + 0.55 * (r / 0.5)
        card(leaves, c, out, up, size, size, (0.62 + 0.3 * depth, 0.64 + 0.3 * depth, 0.62 + 0.28 * depth, 1), (1.0, 1.0, 0.96, 1), rng)
    return wood, leaves


def rock(seed, flat):
    rng = np.random.default_rng(seed)
    # icosphere
    t = (1 + 5 ** 0.5) / 2
    V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]]
    F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]]
    V = [np.array(v, float) / np.linalg.norm(v) for v in V]
    for _ in range(3):
        cache, NF = {}, []
        def mid(a, b):
            k = (min(a, b), max(a, b))
            if k not in cache:
                m = (V[a] + V[b]); V.append(m / np.linalg.norm(m)); cache[k] = len(V) - 1
            return cache[k]
        for a, b, c in F:
            ab, bc, ca = mid(a, b), mid(b, c), mid(c, a)
            NF += [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]
        F = NF
    P = np.array(V)
    # weathered granite: a few big planar facets + rounded corners + low-frequency lumps
    for _ in range(7):
        nrm = rng.normal(size=3); nrm /= np.linalg.norm(nrm); off = 0.62 + rng.random() * 0.25
        d = P @ nrm
        P -= np.outer(np.clip(d - off, 0, None), nrm) * 0.9
    lump = np.zeros(len(P))
    for _ in range(5):
        k = rng.normal(size=3) * 2.5; lump += np.sin(P @ k + rng.random() * 6) * 0.03
    P *= (1 + lump)[:, None]
    P *= np.array([1.0 + rng.random() * 0.4, flat, 0.8 + rng.random() * 0.3])
    P[:, 1] = np.maximum(P[:, 1], -0.15 * flat)  # bedded into the soil
    P[:, 1] += 0.15 * flat
    Fa = np.array(F)
    N = np.zeros_like(P)
    fn = np.cross(P[Fa[:, 1]] - P[Fa[:, 0]], P[Fa[:, 2]] - P[Fa[:, 0]])
    for j in range(3): np.add.at(N, Fa[:, j], fn)
    UV = np.stack([P[:, 0] + P[:, 2] * 0.5, P[:, 1] + P[:, 2] * 0.3], 1) * 0.8
    yb = (P[:, 1] - P[:, 1].min()) / (np.ptp(P[:, 1]) + 1e-9)
    C = np.stack([0.55 + 0.45 * yb] * 3 + [np.ones(len(P))], 1)  # baked ground-contact occlusion
    m = Mesh(); m.add(P, N, UV, C, Fa.ravel()); return m


def box(mesh, c, size, rot_z=0.0):
    """axis box (per-face normals) rotated about z; uv in metres x 4"""
    cx, cy, cz = c; sx, sy, sz = size
    ca, sa = math.cos(rot_z), math.sin(rot_z)
    R = lambda v: [v[0] * ca - v[1] * sa + cx, v[0] * sa + v[1] * ca + cy, v[2] + cz]
    Rn = lambda v: [v[0] * ca - v[1] * sa, v[0] * sa + v[1] * ca, v[2]]
    P, N, UV, I = [], [], [], []
    faces = [((1, 0, 0), (0, 1, 0), (0, 0, 1)), ((-1, 0, 0), (0, 0, 1), (0, 1, 0)), ((0, 1, 0), (0, 0, 1), (1, 0, 0)),
             ((0, -1, 0), (1, 0, 0), (0, 0, 1)), ((0, 0, 1), (1, 0, 0), (0, 1, 0)), ((0, 0, -1), (0, 1, 0), (1, 0, 0))]
    h = np.array([sx, sy, sz]) / 2
    for n, u, v in faces:
        n, u, v = np.array(n, float), np.array(u, float), np.array(v, float)
        base = len(P)
        for du, dv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            q = (n + u * du + v * dv) * h
            P.append(R(q)); N.append(Rn(n)); UV.append([float(np.dot(q, u)) * 4 + 0.5, float(np.dot(q, v)) * 4 + 0.5])
        I += [base, base + 1, base + 2, base, base + 2, base + 3]
    mesh.add(P, N, UV, [(1, 1, 1, 1)] * len(P), I)


def marker():
    """Stock Farm rustic wooden A-frame (inverted-V) tee marker: two weathered boards leaning into a ridge, a painted
    ridge cap in the tee colour and a small brass yardage plate on the face (x = along the ridge, 0.32 m long)."""
    wood, paint, brass = Mesh(), Mesh(), Mesh()
    ang = math.radians(32)  # board tilt from vertical
    L, Hb, T = 0.32, 0.22, 0.022
    for side in (-1, 1):
        # board centre: leaning in toward the ridge at y ~ 0.19
        cz = side * math.sin(ang) * Hb / 2
        cy = math.cos(ang) * Hb / 2
        # build in (z, y) plane rotated about x: reuse box() by swapping axes afterwards
        m = Mesh(); box(m, (0, 0, 0), (T, Hb, L), rot_z=0)
        Pm, Nm, UVm, Cm, Im = m.arrays()
        ca, sa = math.cos(-side * ang), math.sin(-side * ang)
        # rotate about the ridge axis (world x): local (x=thickness -> z, y up, z=length -> x)
        P2 = np.stack([Pm[:, 2], Pm[:, 1] * ca - Pm[:, 0] * sa + cy, Pm[:, 1] * sa + Pm[:, 0] * ca + cz], 1)
        N2 = np.stack([Nm[:, 2], Nm[:, 1] * ca - Nm[:, 0] * sa, Nm[:, 1] * sa + Nm[:, 0] * ca], 1)
        wood.add(P2, N2, UVm, Cm, Im - 0)
    ridge = Mesh(); box(ridge, (0, 0, 0), (0.03, 0.03, L + 0.01))
    Pm, Nm, UVm, Cm, Im = ridge.arrays()
    paint.add(np.stack([Pm[:, 2], Pm[:, 1] + math.cos(ang) * Hb + 0.004, Pm[:, 0]], 1), np.stack([Nm[:, 2], Nm[:, 1], Nm[:, 0]], 1), UVm, Cm, Im)
    plate = Mesh(); box(plate, (0, 0, 0), (0.004, 0.05, 0.09))
    Pm, Nm, UVm, Cm, Im = plate.arrays()
    ca, sa = math.cos(-ang), math.sin(-ang)
    cz, cy = math.sin(ang) * Hb * 0.55 + T * 0.6, math.cos(ang) * Hb * 0.45
    brass.add(np.stack([Pm[:, 2], Pm[:, 1] * ca - Pm[:, 0] * sa + cy, Pm[:, 1] * sa + Pm[:, 0] * ca + cz], 1),
              np.stack([Nm[:, 2], Nm[:, 1] * ca - Nm[:, 0] * sa, Nm[:, 1] * sa + Nm[:, 0] * ca], 1), UVm, Cm, Im)
    return wood, paint, brass


# ------------------------------------------------------------------ minimal glTF writer
def write_glb(path, prims_by_mesh):
    """prims_by_mesh: list of (mesh_name, [(Mesh, material_name)])"""
    buf = bytearray(); views, accs, mats, meshes, nodes = [], [], [], [], []
    mat_ix = {}

    def view(data, target):
        nonlocal buf
        while len(buf) % 4: buf += b"\0"
        views.append({"buffer": 0, "byteOffset": len(buf), "byteLength": len(data), "target": target}); buf += data
        return len(views) - 1

    def acc(arr, typ, comp, target, minmax=False):
        v = view(arr.tobytes(), target)
        a = {"bufferView": v, "componentType": comp, "count": int(arr.shape[0]), "type": typ}
        if minmax: a["min"] = arr.min(0).tolist(); a["max"] = arr.max(0).tolist()
        accs.append(a); return len(accs) - 1

    for mname, prims in prims_by_mesh:
        gp = []
        for mesh, matname in prims:
            P, N, UV, C, I = mesh.arrays()
            if matname not in mat_ix:
                m = {"name": matname, "pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1], "metallicFactor": 0, "roughnessFactor": 0.9}}
                if matname in ("PineNeedles", "SageLeaves"): m.update({"alphaMode": "MASK", "alphaCutoff": 0.45, "doubleSided": True})
                if matname == "MarkerBrass": m["pbrMetallicRoughness"].update({"metallicFactor": 1, "roughnessFactor": 0.32, "baseColorFactor": [0.86, 0.66, 0.32, 1]})
                mats.append(m); mat_ix[matname] = len(mats) - 1
            attrs = {"POSITION": acc(P, "VEC3", 5126, 34962, True), "NORMAL": acc(N, "VEC3", 5126, 34962), "TEXCOORD_0": acc(UV, "VEC2", 5126, 34962), "COLOR_0": acc(C, "VEC4", 5126, 34962)}
            ind = acc(I.astype(np.uint32), "SCALAR", 5125, 34963)
            gp.append({"attributes": attrs, "indices": ind, "material": mat_ix[matname]})
        meshes.append({"name": mname, "primitives": gp}); nodes.append({"name": mname, "mesh": len(meshes) - 1})
    while len(buf) % 4: buf += b"\0"
    gl = {"asset": {"version": "2.0", "generator": "stock-farm build-hero-pines.py"}, "scene": 0, "scenes": [{"nodes": list(range(len(nodes)))}],
          "nodes": nodes, "meshes": meshes, "materials": mats, "accessors": accs, "bufferViews": views, "buffers": [{"byteLength": len(buf)}]}
    js = json.dumps(gl, separators=(",", ":")).encode()
    while len(js) % 4: js += b" "
    out = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(buf)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(buf), 0x004E4942) + bytes(buf)
    open(path, "wb").write(out)
    tris = sum(len(m.arrays()[4]) // 3 for _, pr in prims_by_mesh for m, _ in pr)
    print(f"{path:40s} {len(out) / 1024:7.1f} KB raw  {tris} tris")


# Stock Farm stands read as dense, full, dark-green pyramidal crowns (owner's range / hole 4 / hole 6 photos)
mature = lambda r: 0.05 + 0.34 * (1 - r) ** 0.85 * (0.75 + 0.25 * math.sin(min(1, r * 1.4) * math.pi))
young = lambda r: 0.36 * (1 - r) ** 0.95 + 0.03
old = lambda r: 0.08 + 0.27 * math.sin(min(1, r * 0.95 + 0.12) * math.pi) ** 0.7
for name, args in [("pine-a", (11, 0.3, mature, 17, 0.012, 10, 6)), ("pine-b", (23, 0.16, young, 18, 0.0, 9, 6)), ("pine-c", (37, 0.42, old, 13, 0.035, 11, 5))]:
    bark, nd = pine(*args)
    bark1, nd1 = pine(*args, lod=1)
    write_glb(f"{OUT}/{name}.glb", [(name, [(bark, "PineBark"), (nd, "PineNeedles")]), (name + "-lod1", [(bark1, "PineBark"), (nd1, "PineNeedles")])])
sw, sl = sage(71); sw1, sl1 = sage(71, lod=1)
write_glb(f"{OUT}/sagebrush.glb", [("sagebrush", [(sw, "SageWood"), (sl, "SageLeaves")]), ("sagebrush-lod1", [(sw1, "SageWood"), (sl1, "SageLeaves")])])
write_glb(f"{OUT}/boulders.glb", [(f"boulder-{k}", [(rock(100 + k, [0.55, 0.75, 0.45][k]), "Granite")]) for k in range(3)])
w, pt, b = marker()
write_glb(f"{OUT}/tee-marker.glb", [("tee-marker", [(w, "MarkerWood"), (pt, "MarkerPaint"), (b, "MarkerBrass")])])
