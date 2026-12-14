// DOM for the hole flyover: the title card (hole, par, yardage), "Tap to skip" and the dip-to-dark layer for the hand-off.
// Built at runtime so index.html stays untouched; styled in flyover.css (dark pine, brass, copper, Cinzel).
import "./flyover.css";

export class FlyoverUi {
  private layer: HTMLDivElement;
  private card: HTMLDivElement;
  private hint: HTMLDivElement;
  private fade: HTMLDivElement;
  private active = false;
  private lastFade = -1; private lastCard = -1;

  constructor(private onSkip: () => void) {
    const app = document.getElementById("app")!;
    this.layer = document.createElement("div");
    this.layer.id = "fly-ui"; this.layer.className = "hide";
    this.layer.innerHTML = "<div class='fly-card'><div class='fly-club'>Stock Farm Club</div><div class='fly-hole'>Hole <b></b></div><div class='fly-rule'><i></i></div><div class='fly-meta'></div></div><div class='fly-hint'>Tap to skip</div>";
    this.card = this.layer.querySelector(".fly-card") as HTMLDivElement;
    this.hint = this.layer.querySelector(".fly-hint") as HTMLDivElement;
    this.fade = document.createElement("div"); this.fade.id = "fly-fade";
    this.layer.appendChild(this.fade);
    this.layer.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); if (this.active) this.onSkip(); });
    app.appendChild(this.layer);
    // while the flyover plays, Space / Enter / Escape skip it and nothing else hears a key
    window.addEventListener("keydown", (e) => {
      if (!this.active) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.code === "Space" || e.code === "Enter" || e.code === "NumpadEnter" || e.code === "Escape") this.onSkip();
    }, true);
  }
  /** start: HUD hidden, title card filled in, layer takes taps */
  show(hole: number, par: number, yards: number, tee: string): void {
    (this.card.querySelector(".fly-hole b") as HTMLElement).textContent = String(hole);
    (this.card.querySelector(".fly-meta") as HTMLElement).innerHTML = "<span>Par " + par + "</span><i>·</i><span>" + yards + " Yards</span><i>·</i><span>" + tee + " Tees</span>";
    this.active = true; this.lastFade = this.lastCard = -1;
    this.layer.style.pointerEvents = "";
    this.layer.classList.remove("hide");
    this.hint.classList.remove("gone");
    document.getElementById("app")!.classList.add("flying");
    this.frame(0, 0);
  }
  /** per frame: dark layer + title card opacity (only touches the DOM when a value changes) */
  frame(fade: number, card: number): void {
    const f = Math.round(fade * 200) / 200, c = Math.round(card * 200) / 200;
    if (f !== this.lastFade) { this.lastFade = f; this.fade.style.opacity = String(f); }
    if (c !== this.lastCard) { this.lastCard = c; this.card.style.opacity = String(c); this.card.style.setProperty("--fly-y", ((1 - c) * 10).toFixed(1) + "px"); }
  }
  /** the view has cut to the tee camera: HUD back, taps go to the game again; the dark layer keeps fading out on its own frames */
  handOff(): void {
    this.active = false;
    this.layer.style.pointerEvents = "none"; // taps reach the game while the dark layer fades away
    this.hint.classList.add("gone");
    document.getElementById("app")!.classList.remove("flying");
  }
  /** fully done (or aborted): everything off */
  hide(): void {
    this.handOff();
    this.frame(0, 0);
    this.layer.classList.add("hide");
  }
  get playing(): boolean { return this.active; }
}
