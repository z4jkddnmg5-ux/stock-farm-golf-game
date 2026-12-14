// The dotted break read: small round dots lying on the green (tilted to the lidar surface normal), soft white fading to brass.
// Instanced beads a few millimetres above the turf. Depth-tested, so the golfer (and anything else in front) hides them; a polygon
// offset pulls them toward the camera in the depth buffer so the green itself never swallows them at the grazing angle behind the ball.
import * as THREE from "three";
import type { V3 } from "./course";

interface Surface { heightAt(x: number, z: number): number; normalAt(x: number, z: number): V3 }
const MAX = 160;
const LIFT = 0.006; // bead centre height above the turf
const WHITE = new THREE.Color("#fff7e2"), BRASS = new THREE.Color("#e8c77a");

export class PuttDots {
  readonly group = new THREE.Group();
  private light: THREE.InstancedMesh;
  private dark: THREE.InstancedMesh;
  private pos: THREE.Vector3[] = [];
  private nrm: THREE.Vector3[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);
  private col = new THREE.Color();

  constructor(scene: THREE.Scene, private surface: () => Surface) {
    // flattened beads (not flat discs): from the low camera behind the ball the green is seen at a grazing angle, and a flat disc
    // foreshortens to a hairline a few dots out. A low bead keeps a round silhouette from any angle and still sits on the surface.
    const geo = new THREE.SphereGeometry(1, 18, 12).scale(1, 0.45, 1);
    const mk = (color: string, opacity: number, order: number, units: number) => {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, depthTest: true, fog: false, polygonOffset: true, polygonOffsetFactor: -4 - units, polygonOffsetUnits: -8 - units });
      const mesh = new THREE.InstancedMesh(geo, mat, MAX);
      mesh.count = 0; mesh.frustumCulled = false; mesh.renderOrder = order;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      return mesh;
    };
    // a thin dark under-ring keeps the white readable on sunlit bentgrass; the bright dot sits on top of it
    this.dark = mk("#0d1a11", 0.38, 5, 0);
    this.light = mk("#ffffff", 0.95, 6, 1);
    this.light.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
    // slight fade with distance along the line: per-instance alpha, strongest at the ball
    const fade = new THREE.InstancedBufferAttribute(new Float32Array(MAX).fill(1), 1);
    geo.setAttribute("aFade", fade);
    for (const mesh of [this.dark, this.light]) {
      (mesh.material as THREE.Material).onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader
          .replace("#include <common>", "#include <common>\nattribute float aFade; varying float vFade;")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFade = aFade;");
        sh.fragmentShader = sh.fragmentShader
          .replace("#include <common>", "#include <common>\nvarying float vFade;")
          .replace("#include <dithering_fragment>", "#include <dithering_fragment>\ngl_FragColor.a *= vFade;");
      };
    }
    this.fade = fade;
    this.group.add(this.dark, this.light);
    this.group.visible = false;
    scene.add(this.group);
  }
  private fade: THREE.InstancedBufferAttribute;

  get count(): number { return this.pos.length; }
  get visible(): boolean { return this.group.visible; }

  /** new dots (null / empty hides them). */
  set(points: V3[] | null, _fresh = false): void {
    const sf = this.surface();
    this.pos.length = 0; this.nrm.length = 0;
    for (const p of points ?? []) {
      if (this.pos.length >= MAX) break;
      const n = sf.normalAt(p.x, p.z);
      this.nrm.push(new THREE.Vector3(n.x, n.y, n.z).normalize());
      this.pos.push(new THREE.Vector3(p.x, sf.heightAt(p.x, p.z), p.z));
    }
    this.group.visible = this.pos.length > 0;
    // colour: soft white at the ball, warming to brass toward the end of the shown line; alpha eases off toward the end
    const n = this.pos.length, ca = this.light.instanceColor!;
    for (let i = 0; i < n; i++) {
      const t = n > 1 ? i / (n - 1) : 0;
      this.col.copy(WHITE).lerp(BRASS, Math.pow(t, 1.4)); ca.setXYZ(i, this.col.r, this.col.g, this.col.b);
      this.fade.setX(i, 1 - 0.25 * t);
    }
    ca.needsUpdate = true; this.fade.needsUpdate = true;
    this.layout(null);
  }

  update(_dt: number, camera: THREE.Camera): void {
    if (!this.group.visible) return;
    this.layout(camera);
  }

  /** small dots that grow gently with distance so the read stays legible from behind the ball, but always well under the
   *  0.3 m spacing so clear gaps remain even when the line is foreshortened */
  private layout(camera: THREE.Camera | null): void {
    const n = this.pos.length;
    const cam = camera ? camera.position : null;
    for (let i = 0; i < n; i++) {
      const d = cam ? cam.distanceTo(this.pos[i]!) : 3;
      const taper = 1 - 0.15 * (n > 1 ? i / (n - 1) : 0);
      const r = Math.min(0.064, 0.022 + 0.004 * d) * taper;
      this.q.setFromUnitVectors(this.up, this.nrm[i]!);
      this.m.compose(this.tmp.copy(this.pos[i]!).addScaledVector(this.nrm[i]!, LIFT), this.q, this.s.set(r, r, r));
      this.light.setMatrixAt(i, this.m);
      this.m.compose(this.tmp, this.q, this.s.set(r * 1.28, r * 1.28, r * 1.28));
      this.dark.setMatrixAt(i, this.m);
    }
    this.light.count = this.dark.count = n;
    this.light.instanceMatrix.needsUpdate = this.dark.instanceMatrix.needsUpdate = true;
  }
  private tmp = new THREE.Vector3();
}
