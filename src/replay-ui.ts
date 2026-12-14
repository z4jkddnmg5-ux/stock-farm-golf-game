// DOM for the instant replay: the small "Replay" button, the full-screen replay layer (tap anywhere to skip, slow-mo chip, fade) and the Settings sheet.
// Built at runtime so index.html stays untouched; styled in replay.css (dark pine, brass, copper, Cinzel).
import "./replay.css";
import { loadReplayPrefs, saveReplayPrefs, type ReplayPrefs } from "./replay";
import { loadFlyoverPref, saveFlyoverPref } from "./flyover";

export interface ReplayHandlers { onReplay(): void; onSkip(): void }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string }, html = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props as Record<string, unknown>;
  if (cls) e.className = String(cls);
  Object.assign(e, rest);
  if (html) e.innerHTML = html;
  return e;
}

export class ReplayUi {
  prefs: ReplayPrefs = loadReplayPrefs();
  private btn: HTMLButtonElement;
  private layer: HTMLDivElement;
  private fade: HTMLDivElement;
  private slow: HTMLButtonElement;
  private settings: HTMLElement;
  private autoSw: HTMLButtonElement;
  private slowSw: HTMLButtonElement;
  private flySw: HTMLButtonElement;
  flyover = loadFlyoverPref();
  private btnShown = false;
  private active = false;

