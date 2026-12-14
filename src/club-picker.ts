// Club picker: tap the club button to open the whole bag and pick a club in one tap (instead of cycling).
// Pure state logic (ClubPickerState, bagFor, numberKeyIndex) is DOM-free so it can be unit tested;
// ClubPicker builds its own DOM + styles at runtime so index.html / style.css stay untouched.
import "./club-picker.css";

export type PickerGameMode = "round" | "range" | "putting";
export interface BagClub { id: string; name: string; carryYd: number }

/** The clubs the player may pick here: the same set the club cycle uses (driver only from the tee, putter only in 18-hole play, nothing on the putting green). */
export function bagFor<T extends { id: string }>(clubs: readonly T[], gameMode: PickerGameMode, lie: string): T[] {
  if (gameMode === "putting") return [];
  return clubs.filter((c) => (c.id !== "D" || lie === "tee") && (c.id !== "P" || gameMode === "round"));
}

/** Number keys 1-9 pick the 1st-9th club in the bag, 0 picks the 10th; -1 when the key isn't a digit. */
export function numberKeyIndex(code: string): number {
  const m = /^(?:Digit|Numpad)([0-9])$/.exec(code);
  if (!m) return -1;
  const n = +m[1]!;
  return n === 0 ? 9 : n - 1;
}

export interface PickerContext { mode: string; gameMode: PickerGameMode; overlay: boolean }

export class ClubPickerState {
  open = false;
  /** opens only while addressing the ball in the range or 18-hole play, with no menu/card on top */
  canOpen(c: PickerContext): boolean { return c.mode === "aim" && c.gameMode !== "putting" && !c.overlay; }
  tryOpen(c: PickerContext): boolean {
    if (this.open || !this.canOpen(c)) return false;
    this.open = true;
    return true;
  }
  /** returns true if it was open */
  close(): boolean { const was = this.open; this.open = false; return was; }
  /** pick a club: only while open and only a club in the current bag; closes the picker */
  select(id: string, bag: readonly { id: string }[]): string | null {
    if (!this.open || !bag.some((c) => c.id === id)) return null;
    this.open = false;
    return id;
  }
  /** a swing (button or Space) may only start while the picker is closed */
  swingAllowed(): boolean { return !this.open; }
}

export interface ClubPickerHost {
  context(): PickerContext;
  bag(): BagClub[];
  current(): string;
  /** the club the game would choose for this shot, or null when the game doesn't pick one (range) */
  recommended(): string | null;
  apply(id: string): void;
  tick(): void;
  unlock(): void;
}

export class ClubPicker {
  readonly state = new ClubPickerState();
  private layer: HTMLDivElement;
  private panel: HTMLDivElement;
  private list: HTMLDivElement;
  private sub: HTMLElement;
  private btn: HTMLButtonElement;

