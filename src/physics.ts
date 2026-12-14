// Golf ball physics: ballistic flight (drag, Magnus lift, spin curve, wind), terrain bounces, rolling on
// real slopes, tree collisions, penalties and cup capture. Pure functions so it is easy to unit-test.
import type { Surface, Tree, V3 } from "./course";

export interface CourseLike {
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number): V3;
  surfaceAt(x: number, z: number): Surface;
  inBounds(x: number, z: number): boolean;
  treesNear(x: number, z: number): Tree[];
  pin: V3;
}

export type ClubId = "D" | "3W" | "5W" | "4i" | "5i" | "6i" | "7i" | "8i" | "9i" | "PW" | "GW" | "SW" | "LW" | "P";
export interface Club { id: ClubId; name: string; carryYd: number; launchDeg: number; spinRpm: number; speed: number }
export const YD = 0.9144;
export const G = 9.81;
export const CUP_R = 0.054;
/** Dead-centre capture speed (m/s): a ball rolling faster than this over the middle of the cup skips across it (Holmes 1991 puts it at ~1.6 m/s). */
export const CAPTURE_SPEED = 1.63;
export const PUTT_MAX = 5.6; // m/s at 100 % (about 31 m on a Stimp-11 flat green)

const RHO = 1.09; // Hamilton MT sits ~1,250 m up: thinner air
const AREA = Math.PI * 0.02135 * 0.02135;
const MASS = 0.04593;
const KD0 = (0.5 * RHO * AREA) / MASS;
export const BITE_GREEN = 10000;
export const BITE_TURF = 18000;
const KL0 = (0.5 * RHO * AREA) / MASS;

/** A full 14-club bag. Stock carries are a strong amateur / club pro at sea level; launch + spin follow TrackMan tour-average
 *  windows (driver ~11 deg / 2,700 rpm ... lob wedge ~32 deg / 10,500 rpm). Ball speeds are calibrated so carries match. */
export const CLUBS: Club[] = [
  { id: "D", name: "Driver", carryYd: 265, launchDeg: 11.2, spinRpm: 2700, speed: 0 },
  { id: "3W", name: "3-Wood", carryYd: 238, launchDeg: 10.2, spinRpm: 3650, speed: 0 },
  { id: "5W", name: "5-Wood", carryYd: 222, launchDeg: 11.2, spinRpm: 4350, speed: 0 },
  { id: "4i", name: "4-Iron", carryYd: 205, launchDeg: 11.6, spinRpm: 4800, speed: 0 },
  { id: "5i", name: "5-Iron", carryYd: 193, launchDeg: 12.4, spinRpm: 5350, speed: 0 },
  { id: "6i", name: "6-Iron", carryYd: 181, launchDeg: 14.2, spinRpm: 6230, speed: 0 },
  { id: "7i", name: "7-Iron", carryYd: 169, launchDeg: 16.3, spinRpm: 7100, speed: 0 },
  { id: "8i", name: "8-Iron", carryYd: 157, launchDeg: 18.1, spinRpm: 8000, speed: 0 },
  { id: "9i", name: "9-Iron", carryYd: 144, launchDeg: 20.4, spinRpm: 8650, speed: 0 },
  { id: "PW", name: "PW", carryYd: 131, launchDeg: 24.2, spinRpm: 9300, speed: 0 },
  { id: "GW", name: "Gap Wedge", carryYd: 116, launchDeg: 26.5, spinRpm: 9700, speed: 0 },
  { id: "SW", name: "Sand Wedge", carryYd: 98, launchDeg: 29.5, spinRpm: 10100, speed: 0 },
  { id: "LW", name: "Lob Wedge", carryYd: 78, launchDeg: 32.5, spinRpm: 10500, speed: 0 },
  { id: "P", name: "Putter", carryYd: 0, launchDeg: 0, spinRpm: 0, speed: PUTT_MAX },
];
export const club = (id: ClubId): Club => CLUBS.find((c) => c.id === id)!;

