#!/usr/bin/env python3
"""Build public/openworld/* for the Explore Stock Farm open world from the Phase 1 dataset
(/workspace/stockfarm-openworld-data: OSM + NAIP + USGS 3DEP) and the game's own per-hole lidar tree lists.
Read-only on all inputs; everything written is derived, nothing invented."""
import json, os, shutil, struct, sys, math
SRC = sys.argv[1] if len(sys.argv) > 1 else "/workspace/stockfarm-openworld-data"
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "public", "openworld")
os.makedirs(OUT, exist_ok=True)
m = json.load(open(os.path.join(SRC, "property-master.json")))
R = lambda v, k=1: round(v, k)
def pts(a, k=1): return [[R(p[0], k), R(p[1], k)] for p in a]
def simplify(poly, tol=0.6):
    if len(poly) < 3: return poly
    def d(p, a, b):
        ax, ay = a; bx, by = b; px, py = p
        dx, dy = bx - ax, by - ay; L = dx * dx + dy * dy
        if L == 0: return math.hypot(px - ax, py - ay)
        t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L))
        return math.hypot(px - ax - t * dx, py - ay - t * dy)
    best, idx = 0, 0
    for i in range(1, len(poly) - 1):
        dd = d(poly[i], poly[0], poly[-1])
        if dd > best: best, idx = dd, i
    if best > tol: return simplify(poly[:idx + 1], tol)[:-1] + simplify(poly[idx:], tol)
    return [poly[0], poly[-1]]
def bld(b, role=""):
    return {"id": b.get("osmWayId"), "role": role, "poly": pts(b["polygonEN"]), "y": R(b["groundY"]["center"], 2), "h": R((b.get("lidarHeight") or {}).get("ridgeOrRoofTopM") or 6.0, 1), "c": pts([b["centerEN"]])[0]}
holes = []
for h in m["holes"]:
    w = h["worldFromGame"]
    tees = []
    for t in h["teePolygons"]:
        ct = [c["id"] for c in (t.get("cardTees") or [])]
        tees.append({"c": pts([t["centerEN"]])[0], "y": R(t["groundY"]["center"], 2), "poly": pts(t["polygonEN"]), "card": ct, "id": t.get("osmWayId")})
    g = h["green"]
    holes.append({"n": h["hole"], "par": h["par"], "yards": h["cardYards"], "teeEN": pts([w["teeEN"]], 2)[0], "fwd": w["fwd"], "right": w["right"], "zTee": w["zTee"], "heading": w["headingDegTrueFromNorth"],
                  "pinEN": pts([g["pinEN"]], 2)[0], "pinY": g["pinGroundY"], "green": pts(g["polygonEN"]), "greenY": g["groundY"]["center"], "tees": tees,
                  "bunkers": [{"poly": pts(b["polygonEN"]), "y": b["groundY"]["center"]} for b in h.get("bunkers", [])]})
am = m["amenities"]
dr = am["drivingRange"]
sfr = m["stockFarmRoad"]
cl = sfr["centerline"]
water = [{"poly": pts(simplify(w["polygonEN"], 0.4)), "y": (R(w["groundY"]["min"], 2) if w.get("groundY") else None), "id": w.get("osmId")} for w in m["water"] if w.get("polygonEN")]
cart = [{"pts": pts(simplify(c["polylineEN"], 0.5)), "paved": c.get("surface") not in ("unpaved", "gravel", "dirt")} for c in m["cartPaths"]["ways"]]
roads = [{"name": r.get("name"), "pts": pts(simplify(r["polylineEN"], 0.5)), "id": r["osmWayId"]} for r in m["roads"]]
clubIds = {b["osmWayId"] for b in am["clubhouse"]["buildings"]}
buildings = [bld(b, "clubhouse" if b["osmWayId"] in clubIds else "house") for b in m["buildings"] if b["osmWayId"] not in clubIds]
corridorBuildings = [{"id": b["osmWayId"], "poly": pts(b["polygonEN"]), "y": R(b["groundY"], 2), "h": 6.5, "c": pts([b["centerEN"]])[0], "role": "corridor"} for b in sfr["horseFarmLandmarks"]["buildingsNearCorridor"]]
pastures = [{"id": p["osmWayId"], "poly": pts(simplify(p["polygonEN"], 1.0)), "role": p["role"], "y": p.get("groundY")} for p in sfr["horseFarmLandmarks"]["pastures"]]
# lidar trees from every hole (game frame -> world E/N), deduped on a 2.5 m grid
trees, seen = [], set()
gd = os.path.join(ROOT, "public", "holes")
for h in m["holes"]:
    w = h["worldFromGame"]
    d = json.load(open(os.path.join(gd, "hole-%d.json" % h["hole"])))
    s = d["trees"]["scale"]
    for arr in (d["trees"]["near"], d["trees"]["far"]):
        for i in range(0, len(arr), 4):
            u, v, hh, kind = arr[i] / s, arr[i + 1] / s, arr[i + 2] / s, arr[i + 3]
            e = w["teeEN"][0] + u * w["right"][0] + v * w["fwd"][0]
            n = w["teeEN"][1] + u * w["right"][1] + v * w["fwd"][1]
            k = (round(e / 2.5), round(n / 2.5))
            if k in seen or hh < 2: continue
            seen.add(k); trees.append([R(e), R(n), R(hh), kind])