  constructor(private h: ReplayHandlers) {
    const app = document.getElementById("app")!;
    this.btn = el("button", { id: "btn-replay", class: "hide", type: "button", ariaLabel: "Replay the last shot" },
      "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M4 12a8 8 0 1 0 2.6-5.9' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round'/><path d='M4 3.6V8h4.4' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/><path d='M10.4 9.2v5.6l4.6-2.8z' fill='currentColor'/></svg><span>Replay</span>");
    this.btn.addEventListener("click", (e) => { e.stopPropagation(); this.h.onReplay(); });
    this.btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.layer = el("div", { id: "replay-ui", class: "hide" },
      "<div class='rp-badge'><i></i><b>Instant Replay</b></div><div class='rp-hint'>Tap to skip</div>");
    this.slow = el("button", { id: "rp-slow", type: "button", class: "rp-slow" }, "<span class='rp-dot'></span>Slow-mo");
    this.slow.addEventListener("click", (e) => { e.stopPropagation(); this.setSlowmo(!this.prefs.slowmo); });
    this.slow.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.layer.appendChild(this.slow);
    this.layer.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); if (this.active) this.h.onSkip(); });
    this.fade = el("div", { id: "replay-fade" });
    this.settings = el("section", { id: "settings", class: "overlay hide" },
      "<div class='card'><div class='crest'>SF</div><h1>Settings</h1><p class='sub'>Stock Farm Club</p>" +
      "<div class='st-row'><div><b>Auto replay</b><small>After a holed shot, an eagle or better, or an approach inside 3 ft from over 100 yds</small></div><button id='sw-auto' class='sw' role='switch' type='button'><i></i></button></div>" +
      "<div class='st-row'><div><b>Slow motion</b><small>Slow the strike and the first moments of flight in a replay</small></div><button id='sw-slow' class='sw' role='switch' type='button'><i></i></button></div>" +
      "<div class='st-row'><div><b>Hole flyovers</b><small>A short fly-in over each hole before the tee shot, once per hole in a round</small></div><button id='sw-fly' class='sw' role='switch' type='button'><i></i></button></div>" +
      "<div class='row2 one'><button id='settings-close' class='ghost'>Close</button></div></div>");
    app.append(this.btn, this.layer, this.fade, this.settings);
    this.autoSw = this.settings.querySelector("#sw-auto") as HTMLButtonElement;
    this.slowSw = this.settings.querySelector("#sw-slow") as HTMLButtonElement;
    this.autoSw.addEventListener("click", () => { this.prefs.auto = !this.prefs.auto; this.persist(); });
    this.slowSw.addEventListener("click", () => this.setSlowmo(!this.prefs.slowmo));
    this.flySw = this.settings.querySelector("#sw-fly") as HTMLButtonElement;
    this.flySw.addEventListener("click", () => { this.flyover = !this.flyover; saveFlyoverPref(this.flyover); this.sync(); });
    this.settings.querySelector("#settings-close")!.addEventListener("click", () => this.closeSettings());
    this.settings.addEventListener("pointerdown", (e) => e.stopPropagation());
    // Settings link in the main menu, beside About
    const about = document.getElementById("open-about");
    if (about && !document.getElementById("open-settings")) {
      const b = el("button", { id: "open-settings", class: "link", type: "button" }, "Settings");
      b.addEventListener("click", () => this.openSettings());
      about.parentElement!.insertBefore(b, about);
      about.insertAdjacentText("beforebegin", " ");
    }
    // keys: while a replay plays, Space / Enter / Escape skip it and nothing else hears them
    window.addEventListener("keydown", (e) => {
      if (!this.active) return;
      if (e.code === "Space" || e.code === "Enter" || e.code === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); this.h.onSkip(); }
      else if (e.code === "KeyS") { e.preventDefault(); e.stopImmediatePropagation(); this.setSlowmo(!this.prefs.slowmo); }
      else e.stopImmediatePropagation();
    }, true);
    this.sync();
  }
  private persist(): void { saveReplayPrefs(this.prefs); this.sync(); }
  private setSlowmo(on: boolean): void { this.prefs.slowmo = on; this.persist(); }
  private sync(): void {
    for (const [b, v] of [[this.autoSw, this.prefs.auto], [this.slowSw, this.prefs.slowmo], [this.flySw, this.flyover]] as const) { b.classList.toggle("on", v); b.setAttribute("aria-checked", String(v)); }
    this.slow.classList.toggle("on", this.prefs.slowmo);
    this.slow.setAttribute("aria-pressed", String(this.prefs.slowmo));
  }
  private introWasOpen = false;
  openSettings(): void { this.sync(); const intro = document.getElementById("intro"); this.introWasOpen = !!intro && !intro.classList.contains("hide"); intro?.classList.add("hide"); this.settings.classList.remove("hide"); }
  /** the range shot card sits where the Replay button lives: lift the button above it while the card shows */
  setAboveCard(on: boolean, h: number): void { this.btn.style.bottom = on ? `calc(${Math.round(h) + 144}px + env(safe-area-inset-bottom, 0px))` : ""; }
  closeSettings(): void { this.settings.classList.add("hide"); if (this.introWasOpen) document.getElementById("intro")?.classList.remove("hide"); this.introWasOpen = false; }
  get settingsOpen(): boolean { return !this.settings.classList.contains("hide"); }

  /** the Replay button: shown only when the game says so and no overlay covers the screen */
  showButton(v: boolean): void {
    if (v === this.btnShown) return;
    this.btnShown = v; this.btn.classList.toggle("hide", !v);
  }
  get buttonShown(): boolean { return this.btnShown; }
  /** true while any menu / card overlay is on screen */
  overlayOpen(): boolean { return !!document.querySelector("#app > .overlay:not(.hide)"); }

  setActive(v: boolean): void {
    this.active = v;
    this.layer.classList.toggle("hide", !v);
    document.getElementById("app")!.classList.toggle("replaying", v);
    if (v) this.btn.classList.add("hide"); else this.btn.classList.toggle("hide", !this.btnShown);
  }
  /** snap to black with no transition (the start of a replay), then flash(false) fades it away */
  cut(): void { this.fade.style.transition = "none"; this.fade.classList.add("on"); void this.fade.offsetWidth; this.fade.style.transition = ""; }
  /** dip to dark for the cut into / out of a replay */
  flash(on: boolean): void { this.fade.classList.toggle("on", on); }
}
