// Montana big game for holes 15 / 17 / 11: the vinish.dev Grizzly Bear, Bull Moose and Bull Elk (CC BY 4.0, credited in About),
// meshopt-compressed in public/models/wildlife/. Each plays its own Idle / Walk clips: the walk clip's playback rate is locked to the
// animal's ground speed (so the planted feet travel with the ground), and the body sits on the real terrain, pitched to the slope.
// Placement, routes and behaviour are the pure logic in src/wildlife.ts.
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { Course } from "./course";
import { ELK_NECK, NeckBend } from "./wildlife-neck";
import { Path, SPECIES, Walker, WILD_HOLES, bodyPose, elkPath, elkSpotInView, grizzlyPath, headYawTo, mooseSpot, type Species, type SpeciesSpec, type WP } from "./wildlife";

export const WILD_FILES: Record<Species, string> = { grizzly: "grizzly-bear.glb", moose: "bull-moose.glb", elk: "bull-elk.glb" };
/** ground speed (m/s) of each Walk clip at 1x (measured from the planted feet in Blender) */
export const NATIVE_WALK: Record<Species, number> = { grizzly: 0.515, moose: 0.95, elk: 1.08 };

const cache = new Map<Species, Promise<GLTF>>();
function load(species: Species): Promise<GLTF> {
  let p = cache.get(species);
  if (!p) {
    const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
    p = loader.loadAsync(import.meta.env.BASE_URL + "models/wildlife/" + WILD_FILES[species]);
    p.catch(() => cache.delete(species)); // a failed fetch can be retried on the next hole load
    cache.set(species, p);
  }
  return p;
}
const clip = (g: GLTF, name: string) => g.animations.find((a) => a.name === name) ?? null;

/** dark grizzled brown: desaturate the (orange) base colour, then frost the silhouette edges like guard-hair tips */
function grizzle(m: THREE.MeshStandardMaterial): void {
  m.color.multiply(new THREE.Color(0.8, 0.7, 0.62));
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n" +
      "float gl = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));\n" +
      "diffuseColor.rgb = mix(vec3(gl), diffuseColor.rgb, 0.36) * vec3(1.0, 0.9, 0.78);\n" +
      "float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.5);\n" +
      "diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.5, 0.36) * (gl + 0.25), rim * 0.55);\n");
  };
  m.customProgramCacheKey = () => "grizzle2";
}

