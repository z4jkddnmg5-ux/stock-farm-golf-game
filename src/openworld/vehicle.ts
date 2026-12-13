// Drivable vehicles (pure): kinematic bicycle model with surface speed caps, speed-sensitive steering,
// terrain-following four-wheel suspension (pitch / roll from the real DEM) and hop-in / hop-out rules.
import { DEG, type Ground } from "./data";

export type VehicleKind = "truck" | "cart";
export interface VehicleSpec {
  kind: VehicleKind; name: string; wheelbase: number; track: number; length: number; width: number; mass: number;
  accel: number; brake: number; reverseMax: number; steerLockDeg: number; drag: number;
  maxSpeed: Record<Ground, number>; seatHeight: number;
}
// Spec section 9: truck 3.7 m wheelbase, 2,600 kg, 22 m/s road, 12 gravel, 8 turf, 3.0 m/s2, 7 m/s2 brake, 35 deg lock;
// golf cart 7 m/s on paths/road, 3.5 on turf, no greens.
export const SPECS: Record<VehicleKind, VehicleSpec> = {
  truck: { kind: "truck", name: "Ranch Pickup", wheelbase: 3.7, track: 1.75, length: 5.9, width: 2.1, mass: 2600, accel: 3.0, brake: 7, reverseMax: 6, steerLockDeg: 35, drag: 0.35, seatHeight: 1.5,
    maxSpeed: { road: 22, gravel: 12, path: 10, turf: 8, green: 4, water: 2, pasture: 8, native: 7 } },
  cart: { kind: "cart", name: "Golf Cart", wheelbase: 1.65, track: 1.0, length: 2.4, width: 1.2, mass: 450, accel: 2.2, brake: 5, reverseMax: 3, steerLockDeg: 38, drag: 0.5, seatHeight: 0.9,
    maxSpeed: { road: 7, gravel: 7, path: 7, turf: 3.5, green: 1.2, water: 1, pasture: 3.5, native: 3 } },
};
export const ENTER_RADIUS = 3;
/** lateral grip (1/s): how fast the direction of travel follows the body heading on each surface */
export const GRIP: Record<Ground, number> = { road: 14, path: 11, green: 7, turf: 6.5, pasture: 5, native: 4.2, gravel: 4.6, water: 2 };