export interface SurfaceProps { restitution: number; keep: number; mu: number; lieSpeed: number }
export function stimpMu(stimpFt: number): number {
  // a Stimpmeter releases the ball at 1.83 m/s; it rolls stimpFt feet on a flat green
  const d = stimpFt * 0.3048;
  return (1.83 * 1.83) / (2 * d) / G;
}
/** Green speed (Stimpmeter feet): the greens roll like a private club in the Mountain West, 10-11 ft */
export const GREEN_STIMP = 11;
export const SURF: Record<Surface, SurfaceProps> = {
  green: { restitution: 0.22, keep: 0.6, mu: stimpMu(GREEN_STIMP), lieSpeed: 1 },
  fringe: { restitution: 0.24, keep: 0.6, mu: 0.085, lieSpeed: 0.97 },
  fairway: { restitution: 0.3, keep: 0.62, mu: 0.2, lieSpeed: 1 },
  tee: { restitution: 0.3, keep: 0.62, mu: 0.2, lieSpeed: 1 },
  rough: { restitution: 0.16, keep: 0.42, mu: 0.48, lieSpeed: 0.86 },
  fescue: { restitution: 0.12, keep: 0.38, mu: 0.6, lieSpeed: 0.72 },
  native: { restitution: 0.16, keep: 0.45, mu: 0.45, lieSpeed: 0.8 },
  bunker: { restitution: 0.04, keep: 0.12, mu: 1.6, lieSpeed: 0.78 },
  cart: { restitution: 0.55, keep: 0.85, mu: 0.05, lieSpeed: 1 },
  water: { restitution: 0, keep: 0, mu: 9, lieSpeed: 0.5 },
};

export interface Wind { x: number; z: number } // m/s, world frame
export interface LaunchInput { club: ClubId; power: number; accuracy: number; yaw: number; wind: Wind; lie: Surface }
export type EventType = "land" | "bounce" | "tree" | "trunk" | "cup" | "lipout" | "water" | "ob" | "rest" | "bunker";
/** v = ball speed (m/s) at a cup / lip-out event, so the sound and the polish can scale with how hard it was hit */
export interface ShotEvent { t: number; type: EventType; surface?: Surface; p: V3; v?: number }
export interface ShotResult {
  path: { t: number; x: number; y: number; z: number }[];
  events: ShotEvent[];
  final: V3;
  finalSurface: Surface;
  holed: boolean;
  penalty: "water" | "ob" | null;
  carry: number;
  total: number;
  duration: number;
  /** launch monitor numbers */
  ballSpeed: number; launchDeg: number; spinRpm: number; apex: number; descentDeg: number;
  /** metres right (+) / left (-) of the aim line where the ball finished */
  offline: number;
}
export interface SimOptions { seed?: number; noTrees?: boolean; noCup?: boolean; maxTime?: number; stopAtLanding?: boolean }

/** Wind speed vs height above the launch point (log profile over mown turf, z0 = 3 cm), 1.0 at the 10 m reference height. */
export function windProfile(h: number): number {
  const z = Math.max(0.5, h + 1.5);
  return Math.max(0.35, Math.min(1.35, Math.log(z / 0.03) / Math.log(10 / 0.03)));
}
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
export function aimDir(yaw: number): V3 { return { x: Math.sin(yaw), y: 0, z: -Math.cos(yaw) }; }
export function yawTo(from: V3, to: V3): number { return Math.atan2(to.x - from.x, -(to.z - from.z)); }

