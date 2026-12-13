// Cache-busting for the unhashed open-world assets (GitHub Pages serves them with a 10 min max-age, so a returning visitor
// with an older cached script could otherwise pair it with newer world.json / .glb / texture files, or the reverse).
declare const __BUILD_ID__: string;
export const BUILD_ID: string = typeof __BUILD_ID__ === "string" ? __BUILD_ID__ : "dev";
export function bust(url: string): string { return url + (url.includes("?") ? "&" : "?") + "v=" + BUILD_ID; }
/** resolve with the promise's value, or with `fallback` if it neither settles nor throws within ms (never hang a loading screen) */
export function within<T>(p: Promise<T>, ms: number, fallback: T, label = ""): Promise<T> {
  return new Promise<T>((res) => {
    const t = setTimeout(() => { if (label) console.warn("[open world] " + label + " timed out after " + ms + " ms, continuing"); res(fallback); }, ms);
    p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); if (label) console.warn("[open world] " + label + " failed, continuing", e); res(fallback); });
  });
}
/** reject if the promise has not settled within ms (a Draco worker whose wasm failed to load never answers, so GLTFLoader.loadAsync hangs forever) */
export function deadline<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error(label + " timed out after " + ms + " ms")), ms);
    p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
  });
}
