// Procedural canvas textures for the open world + clubhouse interior (browser only).
import * as THREE from "three";

function rng(seed: number): () => number { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const cache = new Map<string, THREE.CanvasTexture>();
function make(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D, r: () => number) => void, repeat: [number, number] = [1, 1], srgb = true): THREE.CanvasTexture {
  const hit = cache.get(key);
  if (hit) return hit;
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const g = cv.getContext("2d")!;
  draw(g, rng(key.length * 7919 + w));
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.set(key, t);
  return t;
}
function noise(g: CanvasRenderingContext2D, r: () => number, w: number, h: number, n: number, a: number, light = false): void {
  for (let i = 0; i < n; i++) { const v = light ? 255 : 0; g.fillStyle = "rgba(" + v + "," + v + "," + v + "," + (r() * a).toFixed(3) + ")"; g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2); }
}
export function asphaltTex(): THREE.CanvasTexture {
  return make("asphalt", 256, 256, (g, r) => { g.fillStyle = "#4a4845"; g.fillRect(0, 0, 256, 256); noise(g, r, 256, 256, 9000, 0.25); noise(g, r, 256, 256, 3000, 0.18, true); });
}
export function gravelTex(): THREE.CanvasTexture {
  return make("gravel", 256, 256, (g, r) => {
    g.fillStyle = "#9c8c72"; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 5000; i++) { const c = 110 + r() * 90; g.fillStyle = "rgb(" + (c + 12) + "," + (c + 4) + "," + (c - 14) + ")"; g.beginPath(); g.arc(r() * 256, r() * 256, 0.6 + r() * 1.8, 0, 7); g.fill(); }
    // wheel tracks
    g.fillStyle = "rgba(70,60,48,0.18)"; g.fillRect(52, 0, 34, 256); g.fillRect(170, 0, 34, 256);
  });
}
export function concreteTex(): THREE.CanvasTexture {
  return make("concrete", 128, 128, (g, r) => { g.fillStyle = "#cfc6b4"; g.fillRect(0, 0, 128, 128); noise(g, r, 128, 128, 2500, 0.12); g.fillStyle = "rgba(90,80,70,0.35)"; g.fillRect(0, 0, 128, 1.5); });
}
export function logWallTex(): THREE.CanvasTexture {
  return make("logwall", 512, 512, (g, r) => {
    const rows = 8, hRow = 512 / rows;
    g.fillStyle = "#ece6d6"; g.fillRect(0, 0, 512, 512); // chinking
    for (let i = 0; i < rows; i++) {
      const y = i * hRow + 5, hh = hRow - 10;
      const grd = g.createLinearGradient(0, y, 0, y + hh);
      grd.addColorStop(0, "#5c3a1f"); grd.addColorStop(0.25, "#9a6a3e"); grd.addColorStop(0.55, "#a8794a"); grd.addColorStop(1, "#4a2d17");
      g.fillStyle = grd; g.beginPath(); g.roundRect(0, y, 512, hh, 14); g.fill();
      for (let k = 0; k < 40; k++) { g.strokeStyle = "rgba(50,28,12," + (0.15 + r() * 0.25) + ")"; g.lineWidth = 0.6 + r(); g.beginPath(); const yy = y + 4 + r() * (hh - 8); g.moveTo(r() * 512, yy); g.lineTo(r() * 512, yy + (r() - 0.5) * 3); g.stroke(); }
      for (let k = 0; k < 6; k++) { g.fillStyle = "rgba(255,230,190,0.08)"; g.fillRect(r() * 512, y + r() * hh, 30 + r() * 60, 3); } // adze facets
    }
  });
}
/** hand-hewn log skin for cylinders: u wraps the log, v runs its length, so grain is vertical in canvas space */
export function logSkinTex(): THREE.CanvasTexture {
  const c = document.createElement("canvas"); c.width = 256; c.height = 512;
  const g = c.getContext("2d")!;
  g.fillStyle = "#a06a3c"; g.fillRect(0, 0, 256, 512);
  let s = 11; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < 140; i++) { const x = r() * 256, w = 1 + r() * 3; g.fillStyle = r() < 0.5 ? "rgba(70,40,20," + (0.12 + r() * 0.2) + ")" : "rgba(214,160,104," + (0.1 + r() * 0.18) + ")"; g.fillRect(x, 0, w, 512); }
  for (let i = 0; i < 26; i++) { const x = r() * 256, y = r() * 512, h = 30 + r() * 90; g.fillStyle = "rgba(60,34,16,0.22)"; g.fillRect(x, y, 6 + r() * 10, h); } // draw-knife facets
  for (let i = 0; i < 5; i++) { const x = r() * 256, y = r() * 512; const gr = g.createRadialGradient(x, y, 1, x, y, 9); gr.addColorStop(0, "rgba(50,28,12,0.8)"); gr.addColorStop(1, "rgba(50,28,12,0)"); g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, 7, 11, 0, 0, Math.PI * 2); g.fill(); }
  const tx = new THREE.CanvasTexture(c); tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 8;
  return tx;
}
export function stoneTex(): THREE.CanvasTexture {
  return make("stone", 512, 512, (g, r) => {
    g.fillStyle = "#4a4640"; g.fillRect(0, 0, 512, 512);
    let y = 0;
    while (y < 512) {
      const hh = 18 + r() * 26; let x = -r() * 40;
      while (x < 512) {
        const ww = 40 + r() * 90, c = 95 + r() * 70, t = r() * 25;
        g.fillStyle = "rgb(" + (c + t) + "," + (c + t * 0.6 - 4) + "," + (c - 10) + ")";
        g.beginPath(); g.roundRect(x + 2, y + 2, ww - 4, hh - 4, 6); g.fill();
        g.fillStyle = "rgba(255,255,255,0.08)"; g.fillRect(x + 4, y + 3, ww - 10, 3);
        x += ww;
      }
      y += hh;
    }
    noise(g, r, 512, 512, 6000, 0.15);
  });
}
export function plankTex(): THREE.CanvasTexture {
  return make("plank", 512, 512, (g, r) => {
    const n = 8, w = 512 / n;
    for (let i = 0; i < n; i++) {
      let y = -r() * 300;
      while (y < 512) {
        const L = 180 + r() * 260, c = 95 + r() * 40;
        g.fillStyle = "rgb(" + (c + 40) + "," + (c + 6) + "," + (c - 30) + ")"; g.fillRect(i * w, y, w, L);
        for (let k = 0; k < 14; k++) { g.strokeStyle = "rgba(60,30,10," + (0.12 + r() * 0.2) + ")"; g.beginPath(); const xx = i * w + 3 + r() * (w - 6); g.moveTo(xx, y); g.bezierCurveTo(xx + 4, y + L / 3, xx - 4, y + L * 0.6, xx + (r() - 0.5) * 4, y + L); g.stroke(); }
        g.fillStyle = "rgba(20,10,4,0.7)"; g.fillRect(i * w, y, w, 2);
        y += L;
      }
      g.fillStyle = "rgba(20,10,4,0.75)"; g.fillRect(i * w, 0, 2, 512);
    }
  });
}
export function timberCeilingTex(): THREE.CanvasTexture {
  return make("timberceil", 512, 512, (g, r) => {
    const n = 10, w = 512 / n;
    for (let i = 0; i < n; i++) {
      const c = 120 + r() * 40;
      g.fillStyle = "rgb(" + (c + 30) + "," + (c - 5) + "," + (c - 45) + ")"; g.fillRect(i * w, 0, w, 512);
      for (let k = 0; k < 10; k++) { g.strokeStyle = "rgba(70,40,15,0.25)"; g.beginPath(); const xx = i * w + r() * w; g.moveTo(xx, 0); g.lineTo(xx + (r() - 0.5) * 6, 512); g.stroke(); }
      g.fillStyle = "rgba(30,15,5,0.6)"; g.fillRect(i * w, 0, 2, 512);
    }
  });
}
export function basketweaveTex(): THREE.CanvasTexture {
  return make("basket", 256, 256, (g) => {
    g.fillStyle = "#f2efe6"; g.fillRect(0, 0, 256, 256);
    const s = 32;
    for (let y = 0; y < 256; y += s) for (let x = 0; x < 256; x += s) {
      const hor = ((x + y) / s) % 2 === 0;
      g.fillStyle = "#f4f1ea";
      for (let k = 0; k < 2; k++) { if (hor) g.fillRect(x + 1, y + 1 + k * 16, s - 2, 14); else g.fillRect(x + 1 + k * 16, y + 1, 14, s - 2); }
      g.fillStyle = "#141414"; g.fillRect(x + s - 5, y + s - 5, 8, 8);
      g.strokeStyle = "#bdb6a8"; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, s - 1, s - 1);
    }
  });
}
export function hammeredCopperTex(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const map = make("copper", 256, 256, (g, r) => {
    g.fillStyle = "#b5653a"; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 700; i++) { const x = r() * 256, y = r() * 256, rr = 4 + r() * 8; const gr = g.createRadialGradient(x - 2, y - 2, 0, x, y, rr); gr.addColorStop(0, "rgba(255,190,140,0.35)"); gr.addColorStop(1, "rgba(80,30,10,0.12)"); g.fillStyle = gr; g.beginPath(); g.arc(x, y, rr, 0, 7); g.fill(); }
  });
  const bump = make("copperbump", 256, 256, (g, r) => {
    g.fillStyle = "#808080"; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 700; i++) { const x = r() * 256, y = r() * 256, rr = 4 + r() * 8; const gr = g.createRadialGradient(x, y, 0, x, y, rr); gr.addColorStop(0, "#3a3a3a"); gr.addColorStop(1, "#909090"); g.fillStyle = gr; g.beginPath(); g.arc(x, y, rr, 0, 7); g.fill(); }
  }, [1, 1], false);
  return { map, bump };
}
export function leatherTex(base = "#c08a2e"): THREE.CanvasTexture {
  return make("leather" + base, 128, 128, (g, r) => { g.fillStyle = base; g.fillRect(0, 0, 128, 128); noise(g, r, 128, 128, 2200, 0.14); noise(g, r, 128, 128, 800, 0.08, true); });
}
export function tuftedTex(): THREE.CanvasTexture {
  return make("tufted", 256, 256, (g) => {
    g.fillStyle = "#8a5a2b"; g.fillRect(0, 0, 256, 256);
    const s = 64;
    for (let y = -s; y < 256 + s; y += s / 2) for (let x = ((y / (s / 2)) % 2 ? s / 2 : 0) - s; x < 256 + s; x += s) {
      const gr = g.createRadialGradient(x, y, 2, x, y, s * 0.55); gr.addColorStop(0, "#4e2e12"); gr.addColorStop(0.18, "#9c6a36"); gr.addColorStop(0.7, "#a87440"); gr.addColorStop(1, "#7a4c22");
      g.fillStyle = gr; g.beginPath(); g.moveTo(x, y - s / 2); g.lineTo(x + s / 2, y); g.lineTo(x, y + s / 2); g.lineTo(x - s / 2, y); g.fill();
      g.fillStyle = "#2a160a"; g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill();
    }
  });
}
export function courtTex(): THREE.CanvasTexture {
  // 36 x 18 m footprint: maroon surround, green court 23.77 x 10.97 m with white lines (doubles + singles + service)
  return make("court", 1024, 512, (g) => {
    const W = 1024, H = 512, sx = W / 36, sy = H / 18;
    g.fillStyle = "#7a2e2a"; g.fillRect(0, 0, W, H);
    const cx = W / 2, cy = H / 2, L = 23.77 * sx, Wd = 10.97 * sy;
    g.fillStyle = "#2f6b48"; g.fillRect(cx - L / 2 - 1.2 * sx, cy - Wd / 2 - 1.0 * sy, L + 2.4 * sx, Wd + 2.0 * sy);
    g.strokeStyle = "#f6f3ea"; g.lineWidth = 4;
    g.strokeRect(cx - L / 2, cy - Wd / 2, L, Wd);
    const sw = 8.23 * sy; g.beginPath(); g.moveTo(cx - L / 2, cy - sw / 2); g.lineTo(cx + L / 2, cy - sw / 2); g.moveTo(cx - L / 2, cy + sw / 2); g.lineTo(cx + L / 2, cy + sw / 2);
    const sl = 6.4 * sx; g.moveTo(cx - sl, cy - sw / 2); g.lineTo(cx - sl, cy + sw / 2); g.moveTo(cx + sl, cy - sw / 2); g.lineTo(cx + sl, cy + sw / 2);
    g.moveTo(cx - sl, cy); g.lineTo(cx + sl, cy); g.moveTo(cx - L / 2, cy); g.lineTo(cx - L / 2 + 10, cy); g.moveTo(cx + L / 2, cy); g.lineTo(cx + L / 2 - 10, cy); g.stroke();
  }, [1, 1]);
}
export function stripeTex(): THREE.CanvasTexture {
  return make("stripes", 64, 64, (g) => { g.fillStyle = "rgba(255,255,255,0.10)"; g.fillRect(0, 0, 32, 64); g.fillStyle = "rgba(0,30,0,0.10)"; g.fillRect(32, 0, 32, 64); }, [1, 1], true);
}
export function signTex(lines: string[], w = 512, h = 256, bg = "#10231a", fg = "#e6c77f"): THREE.CanvasTexture {
  return make("sign:" + lines.join("|") + bg, w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(10, 10, w - 20, h - 20);
    g.fillStyle = fg; g.textAlign = "center"; g.textBaseline = "middle";
    lines.forEach((l, i) => { const fs = i === 0 ? h / (lines.length + 1.4) : h / (lines.length + 3); g.font = "700 " + Math.round(fs) + "px Cinzel, Georgia, serif"; g.fillText(l, w / 2, (h / (lines.length + 1)) * (i + 1)); });
  });
}
export function windowTex(): THREE.CanvasTexture {
  return make("window", 256, 256, (g) => {
    const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, "#cfe6ff"); gr.addColorStop(0.55, "#fff4d8"); gr.addColorStop(0.8, "#9fbf7a"); gr.addColorStop(1, "#5d7a42");
    g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    g.fillStyle = "#2a1a0e"; for (let i = 0; i <= 4; i++) { g.fillRect(i * 64 - 4, 0, 8, 256); g.fillRect(0, i * 64 - 4, 256, 8); }
  });
}
export function waterTex(): THREE.CanvasTexture {
  return make("water", 256, 256, (g, r) => {
    g.fillStyle = "#3f8fb0"; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 260; i++) { g.strokeStyle = "rgba(255,255,255," + (0.05 + r() * 0.12) + ")"; g.lineWidth = 1 + r() * 2; g.beginPath(); const x = r() * 256, y = r() * 256; g.moveTo(x, y); g.bezierCurveTo(x + 10, y - 6, x + 20, y + 6, x + 34, y); g.stroke(); }
  }, [1, 1]);
}
export function poolTileTex(): THREE.CanvasTexture {
  return make("pooltile", 128, 128, (g) => { g.fillStyle = "#5fb7d6"; g.fillRect(0, 0, 128, 128); g.strokeStyle = "rgba(255,255,255,0.35)"; for (let i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(i * 16, 0); g.lineTo(i * 16, 128); g.moveTo(0, i * 16); g.lineTo(128, i * 16); g.stroke(); } });
}
export function sidingTex(color = "#6b4a2e"): THREE.CanvasTexture {
  return make("siding" + color, 256, 256, (g, r) => {
    g.fillStyle = color; g.fillRect(0, 0, 256, 256);
    for (let x = 0; x < 256; x += 16) { g.fillStyle = "rgba(0,0,0,0.35)"; g.fillRect(x, 0, 2, 256); g.fillStyle = "rgba(255,255,255,0.05)"; g.fillRect(x + 3, 0, 4, 256); }
    noise(g, r, 256, 256, 3000, 0.12);
  });
}
export function roofTex(): THREE.CanvasTexture {
  return make("roof", 256, 256, (g) => { g.fillStyle = "#3a3d40"; g.fillRect(0, 0, 256, 256); for (let x = 0; x < 256; x += 16) { g.fillStyle = "#55595d"; g.fillRect(x, 0, 2, 256); g.fillStyle = "#2b2d30"; g.fillRect(x + 2, 0, 2, 256); } });
}