export class AnimalModel {
  readonly root = new THREE.Group();
  private readonly pitch = new THREE.Group();
  readonly spec: SpeciesSpec;
  ready = false;
  private mixer: THREE.AnimationMixer | null = null;
  private idle: THREE.AnimationAction | null = null;
  private walk: THREE.AnimationAction | null = null;
  private head: THREE.Object3D | null = null;
  private neck: NeckBend | null = null;
  disposed = false;
  constructor(readonly species: Species, private readonly low: boolean, seed = 1) {
    this.spec = SPECIES[species];
    this.root.add(this.pitch);
    load(species).then((g) => { if (!this.disposed) this.build(g, seed); }).catch(() => { /* no animal rather than a broken one */ });
  }
  private build(g: GLTF, seed: number): void {
    const inner = cloneSkinned(g.scene);
    inner.rotation.y = Math.PI / 2; // the files face +Z; the wildlife frame faces +X (heading = atan2(z, x))
    inner.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = true; m.receiveShadow = true;
      if ((m as THREE.SkinnedMesh).isSkinnedMesh) m.frustumCulled = false; // the skinned bounds don't follow the walk
      const mats = (Array.isArray(m.material) ? m.material : [m.material]).map((mm) => {
        const s = (mm as THREE.MeshStandardMaterial).clone();
        const n = s.name.toLowerCase();
        // matte, natural pelage (no plastic sheen); antlers / hooves a little smoother
        if (n.startsWith("fur")) { s.roughness = Math.max(s.roughness, 0.92); s.metalness = 0; s.envMapIntensity = 0.7; }
        else if (n.includes("antler")) { s.roughness = Math.max(s.roughness, 0.7); s.metalness = 0; }
        if (this.species === "grizzly" && n.startsWith("fur")) grizzle(s); // the source coat is a saturated cartoon orange: pull it to a dark, grizzled brown with pale guard-hair tips
        if (this.species === "moose") {
          // dark brown body (the file's is near black) and legs of the same family, only a little lighter, not pale grey
          if (n === "fur_moose") s.color.multiply(new THREE.Color(1.9, 1.65, 1.25));
          else if (n === "fur_moosedark") s.color.multiply(new THREE.Color(1.4, 1.4, 1.35));
          else if (n === "fur_mooselight") { s.map = null; s.color.setRGB(0.1, 0.062, 0.038); } // the pale grey-blue leg texture reads as cold grey under sky light: a plain dark brown, a shade lighter than the body
        }
        return s;
      });
      m.material = Array.isArray(m.material) ? mats : mats[0]!;
    });
    this.pitch.add(inner);
    this.head = inner.getObjectByName("Head") ?? null;
    if (this.species === "grizzly") this.head = null; // the bear's head is a skinned bone: it keeps the clip's own head motion
    if (this.species === "elk" && this.head) this.neck = new NeckBend(inner, this.head);
    this.mixer = new THREE.AnimationMixer(inner);
    const ci = clip(g, "Idle"), cw = clip(g, "Walk");
    if (ci) { this.idle = this.mixer.clipAction(ci); this.idle.play(); this.idle.time = (seed * 1.7) % ci.duration; }
    if (cw) { this.walk = this.mixer.clipAction(cw); this.walk.play(); this.walk.setEffectiveWeight(0); }
    void this.low;
    this.ready = true;
  }
  /** body: ground point under the body, heading (atan2 z, x), slope pitch; look: head yaw; down: 0 head up .. 1 grazing; speed (m/s) along the route */
  pose(body: { x: number; y: number; z: number; yaw: number; pitch: number }, look: number, down: number, dt: number, speed: number): void {
    this.root.position.set(body.x, body.y, body.z);
    this.root.rotation.set(0, -body.yaw, 0);
    this.pitch.rotation.set(0, 0, body.pitch * 0.85);
    if (!this.mixer) return;
    const native = NATIVE_WALK[this.species];
    const w = THREE.MathUtils.smoothstep(speed, 0.05, this.spec.walkSpeed * 0.6);
    if (this.walk) { this.walk.setEffectiveWeight(w); this.walk.timeScale = Math.max(speed, 0.2 * native) / native; }
    if (this.idle) this.idle.setEffectiveWeight(1 - w);
    this.mixer.update(dt);
    if (this.head) {
      // after the clip (it rewrites the head bone every frame): turn the head to the golfer (moose, elk), then bend the elk's neck to graze
      this.head.rotateY(THREE.MathUtils.clamp(look, -1.0, 1.0));
      if (this.neck) this.neck.apply(THREE.MathUtils.smoothstep(down, 0, 1) * ELK_NECK.maxPitch);
    }
  }
  dispose(): void { this.disposed = true; this.mixer?.stopAllAction(); }
}

