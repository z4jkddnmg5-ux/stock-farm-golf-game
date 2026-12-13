/** reject if the promise has not settled within ms (a Draco worker whose wasm failed to load never answers, so GLTFLoader.loadAsync hangs forever) */
export function deadline<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error(label + " timed out after " + ms + " ms")), ms);
    p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
  });
}