  constructor(private host: ClubPickerHost) {
    const app = document.getElementById("app")!;
    this.btn = document.getElementById("club") as HTMLButtonElement;
    this.layer = document.createElement("div");
    this.layer.id = "club-picker"; this.layer.className = "hide";
    this.layer.innerHTML = "<div class='cp-panel' role='dialog' aria-modal='true' aria-label='Choose a club'>"
      + "<header class='cp-head'><div><div class='cp-kicker'>Stock Farm Club</div><div class='cp-title'>Choose a Club</div></div>"
      + "<button class='cp-close' type='button' aria-label='Close'>&#10005;</button></header>"
      + "<div class='cp-rule'><i></i></div><div class='cp-sub'></div><div class='cp-list'></div>"
      + "<footer class='cp-legend'><span><b class='cur'></b>In hand</span><span><b class='rec'></b>Suggested</span></footer></div>";
    this.panel = this.layer.querySelector(".cp-panel") as HTMLDivElement;
    this.list = this.layer.querySelector(".cp-list") as HTMLDivElement;
    this.sub = this.layer.querySelector(".cp-sub") as HTMLElement;
    app.appendChild(this.layer);

    this.btn.setAttribute("aria-haspopup", "dialog");
    this.btn.setAttribute("aria-expanded", "false");
    this.btn.addEventListener("click", () => { this.host.unlock(); this.open(); });

    // the layer swallows every pointer event so nothing underneath (swing, aim drag, side buttons) hears it
    for (const t of ["pointerdown", "pointerup", "pointermove", "touchstart", "touchend"]) this.layer.addEventListener(t, (e) => { e.stopPropagation(); }, { passive: true });
    this.layer.addEventListener("click", (e) => {
      e.stopPropagation();
      const t = e.target as HTMLElement;
      if (t === this.layer || t.closest(".cp-close")) { this.close(); return; }
      const row = t.closest<HTMLElement>(".cp-club");
      if (row) this.pick(row.dataset.club!);
    });

    // capture phase: while open, keys belong to the picker and never reach the swing / menu handlers
    window.addEventListener("keydown", (e) => {
      if (!this.state.open) {
        const i = numberKeyIndex(e.code);
        if (i < 0 || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
        const c = this.host.context();
        if (!this.state.canOpen(c)) return;
        const club = this.host.bag()[i];
        if (!club) return;
        e.preventDefault();
        if (club.id !== this.host.current()) { this.host.tick(); this.host.apply(club.id); }
        return;
      }
      if (e.code === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); this.close(); return; }
      if (e.code === "KeyC" || e.code === "ArrowUp" || e.code === "ArrowDown") {
        // existing cycle keys keep working while the picker is open: let the game handle them, then refresh the highlight
        setTimeout(() => this.refresh(), 0);
        return;
      }
      const i = numberKeyIndex(e.code);
      if (i >= 0) {
        e.preventDefault(); e.stopImmediatePropagation();
        const club = this.host.bag()[i];
        if (club) this.pick(club.id);
        return;
      }
      if (e.code === "Tab") return;
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
    // if the game leaves the address state while the picker is open (menu, hole change), close it
    window.setInterval(() => { if (this.state.open && !this.state.canOpen(this.host.context())) this.close(); }, 250);
  }

  get isOpen(): boolean { return this.state.open; }

  open(): boolean {
    if (!this.state.tryOpen(this.host.context())) return false;
    const bag = this.host.bag();
    if (!bag.length) { this.state.close(); return false; }
    this.host.tick();
    this.render();
    this.layer.classList.remove("hide");
    this.btn.setAttribute("aria-expanded", "true");
    document.body.classList.add("club-picker-open");
    const cur = this.list.querySelector<HTMLElement>(".cp-club.cur");
    cur?.focus({ preventScroll: true });
    return true;
  }

  close(): void {
    if (!this.state.close()) return;
    this.layer.classList.add("hide");
    this.btn.setAttribute("aria-expanded", "false");
    document.body.classList.remove("club-picker-open");
    if (this.panel.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }

  private pick(id: string): void {
    const sel = this.state.select(id, this.host.bag());
    if (!sel) return;
    this.layer.classList.add("hide");
    this.btn.setAttribute("aria-expanded", "false");
    document.body.classList.remove("club-picker-open");
    if (this.panel.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    if (sel !== this.host.current()) { this.host.tick(); this.host.apply(sel); }
  }

  private refresh(): void { if (this.state.open) this.render(); }

  private render(): void {
    const bag = this.host.bag(), cur = this.host.current(), rec = this.host.recommended();
    const c = this.host.context();
    this.sub.textContent = rec ? "Pick any club from the bag" : c.gameMode === "range" ? "Driving range" : "";
    this.list.innerHTML = bag.map((b, i) => {
      const key = i < 9 ? String(i + 1) : i === 9 ? "0" : "";
      const cls = "cp-club" + (b.id === cur ? " cur" : "") + (b.id === rec ? " rec" : "");
      const dist = b.id === "P" ? "On the green" : b.carryYd + " yds";
      return "<button type='button' class='" + cls + "' data-club='" + b.id + "' aria-pressed='" + (b.id === cur) + "'>"
        + "<span class='cp-key'>" + key + "</span><span class='cp-name'>" + b.name + "</span><span class='cp-yd'>" + dist + "</span>"
        + (b.id === rec ? "<span class='cp-tag'>Suggested</span>" : "") + "</button>";
    }).join("");
    this.list.dataset.n = String(bag.length);
    (this.layer.querySelector(".cp-legend span:nth-child(2)") as HTMLElement).style.display = rec ? "" : "none";
  }
}