export interface DriveInput { throttle: number; brake: number; steer: number; handbrake?: boolean }
export interface GroundProbe { height(e: number, n: number): number; ground(e: number, n: number): Ground }
export class Vehicle {
  e: number; n: number; y: number; heading: number; // heading deg true
  speed = 0; steer = 0; pitch = 0; roll = 0; vy = 0;
  occupied = false; skin: "ranch" | "cyber" = "ranch";
  surface: Ground = "road";
  bumped = false;
  /** direction of travel (deg) - lags the body heading on loose surfaces (gravel drift / slide) */
  velHeading = 0;
  /** visual suspension: body pitch (+ nose up) / roll (+ right side down) from accel / braking / cornering, rad */
  bodyPitch = 0; bodyRoll = 0; private bpV = 0; private brV = 0;
  braking = false; throttleAmt = 0; slip = 0; accelLong = 0; latAccel = 0;
  /** 0..1 dust / gravel spray amount for particles + tire crunch audio */
  dust = 0;
  constructor(readonly id: string, readonly spec: VehicleSpec, e: number, n: number, heading: number, probe?: GroundProbe) {
    this.e = e; this.n = n; this.heading = heading; this.velHeading = heading;
    this.y = probe ? probe.height(e, n) : 0;
    if (probe) this.settle(probe, 1);
  }
  private speedPrev = 0;
  get kind(): VehicleKind { return this.spec.kind; }
  forward(): [number, number] { return [Math.sin(this.heading * DEG), Math.cos(this.heading * DEG)]; }
  right(): [number, number] { return [Math.cos(this.heading * DEG), -Math.sin(this.heading * DEG)]; }
  /** max speed on the current surface (carts are bumped off greens) */
  cap(g: Ground): number { return this.spec.maxSpeed[g]; }
  step(inp: DriveInput, dt: number, probe: GroundProbe): void {
    const s = this.spec;
    this.surface = probe.ground(this.e, this.n);
    const cap = this.cap(this.surface);
    // longitudinal
    const thr = Math.max(-1, Math.min(1, inp.throttle));
    if (inp.brake > 0 && this.speed > 0.2) this.speed = Math.max(0, this.speed - s.brake * inp.brake * dt);
    else if (inp.brake > 0) this.speed = Math.max(-s.reverseMax, this.speed - s.accel * 0.7 * inp.brake * dt);
    if (thr > 0) this.speed += s.accel * thr * dt * (this.speed < 0 ? 2.2 : 1);
    if (thr === 0 && inp.brake === 0) this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), (s.drag + 0.02 * Math.abs(this.speed)) * dt);
    if (inp.handbrake) this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), s.brake * 1.2 * dt);
    // grade: gravity along the slope (weak; engines win on the real Stock Farm grades)
    const [fe, fn] = this.forward();
    const ahead = probe.height(this.e + fe * s.wheelbase * 0.5, this.n + fn * s.wheelbase * 0.5);
    const behind = probe.height(this.e - fe * s.wheelbase * 0.5, this.n - fn * s.wheelbase * 0.5);
    const grade = (ahead - behind) / s.wheelbase;
    this.speed -= 9.81 * Math.sin(Math.atan(grade)) * 0.25 * dt;
    // surface cap: ease down instead of a hard wall (off-road = reduced grip)
    if (this.speed > cap) this.speed = Math.max(cap, this.speed - (s.brake * 0.6) * dt);
    if (this.speed < -Math.min(cap, s.reverseMax)) this.speed = -Math.min(cap, s.reverseMax);
    this.bumped = this.kind === "cart" && this.surface === "green" && Math.abs(this.speed) > 0.1;
    // steering: speed-sensitive lock, smoothed
    const lock = s.steerLockDeg * (1 / (1 + Math.abs(this.speed) / 11));
    const target = Math.max(-1, Math.min(1, inp.steer)) * lock;
    const rate = 120 * dt;
    this.steer += Math.max(-rate, Math.min(rate, target - this.steer));
    // kinematic bicycle
    const v0 = this.speedPrev;
    const yawRate = (this.speed / s.wheelbase) * Math.tan(this.steer * DEG); // rad/s
    this.heading = (this.heading + (yawRate / DEG) * dt + 360) % 360;
    // surface grip: the direction of travel chases the body heading (crisp on asphalt, a little drift on gravel / turf)
    const grip = GRIP[this.surface] * (inp.handbrake ? 0.35 : 1);
    let dv = ((this.heading - this.velHeading + 540) % 360) - 180;
    this.velHeading = (this.velHeading + dv * Math.min(1, grip * dt) + 360) % 360;
    dv = ((this.heading - this.velHeading + 540) % 360) - 180;
    this.slip = Math.abs(this.speed) > 0.5 ? dv : 0;
    const vh = this.velHeading * DEG;
    this.e += Math.sin(vh) * this.speed * dt; this.n += Math.cos(vh) * this.speed * dt;
    // visual suspension dynamics: squat / dive on accel / braking, body roll in turns (critically damped springs)
    this.accelLong = dt > 0 ? (this.speed - v0) / dt : 0;
    this.latAccel = this.speed * yawRate;
    const k = this.kind === "truck" ? 1 : 0.6;
    const tp = Math.max(-0.07, Math.min(0.07, this.accelLong * 0.011 * k)), tr = Math.max(-0.09, Math.min(0.09, this.latAccel * 0.012 * k));
    this.bpV += ((tp - this.bodyPitch) * 90 - this.bpV * 13) * dt; this.bodyPitch += this.bpV * dt;
    this.brV += ((tr - this.bodyRoll) * 80 - this.brV * 12) * dt; this.bodyRoll += this.brV * dt;
    this.braking = (inp.brake > 0 && this.speed > 0.2) || !!inp.handbrake;
    this.throttleAmt = Math.max(0, thr);
    const loose = this.surface === "gravel" || this.surface === "native" || this.surface === "pasture" ? 1 : this.surface === "turf" ? 0.35 : 0.08;
    this.dust = Math.min(1, (Math.abs(this.speed) / 12) * loose + Math.abs(this.slip) / 25);
    this.speedPrev = this.speed;
    this.settle(probe, dt);
  }
  /** four-wheel terrain contact: body height, pitch and roll from the DEM under each wheel, with a damped spring */
  settle(probe: GroundProbe, dt: number): void {
    const s = this.spec, [fe, fn] = this.forward(), [re, rn] = this.right();
    const hb = s.wheelbase / 2, ht = s.track / 2;
    const w = (a: number, b: number) => probe.height(this.e + fe * a + re * b, this.n + fn * a + rn * b);
    const fl = w(hb, -ht), fr = w(hb, ht), bl = w(-hb, -ht), br = w(-hb, ht);
    const target = (fl + fr + bl + br) / 4;
    const tp = Math.atan2((fl + fr) / 2 - (bl + br) / 2, s.wheelbase);
    const tr = Math.atan2((fl + bl) / 2 - (fr + br) / 2, s.track);
    const k = Math.min(1, dt * 12);
    if (dt >= 1) { this.y = target; this.pitch = tp; this.roll = tr; this.vy = 0; this.velHeading = this.heading; this.bodyPitch = this.bodyRoll = this.bpV = this.brV = 0; return; }
    // spring-damper on height (the body floats over bumps, never sinks under the ground)
    const acc = (target - this.y) * 160 - this.vy * 22;
    this.vy += acc * dt; this.y += this.vy * dt;
    if (this.y < target - 0.05) { this.y = target - 0.05; this.vy = Math.max(0, this.vy); }
    this.pitch += (tp - this.pitch) * k; this.roll += (tr - this.roll) * k;
  }
  /** driver's door side (left) exit point */
  exitPoint(): [number, number] {
    const [re, rn] = this.right(), off = this.spec.width / 2 + 0.9;
    return [this.e - re * off, this.n - rn * off];
  }
  /** distance from a walker to the vehicle body (oriented box) */
  distanceTo(e: number, n: number): number {
    const [fe, fn] = this.forward(), [re, rn] = this.right();
    const de = e - this.e, dn = n - this.n;
    const a = Math.abs(de * fe + dn * fn) - this.spec.length / 2, b = Math.abs(de * re + dn * rn) - this.spec.width / 2;
    return Math.hypot(Math.max(0, a), Math.max(0, b));
  }
  canEnter(e: number, n: number): boolean { return !this.occupied && this.distanceTo(e, n) <= ENTER_RADIUS; }
  get mph(): number { return Math.abs(this.speed) * 2.23694; }
}
/** nearest enterable vehicle, if any */
export function nearestVehicle(list: Vehicle[], e: number, n: number): Vehicle | null {
  let best: Vehicle | null = null, bd = Infinity;
  for (const v of list) { if (!v.canEnter(e, n)) continue; const d = v.distanceTo(e, n); if (d < bd) { bd = d; best = v; } }
  return best;
}