/** Launch velocity + spin from the swing (power 0..1.05, accuracy -1..1, 0 = pure). */
export function launchState(input: LaunchInput) {
  const c = club(input.club);
  const lie = SURF[input.lie].lieSpeed * (input.club === "SW" && input.lie === "bunker" ? 1.12 : 1);
  const p = Math.max(0.05, input.power);
  const err = Math.max(-1, Math.min(1, input.accuracy));
  const yaw = input.yaw + err * 0.026 + (Math.abs(err) > 0.6 ? Math.sign(err) * 0.02 : 0);
  if (c.id === "P") {
    const d = aimDir(yaw);
    const s = c.speed * p;
    return { v: { x: d.x * s, y: 0, z: d.z * s }, spin: 0, tilt: 0, rolling: true };
  }
  const speed = c.speed * (0.25 + 0.75 * p) * lie * (p > 1 ? 1 : 1);
  const launch = ((c.launchDeg + (1 - p) * 6) * Math.PI) / 180;
  const d = aimDir(yaw);
  const tilt = -err * 0.42 * (1 + (Math.abs(err) > 0.6 ? 0.6 : 0)); // + = draw (left), early hit -> fade/slice
  const spin = c.spinRpm * (input.lie === "rough" || input.lie === "fescue" ? 0.55 : 1) * (0.6 + 0.4 * p);
  return {
    v: { x: d.x * Math.cos(launch) * speed, y: Math.sin(launch) * speed, z: d.z * Math.cos(launch) * speed },
    spin, tilt, rolling: false,
  };
}

