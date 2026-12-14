// The loading card: a brass progress bar under the Stock Farm crest. Pure DOM helpers, no game state.
// Progress only ever moves forward within one loading session, and the bar eases (CSS), so it never jumps back.
export interface LoadingEls { root: HTMLElement; fill: HTMLElement | null; msg: HTMLElement | null; bar: HTMLElement | null }

let max = 0;
const els = (): LoadingEls => {
  const root = document.getElementById("loading")!;
  return { root, fill: document.getElementById("ld-fill"), msg: document.getElementById("ld-msg"), bar: root.querySelector(".ld-bar") };
};

/** start a loading session at `p` (0..1) with a message */
export function showLoading(message: string, p = 0.04): void {
  const e = els();
  max = 0;
  e.root.classList.remove("hide", "err");
  setLoading(message, p);
}
/** update the message and (monotonic) progress; p undefined leaves the bar alone */
export function setLoading(message: string, p?: number): void {
  const e = els();
  if (e.msg) e.msg.textContent = message;
  if (p === undefined) return;
  max = Math.max(max, Math.min(1, Math.max(0, p)));
  e.root.classList.add("started");
  if (e.fill) e.fill.style.transform = "scaleX(" + max.toFixed(3) + ")";
  if (e.bar) e.bar.setAttribute("aria-valuenow", String(Math.round(max * 100)));
}
export function failLoading(message: string): void {
  const e = els();
  e.root.classList.remove("hide"); e.root.classList.add("err");
  if (e.msg) e.msg.textContent = message; else e.root.textContent = message;
}
export function hideLoading(): void {
  setLoading("Ready", 1);
  els().root.classList.add("hide");
}
/** friendly line for a progress value while a hole builds */
export function stageMessage(p: number): string {
  return p < 0.34 ? "Surveying the terrain…" : p < 0.67 ? "Laying the turf…" : p < 0.95 ? "Planting the pines…" : "Raking the bunkers…";
}
/** poll a 0..1 progress source into the card (map 0..1 onto [from, to]); returns a stop function */
export function trackLoading(source: () => number, from: number, to: number, label?: string): () => void {
  const id = setInterval(() => { const p = source(); setLoading(label ?? stageMessage(p), from + (to - from) * p); }, 80);
  return () => clearInterval(id);
}