// ---------------- on-foot controller ----------------
export const WALK = { walk: 1.6, jog: 4.0, sprint: 6.5, swim: 1.3, turnRate: 540 };
export interface FootInput { fwd: number; side: number; sprint: boolean; walk: boolean; camHeading: number }
export class Walker {
  e: number; n: number; y: number; heading: number; speed = 0; swimming = false; phase = 0;
  constructor(e: number, n: number, heading: number, y = 0) { this.e = e; this.n = n; this.heading = heading; this.y = y; }
  step(inp: FootInput, dt: number, height: (e: number, n: number) => number, water?: (e: number, n: number) => number | null, blocked?: (e: number, n: number) => boolean): void {
    const mag = Math.min(1, Math.hypot(inp.fwd, inp.side));
    const target = this.swimming ? WALK.swim : inp.walk ? WALK.walk : inp.sprint ? WALK.sprint : WALK.jog;
    this.speed += ((mag > 0.05 ? target * mag : 0) - this.speed) * Math.min(1, dt * 8);
    if (mag > 0.05) {
      // camera-relative movement (GTA style): stick forward = away from the camera
      const ch = inp.camHeading * DEG;
      const fe = Math.sin(ch), fn = Math.cos(ch), re = Math.cos(ch), rn = -Math.sin(ch);
      const de = fe * inp.fwd + re * inp.side, dn = fn * inp.fwd + rn * inp.side;
      const want = (Math.atan2(de, dn) / DEG + 360) % 360;
      let d = ((want - this.heading + 540) % 360) - 180;
      const r = WALK.turnRate * dt;
      d = Math.max(-r, Math.min(r, d));
      this.heading = (this.heading + d + 360) % 360;
    }
    const h = this.heading * DEG;
    const ne = this.e + Math.sin(h) * this.speed * dt, nn = this.n + Math.cos(h) * this.speed * dt;
    if (!blocked || !blocked(ne, nn)) { this.e = ne; this.n = nn; }
    else this.speed *= 0.3;
    const g = height(this.e, this.n);
    const w = water ? water(this.e, this.n) : null;
    this.swimming = w !== null && w > g + 0.9;
    this.y = this.swimming ? w! - 1.25 : g;
    this.phase += this.speed * dt * 1.6;
  }
}
