// The dotted break read: small round dots lying flat on the green (tilted to the lidar surface normal), soft white fading to brass.
// Instanced discs a centimetre above the turf with polygon offset and no depth write, so they never z-fight with the green or the putt grid.
import * as THREE from "three";
import type { V3 } from "./course";

interface Surface { heightAt(x: number, z: number): number; normalAt(x: number, z: number): V3 }
const MAX = 160;
const LIFT = 0.012; // bead centre height above the turf
const WHITE = new THREE.Color("#fff7e2"), BRASS = new THREE.Color("#e8c77a");

export class PuttDots {
  readonly group = new THREE.Group();
  private light: THREE.InstancedMesh;
  private dark: THREE.InstancedMesh;
  private pos: THREE.Vector3[] = [];
  private nrm: THREE.Vector3[] = [];
  private reveal = 1;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);
  private col = new THREE.Color();

  constructor(scene: THREE.Scene, private surface: () => Surface) {
    // flattened beads (not flat discs): from the low camera behind the ball the green is seen at a grazing angle, and a flat disc
    // foreshortens to a hairline a few dots out. A bead keeps a round silhouette from any angle and still sits on the surface.
    const geo = new THREE.SphereGeometry(1, 18, 12).scale(1, 0.55, 1);
    const mk = (color: string, opacity: number, order: number, units: number) => {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, depthTest: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2 - units, polygonOffsetUnits: -2 - units });
      const mesh = new THREE.InstancedMesh(geo, mat, MAX);
      mesh.count = 0; mesh.frustumCulled = false; mesh.renderOrder = order;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      return mesh;
    };
    // a soft dark under-disc keeps the white readable on sunlit bentgrass; the bright dot sits on top of it
    this.dark = mk("#0d1a11", 0.5, 5, 0);
    this.light = mk("#ffffff", 0.94, 6, 1);
    this.light.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
    this.group.add(this.dark, this.light);
    this.group.visible = false;
    scene.add(this.group);
  }

  get count(): number { return this.pos.length; }
  get visible(): boolean { return this.group.visible; }

  /** new dots (null / empty hides them). fresh = play the little left-to-right reveal (a new putt), otherwise the line just follows the aim. */
  set(points: V3[] | null, fresh = false): void {
    const sf = this.surface();
    this.pos.length = 0; this.nrm.length = 0;
    for (const p of points ?? []) {
      if (this.pos.length >= MAX) break;
      const n = sf.normalAt(p.x, p.z);
      this.nrm.push(new THREE.Vector3(n.x, n.y, n.z).normalize());
      this.pos.push(new THREE.Vector3(p.x, sf.heightAt(p.x, p.z), p.z));
    }
    this.group.visible = this.pos.length > 0;
    void fresh;
    this.reveal = 1; // always full size: the staggered reveal is suspected of leaving the far dots at zero scale in the running game
    // colour: soft white at the ball, warming to brass toward the end of the shown line
    const n = this.pos.length, ca = this.light.instanceColor!;
    for (let i = 0; i < n; i++) { this.col.copy(WHITE).lerp(BRASS, n > 1 ? Math.pow(i / (n - 1), 1.4) : 0); ca.setXYZ(i, this.col.r, this.col.g, this.col.b); }
    ca.needsUpdate = true;
    this.layout(null);
  }

  update(dt: number, camera: THREE.Camera): void {
    if (!this.group.visible) return;
    if (this.reveal < 1) this.reveal = Math.min(1, this.reveal + dt / 0.5);
    this.layout(camera);
  }

  /** dot radius grows with distance so the read stays legible from behind the ball (screen size ~ constant, a hair over the ball at the start) */
  private layout(camera: THREE.Camera | null): void {
    const n = this.pos.length;
    const cam = camera ? camera.position : null;
    for (let i = 0; i < n; i++) {
      const d = cam ? cam.distanceTo(this.pos[i]!) : 3;
      const taper = 1 - 0.22 * (n > 1 ? i / (n - 1) : 0);
      const pop = Math.max(0, Math.min(1, (this.reveal * (n + 4) - i) / 4)); // dots appear one after another
      const r = Math.min(0.105, 0.03 + 0.0062 * d) * taper * (1 - (1 - pop) * (1 - pop));
      this.q.setFromUnitVectors(this.up, this.nrm[i]!);
      this.m.compose(this.tmp.copy(this.pos[i]!).addScaledVector(this.nrm[i]!, LIFT), this.q, this.s.set(r, r, r));
      this.light.setMatrixAt(i, this.m);
      this.m.compose(this.tmp, this.q, this.s.set(r * 1.42, r * 1.42, r * 1.42));
      this.dark.setMatrixAt(i, this.m);
    }
    this.light.count = this.dark.count = n;
    this.light.instanceMatrix.needsUpdate = this.dark.instanceMatrix.needsUpdate = true;
  }
  private tmp = new THREE.Vector3();
}
