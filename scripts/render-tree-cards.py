"""Render photoreal ponderosa impostor cards from the CC0 Poly Haven pine_tree_01 used by the VR renders.
Run: <blender> -b -P scripts/render-tree-cards.py -- out_dir
Outputs pine_<v>.png (RGBA, orthographic side view, trunk base at the bottom centre)."""
import bpy, bmesh, os, sys, math, mathutils
out = sys.argv[sys.argv.index("--") + 1]
os.makedirs(out, exist_ok=True)
blend = "/workspace/golf-app-design/prerender/tools/assets/pine_tree_01/pine_tree_01_1k.blend"
sc = bpy.context.scene
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
sc.render.engine = "CYCLES"; sc.cycles.samples = 48; sc.cycles.use_denoising = True
sc.render.film_transparent = True
sc.render.resolution_x = 512; sc.render.resolution_y = 1024
sc.render.image_settings.file_format = "PNG"; sc.render.image_settings.color_mode = "RGBA"
sc.view_settings.view_transform = "Standard"
w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.62, 0.7, 1); w.node_tree.nodes["Background"].inputs[1].default_value = 0.9
l = bpy.data.lights.new("sun", "SUN"); l.energy = 3.2; l.angle = 0.3
lo = bpy.data.objects.new("sun", l); lo.rotation_euler = (math.radians(50), 0, math.radians(-25)); sc.collection.objects.link(lo)
cam = bpy.data.cameras.new("c"); cam.type = "ORTHO"
co = bpy.data.objects.new("c", cam); sc.collection.objects.link(co); sc.camera = co
for v in "abc":
    name = f"pine_tree_01_{v}_LOD1"
    with bpy.data.libraries.load(blend, link=False) as (s, d): d.objects = [name]
    ob = d.objects[0]; sc.collection.objects.link(ob)
    for im in bpy.data.images:
        fp = im.filepath
        if im.source == "FILE" and fp and not os.path.isabs(fp):
            cand = os.path.join(os.path.dirname(blend), "textures", os.path.basename(fp))
            if os.path.exists(cand): im.filepath = cand; im.reload()
    me = ob.data
    dead = [i for i, sl in enumerate(ob.material_slots) if sl.material and "dead" in sl.material.name]
    if dead:
        bm = bmesh.new(); bm.from_mesh(me)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in dead], context="FACES")
        bm.to_mesh(me); bm.free()
    for slot in ob.material_slots:
        m = slot.material
        if not m or "twig" not in m.name or m.get("tuned"): continue
        m["tuned"] = 1; nt = m.node_tree
        pb = next(n for n in nt.nodes if n.bl_idname == "ShaderNodeBsdfPrincipled")
        if pb.inputs["Base Color"].links:
            lk = pb.inputs["Base Color"].links[0]; src = lk.from_socket; nt.links.remove(lk)
            mx = nt.nodes.new("ShaderNodeMix"); mx.data_type = "RGBA"; mx.blend_type = "MULTIPLY"; mx.inputs[0].default_value = 1.0
            mx.inputs[7].default_value = (0.6, 0.78, 0.42, 1); nt.links.new(src, mx.inputs[6]); nt.links.new(mx.outputs[2], pb.inputs["Base Color"])
    bpy.context.view_layer.update()
    zs = [ (ob.matrix_world @ vv.co).z for vv in me.vertices]; xs = [(ob.matrix_world @ vv.co).x for vv in me.vertices]; ys = [(ob.matrix_world @ vv.co).y for vv in me.vertices]
    z0, z1 = min(zs), max(zs); h = z1 - z0
    cx = (min(xs) + max(xs)) / 2; cy = (min(ys) + max(ys)) / 2
    ob.location = (ob.location.x - cx, ob.location.y - cy, ob.location.z - z0)
    bpy.context.view_layer.update()
    # frame: height h fills the 1024 px, width = h/2
    cam.ortho_scale = h * 1.0
    co.location = (0, -100, h / 2); co.rotation_euler = (math.radians(90), 0, 0)
    sc.render.filepath = os.path.join(out, f"pine_{v}.png")
    bpy.ops.render.render(write_still=True)
    print("CARD", v, "height", h, "width", max(xs) - min(xs), flush=True)
    bpy.data.objects.remove(ob)