export function simulateShot(course: CourseLike, start: V3, input: LaunchInput, opt: SimOptions = {}): ShotResult {
  const rand = rng(opt.seed ?? 7);
  const st = launchState(input);
  if (input.lie === "bunker" && !st.rolling) {
    // An explosion shot: the open face slides under the ball and the golfer sets up square to the lip face, so the ball comes out higher than the
    // club's fairway launch (+4 deg) and follows the slope it sits on (an upslope toward the target adds most of its angle). A well-struck sand
    // wedge therefore clears a normal greenside lip; only a face steeper than launch + ~18 deg still stops the ball.
    const dd = aimDir(input.yaw);
    let slope = 0;
    for (const d of [0.25, 0.5, 0.8, 1.2]) slope = Math.max(slope, Math.atan2(course.heightAt(start.x + dd.x * d, start.z + dd.z * d) - start.y, d));
    const extra = (4 + Math.min(18, (slope * 180 / Math.PI) * 0.9)) * Math.PI / 180;
    const hs = Math.hypot(st.v.x, st.v.z) || 1, sv0 = Math.hypot(st.v.x, st.v.y, st.v.z);
    const ang = Math.atan2(st.v.y, hs) + extra;
    st.v.x *= (Math.cos(ang) * sv0) / hs; st.v.z *= (Math.cos(ang) * sv0) / hs; st.v.y = Math.sin(ang) * sv0;
  }
  const dt = 1 / 240;
  const maxT = opt.maxTime ?? 40;
  const p = { ...start };
  const v = { ...st.v };
  let spin = st.spin;
  let rolling = st.rolling;
  let t = 0;
  let landed = rolling;
  let carry = 0;
  const events: ShotEvent[] = [];
  const path: ShotResult["path"] = [{ t: 0, ...p }];
  const hitTrees = new Set<Tree>();
  let holed = false;
  let penalty: ShotResult["penalty"] = null;
  let lastDry: V3 = { ...start };
  let nextSample = 1 / 60;
  let lipped = 0;
  let rimLock = false; // after a lip-out the ball must clear the cup edge before it can be caught again
  let apex = 0, descent = 0;
  const wind = input.wind;

  const rest = (surf: Surface) => { events.push({ t, type: "rest", surface: surf, p: { ...p } }); };
  const checkCup = (px: number, pz: number): boolean => {
    if (opt.noCup) return false;
    const pin = course.pin;
    const speed = Math.hypot(v.x, v.y, v.z);
    if (rimLock) {
      // a lipped ball that stalls on the rim has nothing left to roll away with: it drops
      if (Math.hypot(p.x - pin.x, p.z - pin.z) > CUP_R) { rimLock = false; return false; }
      if (speed > 0.25) return false;
    } else {
      // closest approach of this step's segment to the cup centre
      const sx = p.x - px, sz = p.z - pz;
      const l2 = sx * sx + sz * sz;
      let k = l2 > 0 ? ((pin.x - px) * sx + (pin.z - pz) * sz) / l2 : 0;
      k = Math.max(0, Math.min(1, k));
      const cx = px + sx * k, cz = pz + sz * k;
      const dist = Math.hypot(cx - pin.x, cz - pin.z);
      if (dist > CUP_R) return false;
      if (Math.abs(p.y - pin.y) >= 0.6) return false;
      // how far off the middle the ball's line runs (not where this step happens to start): 0 = dead centre, 1 = the very edge
      const vh = Math.hypot(v.x, v.z) || 1e-6;
      const b = Math.min(1, Math.abs((pin.x - cx) * (v.z / vh) - (pin.z - cz) * (v.x / vh)) / CUP_R);
      // Holmes-style capture: dead centre drops up to ~1.6 m/s, an edge hit only if it is nearly stopped
      if (speed >= CAPTURE_SPEED * (1 - 0.85 * b * b)) {
        // fast enough that the rim cannot hold it: it skips across (a firm putt over the middle, or anything above ~3.2 m/s), a slower miss clips the lip and bends round it
        if (speed > 3.2 || lipped >= 3 || b < 0.3) return false; // a firm putt over the middle just rolls across
        lipped++;
        rimLock = true;
        // deflection grows with how close to the edge it was and how slowly it was rolling; it always bends toward the cup centre
        const turn = (0.12 + 0.55 * b * b) * (1 + 1.2 * Math.max(0, 1 - speed / 1.2));
        const side = v.x * (pin.z - cz) - v.z * (pin.x - cx) >= 0 ? 1 : -1;
        const ang = side * Math.min(1.5, turn), c = Math.cos(ang), s = Math.sin(ang);
        const vx = v.x * c - v.z * s, vz = v.x * s + v.z * c;
        const keep = 0.86 - 0.2 * b;
        v.x = vx * keep; v.z = vz * keep;
        events.push({ t, type: "lipout", p: { ...p }, v: speed });
        return false;
      }
    }
    holed = true;
    events.push({ t, type: "cup", p: { ...p }, v: speed });
    // the ball falls a cup's depth: it carries what is left of its pace toward the middle while gravity takes it down
    const x0 = p.x, z0 = p.z, y0 = p.y, y1 = pin.y - 0.08, fall = Math.max(0.05, y0 - y1);
    const tf = Math.sqrt((2 * fall) / G);
    const n = Math.max(3, Math.ceil(tf * 60));
    for (let i = 1; i <= n; i++) {
      const u = i / n;
      const e = 1 - (1 - Math.min(1, u * 1.6)) ** 2;
      path.push({ t: t + tf * u, x: x0 + (pin.x - x0) * e, y: y0 - fall * u * u, z: z0 + (pin.z - z0) * e });
    }
    t += tf;
    p.x = pin.x; p.z = pin.z; p.y = y1;
    return true;
  };

  while (t < maxT) {
    t += dt;
    const px = p.x, pz = p.z;
    if (!rolling) {
      const wk = windProfile(p.y - start.y);
      const rx = v.x - wind.x * wk, ry = v.y, rz = v.z - wind.z * wk;
      const sp = Math.hypot(rx, ry, rz) || 1e-6;
      // spin axis: horizontal, perpendicular to travel, tilted for curve
      const hl = Math.hypot(v.x, v.z) || 1;
      const right = { x: -v.z / hl, y: 0, z: v.x / hl };
      const ax = { x: right.x * Math.cos(st.tilt), y: Math.sin(st.tilt), z: right.z * Math.cos(st.tilt) };
      // lift + drag from the spin ratio S = r*omega / v (Smits & Smith wind-tunnel fit): a tailwind lowers the airspeed but raises S
      const S = Math.min(0.6, (spin * 0.10472 * 0.02135) / sp);
      const cl = Math.min(0.4, 0.6 * Math.pow(Math.max(0.02, S), 0.4));
      const kd = KD0 * (0.24 + 0.18 * S);
      // Magnus: a = KL * |v| * (axis x v)
      const mx = ax.y * rz - ax.z * ry, my = ax.z * rx - ax.x * rz, mz = ax.x * ry - ax.y * rx;
      const kl = KL0 * cl * sp;
      v.x += (-kd * sp * rx + kl * mx) * dt;
      v.y += (-kd * sp * ry + kl * my - G) * dt;
      v.z += (-kd * sp * rz + kl * mz) * dt;
      spin *= 1 - dt / 9;
      p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
      if (!landed) apex = Math.max(apex, p.y - start.y);

      if (!course.inBounds(p.x, p.z)) {
        penalty = "ob"; events.push({ t, type: "ob", p: { ...p } }); break;
      }
      if (!opt.noTrees && p.y - course.heightAt(p.x, p.z) < 40) {
        for (const tr of course.treesNear(p.x, p.z)) {
          if (hitTrees.has(tr)) continue;
          const dh = Math.hypot(p.x - tr.x, p.z - tr.z);
          const yb = tr.y0 + tr.h * (tr.kind === 0 ? 0.32 : 0.25);
          const top = tr.y0 + tr.h;
          if (p.y < yb && p.y > tr.y0 && dh < 0.32) {
            hitTrees.add(tr);
            const nx = (p.x - tr.x) / (dh || 1), nz = (p.z - tr.z) / (dh || 1);
            const vn = v.x * nx + v.z * nz;
            v.x = (v.x - 2 * vn * nx) * 0.45; v.z = (v.z - 2 * vn * nz) * 0.45; v.y *= 0.5;
            events.push({ t, type: "trunk", p: { ...p } });
          } else if (p.y >= yb && p.y <= top) {
            const rr = tr.r * (tr.kind === 0 ? (top - p.y) / (top - yb) : Math.sqrt(Math.max(0, 1 - ((p.y - (yb + top) / 2) / ((top - yb) / 2)) ** 2)));
            if (dh < rr) {
              hitTrees.add(tr);
              const keep = 0.28 + rand() * 0.3;
              const ang = (rand() - 0.5) * 1.2;
              const c = Math.cos(ang), s = Math.sin(ang);
              const vx = v.x * c - v.z * s, vz = v.x * s + v.z * c;
              v.x = vx * keep; v.z = vz * keep; v.y = v.y * keep * 0.5 - rand() * 1.5;
              spin *= 0.3;
              events.push({ t, type: "tree", p: { ...p } });
            }
          }
        }
      }
      const gh = course.heightAt(p.x, p.z);
      if (p.y <= gh) {
        p.y = gh;
        const surf = course.surfaceAt(p.x, p.z);
        if (!landed) {
          landed = true; carry = Math.hypot(p.x - start.x, p.z - start.z);
          descent = (Math.atan2(-v.y, Math.hypot(v.x, v.z)) * 180) / Math.PI;
          events.push({ t, type: "land", surface: surf, p: { ...p } });
          if (opt.stopAtLanding) break;
        } else events.push({ t, type: "bounce", surface: surf, p: { ...p } });
        if (surf === "water") { penalty = "water"; events.push({ t, type: "water", p: { ...p } }); break; }
        if (surf === "bunker") events.push({ t, type: "bunker", p: { ...p } });
        if (checkCup(px, pz)) break;
        const n = course.normalAt(p.x, p.z);
        const vn = v.x * n.x + v.y * n.y + v.z * n.z;
        const sp = SURF[surf];
        // backspin bites on soft turf: wedges check up on the green
        // backspin + a steep descent kill the release: wedges stop near their pitch mark, a driver still chases on
        const vh = Math.hypot(v.x, v.z), steep = (-v.y / Math.max(1e-6, Math.hypot(vh, v.y))) ** 2; // sin^2 of the landing angle
        const soft = surf === "green" || surf === "fringe";
        const bite = soft ? spin / BITE_GREEN + 0.25 * steep : spin / BITE_TURF + 0.12 * steep;
        const keep = Math.max(soft ? 0.05 : 0.1, sp.keep - bite);
        const tx = v.x - vn * n.x, ty = v.y - vn * n.y, tz = v.z - vn * n.z;
        v.x = tx * keep - vn * n.x * sp.restitution;
        v.y = ty * keep - vn * n.y * sp.restitution;
        v.z = tz * keep - vn * n.z * sp.restitution;
        spin *= 0.5;
        const out = -vn * sp.restitution;
        if (out < 1.1) {
          rolling = true;
          // project onto the plane
          const vn2 = v.x * n.x + v.y * n.y + v.z * n.z;
          v.x -= vn2 * n.x; v.y -= vn2 * n.y; v.z -= vn2 * n.z;
        }
        p.y = gh + 0.001;
      }
    } else {
      const n = course.normalAt(p.x, p.z);
      const surf = course.surfaceAt(p.x, p.z);
      if (surf === "water") { penalty = "water"; events.push({ t, type: "water", p: { ...p } }); break; }
      const mu = SURF[surf].mu;
      // gravity along the slope
      const gx = G * n.y * n.x, gy = -G + G * n.y * n.y, gz = G * n.y * n.z;
      const sp = Math.hypot(v.x, v.y, v.z);
      const fr = mu * G * n.y;
      if (sp < 0.04) {
        const gt = Math.hypot(gx, gy, gz);
        // grass holds a resting ball on slopes a little steeper than rolling friction alone would (up to ~6 % on greens)
        if (gt <= Math.max(fr * 1.2, 0.55)) { v.x = v.y = v.z = 0; rest(surf); break; }
      }
      const inv = sp > 1e-6 ? 1 / sp : 0;
      // grass drag above putting pace: a fast-released full shot loses speed quicker than the Stimp-calibrated rolling friction alone
      const fr2 = fr + (sp > 6 ? 0.35 * (sp - 6) : 0);
      v.x += (gx - fr2 * v.x * inv) * dt;
      v.y += (gy - fr2 * v.y * inv) * dt;
      v.z += (gz - fr2 * v.z * inv) * dt;
      p.x += v.x * dt; p.z += v.z * dt;
      if (!course.inBounds(p.x, p.z)) { penalty = "ob"; events.push({ t, type: "ob", p: { ...p } }); break; }
      p.y = course.heightAt(p.x, p.z);
      const n2 = course.normalAt(p.x, p.z);
      const vn = v.x * n2.x + v.y * n2.y + v.z * n2.z;
      v.x -= vn * n2.x; v.y -= vn * n2.y; v.z -= vn * n2.z;
      if (checkCup(px, pz)) break;
      if (surf === "bunker") { v.x *= 0.9; v.z *= 0.9; }
    }
    const s = course.surfaceAt(p.x, p.z);
    if (s !== "water") lastDry = { ...p };
    if (t >= nextSample) { path.push({ t, x: p.x, y: p.y, z: p.z }); nextSample += 1 / 60; }
  }
  path.push({ t, x: p.x, y: p.y, z: p.z });
  let final = { ...p };
  if (penalty === "water") {
    // drop where the ball last crossed dry ground, two club-lengths back toward the tee
    const dx = start.x - lastDry.x, dz = start.z - lastDry.z, l = Math.hypot(dx, dz) || 1;
    final = { x: lastDry.x + (dx / l) * 2, y: 0, z: lastDry.z + (dz / l) * 2 };
    final.y = course.heightAt(final.x, final.z);
  } else if (penalty === "ob") final = { ...start };
  const finalSurface = penalty === "ob" ? course.surfaceAt(start.x, start.z) : course.surfaceAt(final.x, final.z);
  if (!landed) carry = Math.hypot(p.x - start.x, p.z - start.z);
  const sv = Math.hypot(st.v.x, st.v.y, st.v.z);
  const ad = aimDir(input.yaw);
  return {
    path, events, final, finalSurface, holed, penalty, carry, total: Math.hypot(p.x - start.x, p.z - start.z), duration: t,
    ballSpeed: sv, launchDeg: (Math.asin(Math.min(1, st.v.y / (sv || 1))) * 180) / Math.PI, spinRpm: st.spin, apex, descentDeg: descent,
    offline: (p.x - start.x) * -ad.z + (p.z - start.z) * ad.x,
  };
}

