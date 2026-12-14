"""Golfer animation pipeline (Blender 4.2, headless). See /workspace/stockfarm-golfers/CONTRACT.md.

Retargets CMU motion-capture golf swings / putts (subject 64, http://mocap.cs.cmu.edu) onto an MPFB 'game_engine' rig,
plants a rigid club in the lead (left) hand, solves the trail arm onto the grip, curls the fingers round it, bakes one
swing clip per club family + a putt + an idle, and exports a Draco glTF with the club/ball calibration in the rig's extras.

  blender -b <character.blend> --python scripts/golfer/retarget.py -- --out public/models/tanner.glb
          [--id tanner] [--name "Tanner Marlatt"] [--swing 64_08] [--putt 64_13] [--mocap tmp-golfer/mocap]
          [--save-blend /tmp/x.blend] [--no-export]
"""
import bpy, sys, os, json, math, argparse
from mathutils import Vector, Matrix, Quaternion

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument("--out", default="")
ap.add_argument("--id", default="tanner"); ap.add_argument("--name", default="Tanner Marlatt")
ap.add_argument("--swing", default="64_08"); ap.add_argument("--putt", default="64_13")
ap.add_argument("--mocap", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "mocap"))
ap.add_argument("--fps", type=int, default=60)
ap.add_argument("--save-blend", default="")
ap.add_argument("--no-export", action="store_true")
A = ap.parse_args(argv)

SRC_FPS = 120
STEP = SRC_FPS // A.fps
scene = bpy.context.scene
scene.render.fps = A.fps
TGT = [o for o in bpy.data.objects if o.type == "ARMATURE"][0]
TGT.animation_data_clear()
TGT.matrix_world = Matrix.Identity(4)
for pb in TGT.pose.bones:
    pb.rotation_mode = "QUATERNION"; pb.rotation_quaternion = (1, 0, 0, 0); pb.location = (0, 0, 0); pb.scale = (1, 1, 1)
for c in [c for pb in TGT.pose.bones for c in pb.constraints]: pass
tb = TGT.data.bones
def depth(b): return 0 if b.parent is None else 1 + depth(b.parent)
ORDER = sorted([b.name for b in tb], key=lambda n: depth(tb[n]))
def rot3(m): return m.to_3x3().normalized()

# ground = lowest shoe/body vertex in rest pose (armature space)
meshes = [o for o in bpy.data.objects if o.type == "MESH" and o.find_armature() == TGT]
GROUND = min((o.matrix_world @ v.co).z for o in meshes for v in o.data.vertices)
print("ground z", round(GROUND, 4), "meshes", len(meshes))

