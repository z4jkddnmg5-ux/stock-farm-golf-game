#!/usr/bin/env python3
"""Hole 1 tee complex, matched to the NAIP ortho + the owner's satellite aerial of the real 1st hole.

OSM maps the back of Hole 1 as one big mown 'fairway' polygon wrapped around the tee pads. On the ground (and in the
aerial) the tee boxes are separate oval mown pads stepped in a line beside the cart path, separated by dry grey-tan
Montana native ground with sagebrush and bunchgrass; the real fairway only starts ~85 m out (v > 84).

This rewrites only the surface classes inside that tee complex: mown fairway / rough there becomes native, except a
tight ~1.6 m first-cut collar around each real tee pad. Tee pads, cart paths, trees, terrain and greens are untouched.
Idempotent: rerunning on already-fixed data is a no-op.  Usage: python3 scripts/hole1-tee-complex.py
"""
import base64, json
import numpy as np
from scipy import ndimage

P = "public/holes/hole-1.json"
NATIVE, ROUGH, FAIRWAY, TEE, CART = 0, 1, 2, 3, 8
d = json.load(open(P))
s = d["surface"]
raw = base64.b64decode(s["rle"])
vals = []
for i in range(0, len(raw) - 1, 2):
    vals += [raw[i]] * raw[i + 1]
cl = np.array(vals, dtype=np.uint8).reshape(s["nv"], s["nu"])
nu, nv, u0, v0, st = s["nu"], s["nv"], s["u0"], s["v0"], s["step"]
U, V = np.meshgrid(u0 + (np.arange(nu) + 0.5) * st, v0 + (np.arange(nv) + 0.5) * st)

# the tee complex: behind the start of the real fairway, between the left tree line and the right-hand cart path
zone = (V > -62) & (V < 84) & (U > -66) & (U < 56)
tee_lab, n = ndimage.label(cl == TEE)
hole_tees = np.zeros_like(cl, dtype=bool)
for k in range(1, n + 1):
    m = tee_lab == k
    if (zone & m).sum() == m.sum():
        hole_tees |= m
# the real fairway (the big mown component that runs to the green) keeps its rough border
fw_lab, _ = ndimage.label(cl == FAIRWAY)
fw_main = np.zeros_like(cl, dtype=bool)
for k in np.unique(fw_lab[(V > 120) & (V < 200) & (np.abs(U) < 20)]):
    if k: fw_main |= fw_lab == k
near_fw = ndimage.distance_transform_edt(~fw_main) * st < 4.0
dist_tee = ndimage.distance_transform_edt(~hole_tees) * st

change = zone & ~near_fw & ~fw_main & np.isin(cl, [FAIRWAY, ROUGH])
out = cl.copy()
out[change] = NATIVE
out[change & (dist_tee <= 1.6)] = ROUGH  # tight first-cut collar hugging each oval pad
print("tee pads in complex:", int(n and len([k for k in range(1, n + 1) if (hole_tees & (tee_lab == k)).any()])),
      "cells changed:", int((out != cl).sum()))

flat = out.ravel()
enc = bytearray()
i = 0
while i < len(flat):
    j = i
    while j < len(flat) and flat[j] == flat[i] and j - i < 255:
        j += 1
    enc += bytes([int(flat[i]), j - i])
    i = j
s["rle"] = base64.b64encode(bytes(enc)).decode()
note = "Hole 1 tee complex: separate oval tee pads + native sagebrush between them (NAIP ortho / owner aerial)"
if note not in d["sources"]:
    d["sources"].append(note)
json.dump(d, open(P, "w"), separators=(",", ":"))