/** A flat fairway, used to calibrate club speeds so carries match the card. */
export const flatCourse: CourseLike = {
  heightAt: () => 0, normalAt: () => ({ x: 0, y: 1, z: 0 }), surfaceAt: () => "fairway",
  inBounds: () => true, treesNear: () => [], pin: { x: 0, y: 0, z: -5000 },
};
export function calibrateClubs(): void {
  for (const c of CLUBS) {
    if (c.id === "P") continue;
    let lo = 10, hi = 120;
    for (let i = 0; i < 40; i++) {
      c.speed = (lo + hi) / 2;
      const r = simulateShot(flatCourse, { x: 0, y: 0, z: 0 }, { club: c.id, power: 1, accuracy: 0, yaw: 0, wind: { x: 0, z: 0 }, lie: "tee" }, { stopAtLanding: true, noTrees: true });
      if (r.carry < c.carryYd * YD) lo = c.speed; else hi = c.speed;
    }
  }
}
calibrateClubs();

/** Plays-like distance (m): uphill plays longer, downhill shorter. */
export function playsLike(dist: number, elevDiff: number): number { return dist + elevDiff * 0.95; }

export function autoSelectClub(distM: number, lie: Surface, elevDiffM = 0): ClubId {
  if (lie === "green") return "P";
  if (lie === "fringe" && distM < 22) return "P";
  const pl = playsLike(distM, elevDiffM);
  const mult = SURF[lie].lieSpeed;
  const options = CLUBS.filter((c) => c.id !== "P" && (c.id !== "D" || lie === "tee"));
  if (lie === "bunker" && pl < 95) return "SW";
  // shortest club that reaches; full shots carry to ~ the pin with the roll-out finishing it
  const reach = [...options].reverse().find((c) => c.carryYd * YD * mult >= pl * 0.92);
  return (reach ?? options[0]!).id;
}