MAP = {  # MPFB game_engine bone <- CMU BVH joint
    "pelvis": "Hips", "spine_01": "LowerBack", "spine_02": "Spine", "spine_03": "Spine1", "neck_01": "Neck1", "head": "Head",
    "clavicle_l": "LeftShoulder", "upperarm_l": "LeftArm", "lowerarm_l": "LeftForeArm", "hand_l": "LeftHand",
    "clavicle_r": "RightShoulder", "upperarm_r": "RightArm", "lowerarm_r": "RightForeArm", "hand_r": "RightHand",
    "thigh_l": "LeftUpLeg", "calf_l": "LeftLeg", "foot_l": "LeftFoot", "ball_l": "LeftToeBase",
    "thigh_r": "RightUpLeg", "calf_r": "RightLeg", "foot_r": "RightFoot", "ball_r": "RightToeBase",
}
LEGS = {f"{b}_{s}" for b in ("thigh", "calf", "foot", "ball") for s in "lr"}
TORSO = {"pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "head"}

# ------------------------------------------------------------------ hands: grip point, palm normal, finger curl
def hand_info(side):
    """grip geometry in hand_l / hand_r local space: palm normal (sign: toward the opposable thumb tip), the fist centre the
    shaft runs through once the fingers curl, and the grip axis (index knuckle -> pinky knuckle, toward the heel pad = the
    direction of the butt end) that is aligned with the shaft at address"""
    h = tb["hand_" + side]
    wrist = h.head_local
    knuck = tb["middle_01_" + side].head_local
    hd = (knuck - wrist).normalized()
    n = hd.cross(tb["thumb_01_" + side].head_local - wrist).normalized()
    if n.dot(tb["thumb_03_" + side].tail_local - knuck) < 0: n = -n
    # grip centre ~2 cm off the knuckles (grip radius + soft tissue), so the curled fingers close on the shaft
    g = wrist + (knuck - wrist) * 0.72 + n * 0.034
    # the shaft direction this hand wants (toward the butt end): across the fingers (finger-curl axis a), tilted toward
    # the wrist for the diagonal grip: lead 40 deg (butt leaves at the pinky/heel), trail 12 deg (leaves at the index side)
    a = hd.cross(n).normalized()
    across = (tb["pinky_01_" + side].head_local - tb["index_01_" + side].head_local).normalized()
    if (a.dot(across) > 0) != (side == "l"): a = -a
    diag = math.radians(40 if side == "l" else 12)
    axis = (a * math.cos(diag) - hd * math.sin(diag)).normalized()
    alt = (-a * math.cos(diag) - hd * math.sin(diag)).normalized()
    Rinv = rot3(h.matrix_local).inverted()
    return {"g_local": Rinv @ (g - wrist), "n": n, "axis_local": Rinv @ axis, "axis_alt": Rinv @ alt}

def grip_fix(R_hand, shaft_up, side):
    """constant hand-local rotation C so that (R_hand @ C) carries the hand's grip axis onto shaft_up (smaller of the two
    finger-curl-axis signs; GRIP-FIX.md in /workspace/stockfarm-golfers)"""
    s_loc = (R_hand.inverted() @ shaft_up).normalized()
    qs = [HAND[side][k].rotation_difference(s_loc) for k in ("axis_local", "axis_alt")]
    return min(qs, key=lambda q: q.angle).to_matrix()
HAND = {s: hand_info(s) for s in "lr"}
CURL_DEG = {"index": (38, 62, 45), "middle": (48, 70, 48), "ring": (55, 72, 48), "pinky": (62, 72, 45), "thumb": (12, 28, 22)}
CURL_DEG = {k: tuple(x * (1.1 if k != "thumb" else 1.0) * {"ring": 1.06, "pinky": 1.14}.get(k, 1.0) for x in v) for k, v in CURL_DEG.items()}
CURL = {}
for s in "lr":
    n = HAND[s]["n"]
    for f, angs in CURL_DEG.items():
        for i, a in enumerate(angs):
            bn = f"{f}_0{i+1}_{s}"
            if bn not in tb: continue
            b = tb[bn]
            d = (b.tail_local - b.head_local).normalized()
            ax = d.cross(n)
            if ax.length < 1e-4: continue
            ax.normalize()
            ax_loc = rot3(b.matrix_local).inverted() @ ax
            CURL[bn] = Matrix.Rotation(math.radians(a), 3, ax_loc)

# ------------------------------------------------------------------ mocap
def import_bvh(name):
    before = set(bpy.data.objects)
    bpy.ops.import_anim.bvh(filepath=os.path.join(A.mocap, name + ".bvh"), global_scale=0.056444, frame_start=1, use_fps_scale=False, rotate_mode="NATIVE", axis_forward="-Z", axis_up="Y")
    return [o for o in bpy.data.objects if o not in before and o.type == "ARMATURE"][0]

class Source:
    def __init__(self, name):
        ob = import_bvh(name)
        act = ob.animation_data.action
        self.f0, self.f1 = int(act.frame_range[0]), int(act.frame_range[1])
        self.frames = {}
        for f in range(self.f0, self.f1 + 1):
            scene.frame_set(f)
            self.frames[f] = {pb.name: (ob.matrix_world @ pb.matrix).copy() for pb in ob.pose.bones}
        rest = {b.name: (ob.matrix_world @ b.matrix_local).copy() for b in ob.data.bones}
        tails = {b.name: (ob.matrix_world @ b.tail_local.to_4d()).to_3d() for b in ob.data.bones}
        b = ob.data.bones
        self.k = (tb["thigh_l"].head_local - tb["foot_l"].head_local).length / (b["LeftUpLeg"].head_local - b["LeftFoot"].head_local).length
        v = rest["LeftUpLeg"].translation - rest["RightUpLeg"].translation
        Y = Matrix.Rotation(-math.atan2(v.y, v.x), 4, "Z")
        self.Rs0 = {n: rot3(Y @ m) for n, m in rest.items()}
        self.sdir = {n: (Y.to_3x3() @ (tails[n] - rest[n].translation)).normalized() for n in rest}
        self.fA = self.f0 + 6
        M = self.frames[self.fA]
        v = M["LeftUpLeg"].translation - M["RightUpLeg"].translation
        R = Matrix.Rotation(-math.atan2(v.y, v.x), 4, "Z")
        mid = (R @ M["LeftFoot"].translation + R @ M["RightFoot"].translation) / 2
        self.fix = Matrix.Translation(Vector((-mid.x, -mid.y, 0))) @ R
        self.hips_ref = (self.fix @ self.frames[self.f0]["Hips"]).translation
        Rt0 = {n: rot3(tb[n].matrix_local) for n in ORDER}
        self.C = {}
        for t, s in MAP.items():
            if t in TORSO: self.C[t] = Matrix.Identity(3)
            elif t.startswith("hand"): self.C[t] = None
            elif t.startswith("ball"): self.C[t] = None
            else:
                td = (tb[t].tail_local - tb[t].head_local).normalized()
                self.C[t] = td.rotation_difference(self.sdir[s]).to_matrix()
        for side in "lr":
            self.C["hand_" + side] = self.C["lowerarm_" + side]
            self.C["ball_" + side] = self.C["foot_" + side]
        self.Rt0 = Rt0
        self.dz = 0.0
        bpy.data.objects.remove(ob, do_unlink=True)
        p0 = self.solve(self.fA)
        self.dz = tb["foot_l"].head_local.z - min(p0["foot_l"].translation.z, p0["foot_r"].translation.z)
    def lead_hand(self, f): return (self.fix @ self.frames[f]["LeftHand"]).translation
    amp = 1.0
    def solve(self, f, over=None, tilt=0.0, drop=0.0):
        """armature-space pose matrices for every target bone; over = {bone: world 3x3 rotation} replaces the FK rotation.
        tilt = extra hip hinge (rad, about +X: the upper body bends toward the ball), drop = pelvis lowered (m)"""
        over = over or {}
        Rt = Matrix.Rotation(tilt, 3, "X")
        M = {n: self.fix @ m for n, m in self.frames[f].items()}
        pose = {}
        pel_rest = tb["pelvis"].head_local
        for n in ORDER:
            b = tb[n]; par = b.parent
            if n in over: R = over[n]
            elif n in MAP:
                s = MAP[n]
                R = rot3(M[s]) @ self.Rs0[s].inverted() @ self.C[n] @ self.Rt0[n]
                if self.amp != 1.0 and n not in LEGS and n != "pelvis":
                    MA = self.fix @ self.frames[self.fA][s]
                    RA = rot3(MA) @ self.Rs0[s].inverted() @ self.C[n] @ self.Rt0[n]
                    dq = (R @ RA.inverted()).to_quaternion()
                    ang = dq.angle * self.amp
                    R = (Quaternion(dq.axis, ang).to_matrix() if dq.angle > 1e-6 else Matrix.Identity(3)) @ RA
                if tilt and n not in LEGS: R = Rt @ R
                if tilt and n in HEAD_LIFT: R = Matrix.Rotation(-HEAD_LIFT[n] * min(1.0, tilt / 0.2), 3, "X") @ R
            elif par is not None:
                R = rot3(pose[par.name]) @ rot3(par.matrix_local).inverted() @ rot3(b.matrix_local)
                if n in CURL: R = R @ CURL[n]
            else:
                R = self.Rt0[n]
            if par is None: head = b.head_local.copy()
            elif n == "pelvis":
                h = M["Hips"].translation; k = self.k
                head = Vector((pel_rest.x + h.x * k, pel_rest.y + h.y * k, pel_rest.z + (h.z - self.hips_ref.z) * k + self.dz - drop))
            else:
                head = (pose[par.name] @ par.matrix_local.inverted() @ b.matrix_local).translation
            pose[n] = Matrix.Translation(head) @ R.to_4x4()
        return pose

# ------------------------------------------------------------------ club families
# lie = shaft angle above the ground at address; lean = forward shaft lean (hands ahead of the head), degrees
# length = grip centre (lead hand) to the sole: real club length minus ~7.5 cm of grip above the lead hand
CLUBS = {
    "driver": {"lie": 56.0, "lean": 0.0, "trail": 0.10, "len": 1.068},
    "wood":   {"lie": 57.0, "lean": 2.0, "trail": 0.10, "len": 1.005},
    "iron":   {"lie": 62.5, "lean": 6.0, "trail": 0.098, "len": 0.865},
    "wedge":  {"lie": 64.0, "lean": 8.0, "trail": 0.096, "len": 0.825},
    "putter": {"lie": 71.0, "lean": 3.0, "trail": 0.085, "len": 0.80},
}
PUTT_AMP = 2.6  # the mocap putt is a 5 cm hand stroke; the game blends this down toward address for short putts
POSTURE = {"driver": (0.20, 0.035), "wood": (0.22, 0.04), "iron": (0.26, 0.05), "wedge": (0.27, 0.055), "putter": (0.30, 0.04)}
BALL_R = 0.02135
# ball position: the feet are planted STANCE m back (toward the trail side) of the mocap feet with leg IK (pelvis, torso,
# arms and club path untouched), and the address shaft lean is solved so the ball sits BALL_X m ahead of the stance
# centre: driver off the lead heel, moving back through the woods and irons to the middle of the stance for the wedge
STANCE = {"driver": 0.14, "wood": 0.12, "iron": 0.10, "wedge": 0.09, "putter": 0.05}
BALL_X = {"driver": 0.19, "wood": 0.13, "iron": 0.045, "wedge": 0.0, "putter": 0.04}
LEAN_RANGE = (-9.0, 12.0)
CUR = {"stance": 0.0}
# the mocap golfer's head hangs down ("chin to chest"): lift the neck/head back up a little so the face looks at the ball from
# under the brim instead of hiding behind the cap (radians of extra extension at full address posture; scaled by the hip hinge)
HEAD_LIFT = {"neck_01": 0.14, "head": 0.34}
SWEET = {"driver": 0.05, "wood": 0.04, "iron": 0.032, "wedge": 0.03, "putter": 0.045}  # heel (shaft line) -> sweet spot along the toe
X = Vector((1, 0, 0))

def two_bone(S, W, l1, l2, pole):
    d = W - S; L = max(1e-6, min(d.length, l1 + l2 - 1e-4))
    dn = d.normalized()
    a = (l1 * l1 + L * L - l2 * l2) / (2 * l1 * L)
    a = max(-1.0, min(1.0, a))
    pv = (pole - S); pv = (pv - dn * pv.dot(dn))
    if pv.length < 1e-6: pv = Vector((0, 0, -1))
    pv.normalize()
    E = S + dn * (l1 * a) + pv * (l1 * math.sqrt(max(0.0, 1 - a * a)))
    return E, S + dn * L

def bone_dir(pose, n):
    b = tb[n]
    return (rot3(pose[n]) @ (rot3(b.matrix_local).inverted() @ (b.tail_local - b.head_local))).normalized()

def smooth(a, b, x):
    if b == a: return 1.0 if x >= b else 0.0
    u = max(0.0, min(1.0, (x - a) / (b - a))); return u * u * (3 - 2 * u)

LEG_L = {s: ((tb["calf_" + s].head_local - tb["thigh_" + s].head_local).length, (tb["foot_" + s].head_local - tb["calf_" + s].head_local).length) for s in "lr"}
ARM_R = ((tb["lowerarm_r"].head_local - tb["upperarm_r"].head_local).length, (tb["hand_r"].head_local - tb["lowerarm_r"].head_local).length)

def aim(pose, n, target_dir):
    return bone_dir(pose, n).rotation_difference(target_dir.normalized()).to_matrix() @ rot3(pose[n])

N_LOC_L = rot3(tb["hand_l"].matrix_local).inverted() @ HAND["l"]["n"]
COCK = {"top": 82.0, "finish": 75.0}
COCK_SIGN = [None]
def cock_deg(ev, f):
    if not ev or "takeaway" not in ev: return 0.0
    tk, tp, im, fn = ev["takeaway"], ev["top"], ev["impact"], ev["finish"]
    c = COCK["top"] * smooth(tk + 8, tp - 6, f)
    c *= 1 - smooth(tp + 0.74 * (im - tp), im - 1, f)
    return c + COCK["finish"] * smooth(im + 6, fn - 12, f)

# top-of-swing shaping (set per bake): the CMU subject's top is upright with the hands high over his head; a tour top has
# the lead arm across the chest, hands about head height over the trail shoulder and the shaft near parallel at the target.
TOPFIX = {"ev": None, "K": None, "cat": None}
TOP_HANDS = {"driver": Vector((-0.10, 0.17, 0.08)), "wood": Vector((-0.10, 0.16, 0.07)), "iron": Vector((-0.08, 0.14, 0.04)), "wedge": Vector((-0.06, 0.12, 0.01))}
TOP_SHAFT = {"driver": Vector((1, 0, -0.06)), "wood": Vector((1, 0, -0.12)), "iron": Vector((0.92, 0, -0.38)), "wedge": Vector((0.82, 0, -0.57))}
ARM_L = ((tb["lowerarm_l"].head_local - tb["upperarm_l"].head_local).length, (tb["hand_l"].head_local - tb["lowerarm_l"].head_local).length)
def top_weight(ev, f):
    tk, tp, im = ev["takeaway"], ev["top"], ev["impact"]
    return smooth(tk + 0.4 * (tp - tk), tp - 4, f) * (1 - smooth(tp + 0.5 * (im - tp), im - 4, f))

HAND_DELTA = {"l": Matrix.Identity(3)}
def body_pose(src, f, tilt, drop, corr=None, cock=0.0):
    """mocap + posture (hip hinge, knee flex with the feet planted) + optional lead-wrist correction"""
    base = src.solve(f)
    pa = src.solve(f, {}, tilt, drop)
    over = {}
    for s in "lr":
        S = pa["thigh_" + s].translation; W = base["foot_" + s].translation - Vector((CUR["stance"], 0, 0))
        K0 = base["calf_" + s].translation
        E, Wr = two_bone(S, W, *LEG_L[s], K0 + (K0 - (S + W) / 2) * 1.0 + Vector((0, -0.05, 0)))
        over["thigh_" + s] = aim(pa, "thigh_" + s, E - S)
        over["calf_" + s] = aim(pa, "calf_" + s, Wr - E)
    if True:
        R = rot3(pa["hand_l"]) @ HAND_DELTA["l"]
        if cock:
            if COCK_SIGN[0] is None:
                fore = (pa["hand_l"].translation - pa["lowerarm_l"].translation).normalized()
                def ang(sg):
                    R2 = R @ Matrix.Rotation(math.radians(10 * sg), 3, N_LOC_L)
                    # finger direction stands in for the shaft-down direction (the club is rigid in the hand)
                    return fore.angle(R2 @ (rot3(tb["hand_l"].matrix_local).inverted() @ Vector((0, 0, -1))))
                COCK_SIGN[0] = 1 if ang(1) < ang(-1) else -1
                print("cock sign", COCK_SIGN[0])
            R = R @ Matrix.Rotation(math.radians(cock * COCK_SIGN[0]), 3, N_LOC_L)
        if corr is not None: R = corr @ R
        over["hand_l"] = R
    ev, K, cat = TOPFIX["ev"], TOPFIX["K"], TOPFIX["cat"]
    w = top_weight(ev, f) if ev and K is not None and cat in TOP_HANDS and "takeaway" in ev else 0.0
    if w > 1e-4:
        pt = src.solve(f, over, tilt, drop)
        S = pt["upperarm_l"].translation; Wm = pt["hand_l"].translation; El = pt["lowerarm_l"].translation
        T = pt["upperarm_r"].translation + TOP_HANDS[cat]
        W = Wm.lerp(T, w)
        E, Wr = two_bone(S, W, *ARM_L, El + (El - (S + Wm) / 2) * 0.8)
        over["upperarm_l"] = aim(pt, "upperarm_l", E - S)
        over["lowerarm_l"] = aim(pt, "lowerarm_l", Wr - E)
        R = over.get("hand_l", rot3(pt["hand_l"]))
        cur = -((R @ rot3(K)) @ Vector((0, 1, 0)))
        q = cur.normalized().rotation_difference(TOP_SHAFT[cat].normalized())
        over["hand_l"] = Quaternion().slerp(q, w).to_matrix() @ R
    return src.solve(f, over, tilt, drop), over

def full_pose(src, f, tilt, drop, corr, K, HR_rel, cock=0.0):
    p1, over = body_pose(src, f, tilt, drop, corr, cock)
    over = dict(over)
    club = p1["hand_l"] @ K
    HR = club @ HR_rel
    W = HR.translation
    # trail shoulder reach: when the grip is beyond the trail arm, protract the trail clavicle (max ~18 deg) so the
    # shoulder comes forward onto the reach line, the way a golfer's trail shoulder works down and in at address/impact
    for _ in range(3):
        S = p1["upperarm_r"].translation; El = p1["lowerarm_r"].translation
        E, Wreach = two_bone(S, W, *ARM_R, El + (El - (S + W) / 2) * 0.8)
        gap = W - Wreach
        if gap.length < 0.002: break
        C0 = p1["clavicle_r"].translation
        cur = bone_dir(p1, "clavicle_r")
        want = (S + gap * 1.05) - C0
        q = cur.rotation_difference(want.normalized())
        lim = math.radians(18.0)
        if q.angle > lim: q = Quaternion(q.axis, lim)
        prev = over.get("clavicle_r", rot3(p1["clavicle_r"]))
        over["clavicle_r"] = q.to_matrix() @ prev
        p1 = src.solve(f, over, tilt, drop)
    S = p1["upperarm_r"].translation; El = p1["lowerarm_r"].translation
    E, Wreach = two_bone(S, W, *ARM_R, El + (El - (S + W) / 2) * 0.8)
    over["upperarm_r"] = aim(p1, "upperarm_r", E - S)
    over["lowerarm_r"] = aim(p1, "lowerarm_r", Wreach - E)
    over["hand_r"] = rot3(HR)
    return src.solve(f, over, tilt, drop), club, (Wreach - W).length

def bake(src, f_from, f_to, cat, action_name, ev=None):
    """ev = source frames {top, impact, finish} for a swing (None: idle / steady posture)"""
    cfg = CLUBS[cat]
    tilt0, drop0 = POSTURE[cat]
    def posture(f):
        if not ev: return tilt0, drop0
        w = 1 - 0.65 * smooth(ev["impact"] + 12, ev["finish"], f)
        return tilt0 * w, drop0 * w
    fA = f_from
    TOPFIX.update(ev=None, K=None, cat=None)
    HAND_DELTA["l"] = Matrix.Identity(3)
    CUR["stance"] = STANCE[cat]
    lean = cfg["lean"]
    feet0 = src.solve(fA)
    stance_x = (feet0["foot_l"].translation.x + feet0["foot_r"].translation.x) / 2 - STANCE[cat]
    ball_goal = stance_x + BALL_X[cat]
    tb_ = math.tan(math.radians(lean))
    lo, hi = math.radians(cfg["lie"] - 8), math.radians(cfg["lie"] + 8)
    for _ in range(6):
        pA, _ = body_pose(src, fA, *posture(fA))
        HL = pA["hand_l"]
        G = (HL @ HAND["l"]["g_local"].to_4d()).to_3d()
        h = G.z - (GROUND + 0.012)
        r = h / cfg["len"]
        alpha = math.asin(min(0.999, r / math.sqrt(max(1e-6, 1 - r * r * tb_ * tb_))))
        alpha = max(lo, min(hi, alpha))
        d = Vector((-math.sin(alpha) * tb_, -math.cos(alpha), -math.sin(alpha))).normalized()
        # rotate the lead hand (about its own frame) so the shaft runs diagonally through the fingers, butt at the heel pad
        R0 = rot3(HL) @ HAND_DELTA["l"].inverted()
        HAND_DELTA["l"] = grip_fix(R0, -d, "l")
        head_x = G.x + d.x * (h / -d.z) + BALL_R
        lean = max(LEAN_RANGE[0], min(LEAN_RANGE[1], lean + math.degrees(math.atan2(head_x - ball_goal, max(0.3, h)))))
        tb_ = math.tan(math.radians(lean))
    # the loop above solved d for the lean of its last-but-one step: redo the shaft with the final lean
    r = h / cfg["len"]
    alpha = max(lo, min(hi, math.asin(min(0.999, r / math.sqrt(max(1e-6, 1 - r * r * tb_ * tb_))))))
    d = Vector((-math.sin(alpha) * tb_, -math.cos(alpha), -math.sin(alpha))).normalized()
    HAND_DELTA["l"] = grip_fix(rot3(HL) @ HAND_DELTA["l"].inverted(), -d, "l")
    print(f"  stance: feet back {STANCE[cat]*100:.0f} cm, lean {lean:.1f} deg, ball goal {ball_goal:.3f} (stance centre {stance_x:.3f})")
    print(f"  grip: lead-hand re-orientation {math.degrees(HAND_DELTA['l'].to_quaternion().angle):.0f} deg")
    t = h / -d.z
    Yc = -d; Xc = (X - Yc * X.dot(Yc)).normalized(); Zc = Xc.cross(Yc)
    CW = Matrix((Xc, Yc, Zc)).transposed().to_4x4(); CW.translation = G
    K = HL.inverted() @ CW
    TOPFIX.update(ev=ev, K=K, cat=cat)
    head_local = Vector((0, -t, 0, 1))
    toe = (-math.cos(alpha) * Yc + math.sin(alpha) * Zc).normalized()
    sweet = (CW @ head_local).to_3d() + toe * SWEET[cat]
    ball = sweet + Xc * BALL_R; ball.z = GROUND + BALL_R
    sole_target = Vector((ball.x - BALL_R, ball.y, GROUND + 0.012))
    sweet_local = Vector((0, -t, 0)) + Vector((0, -math.cos(alpha), math.sin(alpha))) * SWEET[cat]
    T = G + d * cfg["trail"]
    Rhr0 = rot3(pA["hand_r"])
    Rhr = Rhr0 @ grip_fix(Rhr0, -d, "r")
    print(f"  grip: trail-hand re-orientation {math.degrees((Rhr0.inverted() @ Rhr).to_quaternion().angle):.0f} deg")
    Wr = T - Rhr @ HAND["r"]["g_local"]
    HR_rel = CW.inverted() @ (Matrix.Translation(Wr) @ Rhr.to_4x4())
    frames = list(range(f_from, f_to + 1, STEP))
    corr_q = Quaternion()
    def corr_at(f, q, fi):
        if not ev or fi is None: return None
        w = smooth(ev["top"], fi, f) * (1 - smooth(fi + 10, fi + 45, f))
        return Quaternion().slerp(q, w).to_matrix()
    def heads_for(q, fi):
        out = []
        for f in frames:
            p, club, _ = full_pose(src, f, *posture(f), corr_at(f, q, fi), K, HR_rel) if False else (None, body_pose(src, f, *posture(f), corr_at(f, q, fi), cock_deg(ev, f))[0]["hand_l"] @ K, 0)
            out.append(club @ sweet_local)
        return out
    def crossing(H, i0, i1):
        for i in range(max(1, i0), min(len(H), i1)):
            a, b = H[i - 1].x - ball.x, H[i].x - ball.x
            if a < 0 <= b:
                u = -a / (b - a) if b != a else 0.0
                return i - 1 + u, H[i - 1].lerp(H[i], u)
        return None, None
    fi = None; miss0 = None
    if ev:
        i0 = (ev["top"] - f_from) // STEP; i1 = (ev["impact"] - f_from) // STEP + 20
        for it in range(4):
            H = heads_for(corr_q, fi)
            ci, p = crossing(H, i0, i1)
            if ci is None: break
            fi_new = f_from + int(round(ci * STEP))
            i = int(round(ci)); f = frames[i]
            pose_i, _ = body_pose(src, f, *posture(f), corr_at(f, corr_q, fi), cock_deg(ev, f))
            wrist = pose_i["hand_l"].translation
            cur = (H[i] - wrist); want = (sole_target - wrist)
            if it == 0: miss0 = p - sole_target
            w = smooth(ev["top"], fi_new, f) * (1 - smooth(fi_new + 10, fi_new + 45, f)) if fi is not None else 1.0
            dq = cur.normalized().rotation_difference(want.normalized())
            corr_q = (dq @ corr_q) if fi is not None else dq
            fi = fi_new
        H = heads_for(corr_q, fi)
        ci, p = crossing(H, i0, i1)
    act = bpy.data.actions.new(action_name); act.use_fake_user = True
    TGT.animation_data_create(); TGT.animation_data.action = act
    pbs = TGT.pose.bones
    heads, errs = [], []
    for out, f in enumerate(frames, start=1):
        pose, club, err = full_pose(src, f, *posture(f), corr_at(f, corr_q, fi), K, HR_rel, cock_deg(ev, f))
        heads.append(club @ sweet_local); errs.append(err)
        for n in ORDER:
            b = tb[n]; pb = pbs[n]; par = b.parent
            if par: basis = (pose[par.name] @ par.matrix_local.inverted() @ b.matrix_local).inverted() @ pose[n]
            else: basis = b.matrix_local.inverted() @ pose[n]
            loc, q, _ = basis.decompose()
            pb.rotation_quaternion = q; pb.keyframe_insert("rotation_quaternion", frame=out)
            if n == "pelvis": pb.location = loc; pb.keyframe_insert("location", frame=out)
    TGT.animation_data.action = None
    tr = TGT.animation_data.nla_tracks.new(); tr.name = action_name
    tr.strips.new(action_name, 1, act); tr.mute = True
    imp_t, imp_miss = None, None
    if ev:
        ci, p = crossing(heads, (ev["top"] - f_from) // STEP, (ev["impact"] - f_from) // STEP + 20)
        if ci is not None: imp_t, imp_miss = ci / A.fps, p - sole_target
    def at(fsrc): return errs[max(0, min(len(errs) - 1, (fsrc - f_from) // STEP))]
    prof = {k: round(at(v) * 100, 1) for k, v in (ev or {}).items()}
    print(f"  {action_name}: lie {math.degrees(alpha):.1f} len {t:.3f} miss-before(cm) {None if miss0 is None else [round(x*100,1) for x in miss0]} "
          f"after {None if imp_miss is None else [round(x*100,1) for x in imp_miss]} corr {math.degrees(corr_q.angle):.1f}deg trail-err addr {errs[0]*100:.1f} {prof} max {max(errs)*100:.1f}")
    print(f"  ball x {ball.x:.3f} = {ball.x - stance_x:+.3f} m from the stance centre (lead ankle {stance_x + 0.27:.3f})")
    CUR["stance"] = 0.0
    return {"action": act, "frames": len(frames), "heads": heads, "ball": ball, "club": CW, "len": t, "impact": imp_t, "lie": math.degrees(alpha)}

def to_gl_vec(v): return [round(v.x, 5), round(v.z - GROUND, 5), round(-v.y, 5)]
CB = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))  # blender -> glTF basis
def to_gl_quat(R3):
    q = (CB @ R3).to_quaternion()  # club-local axes -> glTF model space
    return [round(q.x, 6), round(q.y, 6), round(q.z, 6), round(q.w, 6)]

# ------------------------------------------------------------------ swing
meta = {"id": A.id, "name": A.name, "version": 1, "units": "m", "fps": A.fps, "forward": "+Z", "target": "+X", "groundY": 0,
        "mocap": {"swing": "CMU 64 " + A.swing, "putt": "CMU 64 " + A.putt}, "clips": {}, "clubs": {}}
sw = Source(A.swing)
h = sw.lead_hand
a0 = h(sw.fA)
take = next(f for f in range(sw.fA, sw.f1) if (h(f) - a0).length > 0.03)
low = min((f for f in range(take + 40, sw.f1)), key=lambda f: h(f).z)
top = max(range(take, low), key=lambda f: h(f).z)
fin = max(range(low, sw.f1 + 1), key=lambda f: h(f).z)
start = max(sw.f0 + 2, take - 40); end = min(sw.f1, fin + 50)
fr = lambda f: (f - start) // STEP
print("SWING src frames: start", start, "takeaway", take, "top", top, "lowHands", low, "finish", fin, "end", end)
for cat, clip in (("driver", "Swing_Driver"), ("wood", "Swing_Wood"), ("iron", "Swing_Iron"), ("wedge", "Swing_Wedge")):
    r = bake(sw, start, end, cat, clip, {"takeaway": take, "top": top, "impact": low, "finish": fin})
    ti = r["impact"]
    meta["clips"][clip] = {"duration": (r["frames"] - 1) / A.fps, "takeaway": (take - start) / SRC_FPS, "top": (top - start) / SRC_FPS,
                           "impact": ti if ti is not None else (low - start) / SRC_FPS, "finish": (fin - start) / SRC_FPS, "club": cat}
    meta["clubs"][cat] = {"clip": clip, "gripPos": to_gl_vec(r["club"].translation), "gripQuat": to_gl_quat(rot3(r["club"])), "shaft": round(r["len"] + 0.075, 4),
                          "gripToHead": round(r["len"], 4), "ball": to_gl_vec(r["ball"]), "lie": round(r["lie"], 1)}
    if cat == "iron": iron = r
# idle: the quiet address before the takeaway (iron club), played ping-pong
r = bake(sw, max(sw.f0 + 2, take - 70), take - 4, "iron", "Idle")
meta["clips"]["Idle"] = {"duration": (r["frames"] - 1) / A.fps, "club": "iron", "loop": "pingpong"}

# ------------------------------------------------------------------ putt
pt = Source(A.putt)
pt.amp = PUTT_AMP
ph = pt.lead_hand
pa = ph(pt.fA)
xs = {f: ph(f).x for f in range(pt.fA, pt.f1 + 1)}
# stroke = the largest back-then-through excursion along the target line
best = None
for f in range(pt.fA + 10, pt.f1 - 10):
    if xs[f] < pa.x - 0.02:
        back = min(range(f, min(pt.f1, f + 120)), key=lambda g: xs[g])
        thr = max(range(back, min(pt.f1, back + 120)), key=lambda g: xs[g])
        amp = xs[thr] - xs[back]
        if best is None or amp > best[2]: best = (back, thr, amp)
        break
pback, pthru, _ = best
ptake = next((g for g in range(pback, pt.fA, -1) if xs[g] >= pa.x - 0.004), pt.fA)
pstart = max(pt.f0 + 2, ptake - 40); pend = min(pt.f1, pthru + 60)
print("PUTT src frames: start", pstart, "takeaway", ptake, "back", pback, "through", pthru, "end", pend, "dx back/through cm", round((xs[pback] - pa.x) * 100, 1), round((xs[pthru] - pa.x) * 100, 1))
r = bake(pt, pstart, pend, "putter", "Putt", {"top": pback, "impact": pthru, "finish": pthru + 400})
ti = r["impact"]
meta["clips"]["Putt"] = {"duration": (r["frames"] - 1) / A.fps, "takeaway": (ptake - pstart) / SRC_FPS, "top": (pback - pstart) / SRC_FPS,
                         "impact": ti if ti is not None else (pback - pstart) / SRC_FPS + 0.3, "finish": (pthru - pstart) / SRC_FPS, "club": "putter"}
meta["clubs"]["putter"] = {"clip": "Putt", "gripPos": to_gl_vec(r["club"].translation), "gripQuat": to_gl_quat(rot3(r["club"])), "shaft": round(r["len"] + 0.075, 4),
                           "gripToHead": round(r["len"], 4), "ball": to_gl_vec(r["ball"]), "lie": round(r["lie"], 1)}

# rest pose back on, and the metadata on the armature (exported as node extras)
for pb in TGT.pose.bones: pb.rotation_quaternion = (1, 0, 0, 0); pb.location = (0, 0, 0)
TGT["golfer"] = json.dumps(meta)
open(f"/tmp/golfer-meta-{A.id}.json", "w").write(json.dumps(meta, indent=1))
print("META", json.dumps({k: meta["clips"][k] for k in meta["clips"]}))
if A.save_blend: bpy.ops.wm.save_as_mainfile(filepath=A.save_blend)

if not A.no_export and A.out:
    TGT.location.z -= GROUND
    bpy.context.view_layer.update()
    for im in bpy.data.images:
        if im.size[0] == 0: continue
        n = im.name.lower()
        tgt = 2048 if ("albedo" in n and ("outfit" in n or "skin" in n)) else 1024
        if "beard" in n: tgt = 1024 if n.startswith("beard0") or n.startswith("beard1") else 512
        if "diffuse" in n or "eye" in n or "brow" in n or "lash" in n or "short02" in n: tgt = 512
        if im.size[0] > tgt: im.scale(tgt, tgt)
        im.pack()
    for o in bpy.data.objects:
        if o.type == "MESH":
            o.name = o.name.replace("Human.", "").replace("_x", "").replace("Human", "Body"); o.data.name = o.name
    TGT.name = "GolferRig"
    for idb in list(bpy.data.objects) + list(bpy.data.meshes) + list(bpy.data.armatures) + list(bpy.data.materials):
        for key in [k for k in idb.keys() if k != "golfer"]: del idb[key]
    for tr in TGT.animation_data.nla_tracks: tr.mute = False
    bpy.ops.export_scene.gltf(filepath=A.out, export_format="GLB", export_skins=True, export_animations=True, export_animation_mode="NLA_TRACKS",
        export_force_sampling=True, export_optimize_animation_size=True, export_morph=False, export_image_format="WEBP", export_image_quality=80,
        export_yup=True, export_apply=False, export_texcoords=True, export_normals=True, export_tangents=False, export_materials="EXPORT",
        export_extras=True, export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7, export_draco_position_quantization=14,
        export_draco_normal_quantization=10, export_draco_texcoord_quantization=12)
    print("EXPORTED", A.out, os.path.getsize(A.out))