interface Actor { model: AnimalModel; species: Species; path: Path; walker: Walker | null; look: number; lookT: number; glance: number }
export class Wildlife {
  readonly group = new THREE.Group();
  readonly actors: Actor[] = [];
  /** QA: false freezes the animals in place (their pose still updates) */
  run = true;
  private t = 0;
  constructor(private readonly course: Course, private readonly low: boolean, aspect: number) {
    const h = course.data.hole;
    if (h === WILD_HOLES.grizzly) {
      const path = grizzlyPath();
      this.add("grizzly", path, new Walker(path, SPECIES.grizzly, { keepAway: 16, walk: [14, 30], graze: [5, 11], seed: 15 }, 6));
    } else if (h === WILD_HOLES.elk) {
      const path = elkPath(course);
      this.add("elk", path, new Walker(path, SPECIES.elk, { keepAway: 7, walk: [7, 16], graze: [6, 14], seed: 11 }, 0));
    } else if (h === WILD_HOLES.moose) {
      this.placeMoose(aspect);
    }
  }
  private add(species: Species, path: Path, walker: Walker | null): Actor {
    const model = new AnimalModel(species, this.low, this.actors.length + 1);
    this.group.add(model.root);
    const a: Actor = { model, species, path, walker, look: 0, lookT: 0, glance: 9 };
    this.actors.push(a); return a;
  }
  /** hole 17: stand the moose where the address camera of this screen shape shows it in the right third */
  placeMoose(aspect: number): void {
    const m = mooseSpot(this.course, aspect); if (!m) return;
    const path = new Path([{ x: m.x - Math.cos(m.face) * 5, z: m.z - Math.sin(m.face) * 5 }, { x: m.x + Math.cos(m.face) * 5, z: m.z + Math.sin(m.face) * 5 }], false, 0);
    const old = this.actors.find((a) => a.species === "moose");
    if (old) { old.path = path; return; }
    this.add("moose", path, null);
  }
  get moose(): Actor | undefined { return this.actors.find((a) => a.species === "moose"); }
  update(dt: number, focus: WP | null, camera: THREE.Camera): void {
    this.t += dt;
    const ground = (x: number, z: number) => this.course.heightAt(x, z);
    for (const a of this.actors) {
      if (a.walker && this.run) a.walker.update(dt, focus);
      const s = a.walker ? a.walker.s : a.path.len / 2;
      const b = bodyPose(a.path, s, a.model.spec, ground);
      const cd = Math.hypot(b.x - camera.position.x, b.z - camera.position.z);
      a.model.root.visible = a.model.ready && cd < (this.low ? 330 : 520);
      // head: the moose follows the golfer (now and then a glance away and back); the elk glances at the golfer when close
      if (a.species === "moose" && focus) {
        a.glance -= dt; let tgt = headYawTo(b, focus, 1.0);
        if (a.glance < 0) { tgt = THREE.MathUtils.clamp(tgt - 0.7, -1, 1); if (a.glance < -2.6) a.glance = 10 + ((this.t * 7.13) % 8); }
        a.lookT = tgt;
      } else if (focus && a.walker && a.species === "elk") {
        const d = Math.hypot(focus.x - b.x, focus.z - b.z); a.lookT = d < 30 && a.walker.activity !== "walk" ? headYawTo(b, focus, 0.6) * 0.6 : 0;
      }
      a.look += (a.lookT - a.look) * Math.min(1, dt * 1.6);
      a.model.pose(b, a.look, a.walker ? a.walker.headDown : 0, this.run ? dt : 0, a.walker && this.run ? a.walker.speed : 0);
    }
  }
  /** hole 11, a putt: if the elk is out of the shot (and the move would not be seen), it is already grazing in the putting camera's view */
  framePutt(cam: WP, dir: WP, halfH: number, focus: WP, camera: THREE.Camera): boolean {
    const a = this.actors.find((x) => x.species === "elk"); if (!a || !a.walker) return false;
    const inView = (p: WP) => { // in the outgoing view and close enough to be more than a speck
      if (Math.hypot(p.x - camera.position.x, p.z - camera.position.z) > 140) return false;
      camera.updateMatrixWorld(); const v = new THREE.Vector3(p.x, this.course.heightAt(p.x, p.z) + 1, p.z).project(camera); return v.z < 1 && Math.abs(v.x) < 1.15 && Math.abs(v.y) < 1.15; };
    const cur = a.path.at(a.walker.s);
    const dx = cur.x - cam.x, dz = cur.z - cam.z, f = dx * dir.x + dz * dir.z, l = -dx * dir.z + dz * dir.x;
    if (f > 8 && Math.abs(l / f) < Math.tan(halfH) * 0.85) return false; // already in the new putting view
    const s = elkSpotInView(a.path, cam, dir, halfH, focus, 7), np = a.path.at(s);
    if (inView(cur) || inView(np)) return false; // never pop in front of the lens
    a.walker.s = s; a.walker.activity = "graze"; a.walker.timer = 6; a.walker.speed = 0; a.walker.rest = 1; a.walker.headDown = 1;
    return true;
  }
  dispose(): void { for (const a of this.actors) a.model.dispose(); }
}
