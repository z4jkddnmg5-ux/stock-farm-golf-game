// DOM for the hole 8 eagle cam: brass / Cinzel caption, "Tap to skip", and the dark layer for the cuts (styled in flyover.css).
import "./flyover.css";
export class EagleCamUi {
  private layer: HTMLDivElement; private cap: HTMLDivElement; private fade: HTMLDivElement; private hint: HTMLDivElement;
  private active = false; private lf = -1; private lc = -1;
  constructor(private onSkip: () => void) {
    const app = document.getElementById("app")!;
    this.layer = document.createElement("div"); this.layer.id = "ecam-ui"; this.layer.className = "hide";
    this.layer.innerHTML = "<div class='ecam-cap'><div class='fly-club'>Stock Farm Club</div><div class='ecam-title'>Resident Bald Eagles</div><div class='fly-rule'><i></i></div><div class='fly-meta'><span>Hole 8</span><i>·</i><span>The Cottonwood</span></div></div><div class='fly-hint'>Tap to skip</div>";
    this.cap = this.layer.querySelector(".ecam-cap") as HTMLDivElement; this.hint = this.layer.querySelector(".fly-hint") as HTMLDivElement;
    this.fade = document.createElement("div"); this.fade.className = "ecam-fade"; this.layer.appendChild(this.fade);
    this.layer.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); if (this.active) this.onSkip(); });
    app.appendChild(this.layer);
    window.addEventListener("keydown", (e) => {
      if (!this.active) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.code === "Space" || e.code === "Enter" || e.code === "NumpadEnter" || e.code === "Escape") this.onSkip();
    }, true);
  }
  show(): void { this.active = true; this.lf = this.lc = -1; this.layer.style.pointerEvents = ""; this.layer.classList.remove("hide"); this.hint.classList.add("gone"); this.frame(0, 0, false); }
  frame(fade: number, cap: number, onEagles: boolean): void {
    const f = Math.round(fade * 200) / 200, c = Math.round(cap * 200) / 200;
    if (f !== this.lf) { this.lf = f; this.fade.style.opacity = String(f); }
    if (c !== this.lc) { this.lc = c; this.cap.style.opacity = String(c); }
    this.hint.classList.toggle("gone", !onEagles);
    document.getElementById("app")!.classList.toggle("flying", onEagles);
  }
  /** cut back to the game: taps go to the game again while the dark layer fades */
  handOff(): void { this.active = false; this.layer.style.pointerEvents = "none"; this.hint.classList.add("gone"); document.getElementById("app")!.classList.remove("flying"); }
  hide(): void { this.handOff(); this.frame(0, 0, false); this.layer.classList.add("hide"); }
  get playing(): boolean { return this.active; }
}