out = {
  "meta": {"source": "Phase 1 dataset (OSM API 0.6 + USDA NAIP + USGS 3DEP lidar) - scripts/build-openworld-data.py", "frame": m["frame"]["world"], "z0": 1200},
  "assets": {
    "propertyDem": {"file": "openworld/property-dem-2m.i16", "cols": m["assets"]["dem"]["cols"], "rows": m["assets"]["dem"]["rows"], "e0": m["assets"]["dem"]["e0CenterOfCol0"], "n0": m["assets"]["dem"]["nCenterOfRow0"], "step": 2.0},
    "propertyNaip": {"file": "openworld/property-naip-05m.jpg", "eMin": m["assets"]["naip"]["eMin"], "eMax": m["assets"]["naip"]["eMax"], "nMin": m["assets"]["naip"]["nMin"], "nMax": m["assets"]["naip"]["nMax"]},
    "corridorDem": {"file": "openworld/corridor-dem-4m.i16", "cols": 610, "rows": 420, "e0": -2558.0, "n0": 1338.0, "step": 4.0},
    "corridorNaip": {"file": "openworld/corridor-naip-1m.jpg", "eMin": -2560, "eMax": -120, "nMin": -340, "nMax": 1340},
  },
  "holes": holes, "water": water, "cartPaths": cart, "roads": roads, "buildings": buildings + corridorBuildings, "pastures": pastures, "trees": trees,
  "clubhouse": {"buildings": [bld(b, "clubhouse") for b in am["clubhouse"]["buildings"]], "door": pts([am["clubhouse"]["doorTriggerSuggested"]["EN"]])[0], "doorY": am["clubhouse"]["doorTriggerSuggested"]["groundY"], "poolDoor": pts([am["clubhouse"]["doorTriggerSuggested"]["poolSideDoorSuggestedEN"]])[0]},
  "pool": {"main": {"poly": pts(am["pool"][0]["polygonEN"]), "c": pts([am["pool"][0]["centerEN"]])[0], "y": 50.55}, "spa": {"poly": pts(am["pool"][1]["polygonEN"]), "c": pts([am["pool"][1]["centerEN"]])[0]}},
  "tennis": [{"poly": pts(t["polygonEN"]), "c": pts([t["centerEN"]])[0], "y": R(t["groundY"]["center"], 2), "angle": t["minRect"]["longAxisDegCCWFromEast"], "len": t["minRect"]["lengthM"], "wid": t["minRect"]["widthM"], "role": t["role"], "id": t["osmWayId"]} for t in am["tennis"]],
  "parking": {"poly": pts(am["parking"][0]["polygonEN"]), "c": pts([am["parking"][0]["centerEN"]])[0], "y": R(am["parking"][0]["groundY"]["center"], 2)},
  "range": {
    "north": {"strips": [{"poly": pts(s["polygonEN"]), "c": pts([s["centerEN"]])[0]} for s in dr["northTeeLine"]["strips"]], "c": pts([dr["northTeeLine"]["centerEN"]])[0], "y": dr["northTeeLine"]["groundY"], "bearing": dr["northTeeLine"]["shootingBearingDegTrueFromNorth"]},
    "south": {"poly": pts(dr["southTee"]["polygon"][0]["polygonEN"]) if isinstance(dr["southTee"]["polygon"][0], dict) else pts(dr["southTee"]["polygon"]), "c": pts([dr["southTee"]["centerEN"]])[0], "y": dr["southTee"]["groundY"], "bearing": dr["southTee"]["shootingBearingDegTrueFromNorth"]},
    "targetGreens": [{"poly": pts(g["polygonEN"]), "c": pts([g["centerEN"]])[0], "y": g["groundY"]["center"]} for g in dr["targetGreens"]],
    "targetBunkers": [{"poly": pts(b["polygonEN"]), "c": pts([b["centerEN"]])[0], "y": b["groundY"]["center"]} for b in dr["targetBunkers"]],
    "shed": bld(dr["shed"][0], "range shed"),
    "turf": pts(simplify(dr["turfExtentDerived"]["polygonEN"], 0.8)),
    "yardage": [{"yd": p["yd"], "EN": pts([p["EN"]])[0]} for p in dr["yardageMarkers"]["pointsEN"]],
  },
  "puttingGreen": {"poly": pts(am["practice"]["puttingGreen"][0]["polygonEN"]), "c": pts([am["practice"]["puttingGreen"][0]["centerEN"]])[0]},
  "road": {
    "centerline": pts(cl["polylineEN"]), "cum": [R(c) for c in cl["cumulativeM"]], "y": [R(y, 2) for y in cl["groundY"]], "lengthM": cl["lengthM"],
    "entrance": {"EN": pts([sfr["entrance"]["EN"]])[0], "y": sfr["entrance"]["groundY"], "heading": sfr["entrance"]["spawn"]["headingDegTrue"]},
    "junction": {"EN": pts([sfr["rightTurnJunction"]["EN"]])[0], "along": sfr["rightTurnJunction"]["routeDistanceFromEntranceM"]},
    "bridge": {"EN": pts([sfr["canalBridge"]["bridgeEN"]])[0], "along": sfr["canalBridge"]["routeDistanceM"]},
    "driveway": pts(sfr["parkingArrival"]["drivewayPolylineEN"]), "drivewayJunctionAlong": sfr["parkingArrival"]["routeDistanceFromEntranceM"],
    "arrival": pts([sfr["parkingArrival"]["arrivalPointEN"]])[0],
    "widths": sfr["width"]["recommendedDrivableWidthM"],
    "segments": [{"name": w["osmName"], "surface": w["surface"], "lengthM": w["lengthM"]} for w in sfr["osmWays"]],
  },
}
json.dump(out, open(os.path.join(OUT, "world.json"), "w"), separators=(",", ":"))
shutil.copyfile(os.path.join(SRC, "property-dem-2m.i16"), os.path.join(OUT, "property-dem-2m.i16"))
shutil.copyfile(os.path.join(SRC, "property-naip-05m.jpg"), os.path.join(OUT, "property-naip-05m.jpg"))
shutil.copyfile(os.path.join(SRC, "corridor-naip-1m.jpg"), os.path.join(OUT, "corridor-naip-1m.jpg"))
raw = open(os.path.join(SRC, "corridor-dem-2m.i16"), "rb").read()
cols, rows = 1220, 840
a = struct.unpack("<%dh" % (cols * rows), raw)
o = []
for r in range(0, rows, 2):
    for c in range(0, cols, 2):
        s = a[r * cols + c] + a[r * cols + c + 1] + a[(r + 1) * cols + c] + a[(r + 1) * cols + c + 1]
        o.append(int(round(s / 4)))
open(os.path.join(OUT, "corridor-dem-4m.i16"), "wb").write(struct.pack("<%dh" % len(o), *o))
print("trees", len(trees), "holes", len(holes), "buildings", len(out["buildings"]), "bytes", os.path.getsize(os.path.join(OUT, "world.json")))
