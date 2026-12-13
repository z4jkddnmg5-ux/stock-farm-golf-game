"""render the baked clips with a stand-in club: blender -b x.blend --python render_check.py -- <Clip> <f1,f2,..> <outdir> [WORKBENCH|CYCLES] [views]"""
import bpy, sys, math, os, json
from mathutils import Vector, Euler, Matrix, Quaternion
argv = sys.argv[sys.argv.index("--") + 1:]
act_name, frames, outdir = argv[0], [int(x) for x in argv[1].split(",")], argv[2]
engine = argv[3] if len(argv) > 3 else "WORKBENCH"
vsel = argv[4].split(",") if len(argv) > 4 else ["face", "dtl"]
os.makedirs(outdir, exist_ok=True)
sc = bpy.context.scene
arm = [o for o in bpy.data.objects if o.type == "ARMATURE"][0]
for tr in arm.animation_data.nla_tracks: tr.mute = True
arm.animation_data.action = bpy.data.actions[act_name]
meta = json.loads(arm["golfer"])
cat = meta["clips"][act_name]["club"]
cm = meta["clubs"][cat]
meshes = [o for o in bpy.data.objects if o.type == "MESH" and o.find_armature() == arm]
GROUND = min((o.matrix_world @ v.co).z for o in meshes for v in o.data.vertices)
CB = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))
gp = cm["gripPos"]; gq = cm["gripQuat"]
G = Vector((gp[0], -gp[2], gp[1] + GROUND))
R = CB.inverted() @ Quaternion((gq[3], gq[0], gq[1], gq[2])).to_matrix()
CW = R.to_4x4(); CW.translation = G
t = cm["gripToHead"]
sc.frame_set(1)
HL = arm.matrix_world @ arm.pose.bones["hand_l"].matrix
K = HL.inverted() @ CW
bpy.ops.mesh.primitive_cylinder_add(radius=0.008, depth=t + 0.075, location=(0, 0, 0))
shaft = bpy.context.object
for v in shaft.data.vertices: v.co = Vector((v.co.x, v.co.z - (t - 0.075) / 2, v.co.y))
bpy.ops.mesh.primitive_cube_add(size=1)
head = bpy.context.object
head.scale = (0.1 if cat in ("driver", "wood") else 0.075, 0.03, 0.05 if cat in ("driver", "wood") else 0.025)
head.location = (0.02, -t + 0.015, 0)
bpy.ops.object.transform_apply(location=True, scale=True)
for o in (shaft, head):
    o.parent = arm; o.parent_type = "BONE"; o.parent_bone = "hand_l"
    pbm = arm.matrix_world @ arm.pose.bones["hand_l"].matrix @ Matrix.Translation((0, arm.data.bones["hand_l"].length, 0))
    o.matrix_world = HL @ K
bpy.ops.mesh.primitive_uv_sphere_add(radius=0.02135, location=(0, 0, 0))
ball = bpy.context.object; bp = cm["ball"]; ball.location = (bp[0], -bp[2], bp[1] + GROUND)
sc.render.engine = "BLENDER_WORKBENCH" if engine == "WORKBENCH" else "CYCLES"
if engine != "WORKBENCH":
    sc.cycles.device = "CPU"; sc.cycles.samples = 24; sc.cycles.use_denoising = True
else:
    sc.display.shading.light = "STUDIO"; sc.display.shading.color_type = "MATERIAL"
sc.render.resolution_x, sc.render.resolution_y = (480, 480) if any(v.startswith("grip") or v.startswith("top") for v in vsel) else (420, 600)
w = bpy.data.worlds.get("W") or bpy.data.worlds.new("W"); sc.world = w; w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.65, 0.8, 1)
if "Sun" not in bpy.data.objects:
    sd = bpy.data.lights.new("Sun", "SUN"); sd.energy = 4.0
    so = bpy.data.objects.new("Sun", sd); sc.collection.objects.link(so); so.rotation_euler = Euler((math.radians(50), 0, math.radians(30)))
bpy.ops.mesh.primitive_plane_add(size=8, location=(0, 0, GROUND))
cd = bpy.data.cameras.new("ChkCam"); cam = bpy.data.objects.new("ChkCam", cd); sc.collection.objects.link(cam); cd.lens = 40; sc.camera = cam
views = {"face": (Vector((0, -3.5, 0.85)), Vector((0, -0.25, 0.75))), "dtl": (Vector((-3.5, -0.35, 0.95)), Vector((0, -0.3, 0.8))),
         "hands": (Vector((0.35, -1.2, 0.95)), Vector((0, -0.3, 0.72))), "close": (Vector((1.0, -2.2, 1.45)), Vector((0, -0.1, 1.15))),
         "gripf": (Vector((0.0, -0.95, 0.72)), Vector((-0.05, -0.27, 0.62))), "gript": (Vector((0.62, -0.42, 0.66)), Vector((-0.05, -0.27, 0.62))),
         "topf": (Vector((-0.2, -1.3, 1.45)), Vector((-0.2, 0.0, 1.38))), "topb": (Vector((-0.9, 0.9, 1.5)), Vector((-0.2, 0.05, 1.38)))}
for f in frames:
    sc.frame_set(f)
    for vn in vsel:
        p, c = views[vn]
        cam.location = p
        cam.rotation_euler = (c - p).to_track_quat("-Z", "Y").to_euler()
        sc.render.filepath = os.path.join(outdir, f"{act_name}_{f:03d}_{vn}.png")
        bpy.ops.render.render(write_still=True)
print("RENDERED")
