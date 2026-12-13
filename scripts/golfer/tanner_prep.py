"""Tanner-specific clean-up of the MPFB character before the shared animation/export pass.
blender -b /workspace/stockfarm-aaa-tanner/work/tanner_v2.blend --python scripts/golfer/tanner_prep.py -- <out.blend>
- no sunglasses (the reference video shows none)"""
import bpy, sys
out = sys.argv[sys.argv.index("--") + 1]
for o in list(bpy.data.objects):
    if o.type == "MESH" and any(k in o.name for k in ("Bridge", "Hinge", "Lens", "Rim", "Temple")):
        bpy.data.objects.remove(o, do_unlink=True)
for m in list(bpy.data.materials):
    if m.users == 0: bpy.data.materials.remove(m)
bpy.ops.wm.save_as_mainfile(filepath=out)
print("PREP OK", out)