/** Bisection for the power that finishes nearest the pin straight along the aim line (no wind, no trees). */
export function recommendPower(course: CourseLike, ball: V3, clubId: ClubId, yaw: number, lie: Surface): number {
  const target = Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z) + (clubId === "P" ? 0.25 : 0);
  let lo = 0.05, hi = 1.0;
  const run = (pw: number) => simulateShot(course, ball, { club: clubId, power: pw, accuracy: 0, yaw, wind: { x: 0, z: 0 }, lie }, { noTrees: true, noCup: true, maxTime: 20 });
  const full = run(1);
  const along = (r: ShotResult) => (r.final.x - ball.x) * Math.sin(yaw) - (r.final.z - ball.z) * Math.cos(yaw);
  // full power only when it really is the longest shot on offer: from a lip-bound bunker lie a full swing can die at the face (a 0.3 m "carry"),
  // and the pin is then reachable with a softer one, so fall through to the search instead of recommending the failed full swing
  if (full.penalty === null && along(full) < target && along(full) > Math.min(3, target * 0.3)) return 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const r = run(mid);
    const d = r.penalty === "ob" ? 1e9 : along(r);
    if (d < target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** From a bunker the recommended club must be able to get out: if the auto-picked club would die at the lip face (a long iron off a steep fairway-bunker
 *  face), step up through the more lofted clubs (down to the sand wedge) to the first whose full swing carries clear of the lip. */
export function clearLipClub(course: CourseLike, ball: V3, clubId: ClubId, yaw: number, lie: Surface): ClubId {
  if (lie !== "bunker" || clubId === "P") return clubId;
  const dist = Math.hypot(course.pin.x - ball.x, course.pin.z - ball.z);
  const need = Math.min(8, dist * 0.4);
  const from = CLUBS.findIndex((c) => c.id === clubId), to = CLUBS.findIndex((c) => c.id === "SW");
  for (let i = Math.max(0, from); i <= to; i++) {
    const r = simulateShot(course, ball, { club: CLUBS[i]!.id, power: 1, accuracy: 0, yaw, wind: { x: 0, z: 0 }, lie }, { stopAtLanding: true, noTrees: true, noCup: true });
    if (r.carry >= need) return CLUBS[i]!.id;
  }
  return "SW";
}
