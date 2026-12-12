# Stock Farm Club · Front 9 — Wii-style 3D golf

Live: https://z4jkddnmg5-ux.github.io/stock-farm-golf-game/  (`?hole=5` starts on any hole)

A real-time Three.js golf game on the real Front 9 (Holes 1–9, par 36, Hamilton, Montana), with the VR app's photoreal look.

## Real data (scripts/extract-front9.py)
- `public/holes/hole-{n}.json` per hole, loaded on demand (next hole prefetched); `public/front9-manifest.json` (par, stroke index, Copper/Gold/Silver card yards).
- Terrain: USGS 3DEP bare-earth course raster (2 m, cm precision; cross-checked against the 0.5 m lidar greens and the 10 m 3DEP grid at every pin), 2 m game grid per hole.
- Surfaces (tee, fairway, rough, fescue, bunker, green, fringe, cart path, water): OpenStreetMap course polygons + NAIP turf masks.
- Greens: 0.5 m lidar green surfaces + mapped outlines (VR app), Stimp 11. Pins from the course mapping.
- Trees: 3DEP lidar canopy trees, course-wide.
- Tees: mapped tee boxes matched to the MSGA/USGA card yardages; Gold is the default all round.
- Imagery: `public/tex/hole{n}-naip.jpg` USDA NAIP ortho per hole aligned to the physics surface map, VR photoreal green blended in.
  Shared by every hole: `holes/course-shared.json` (10 m surroundings + 300 m Bitterroot/Sapphire backdrop, north-up), `tex/mid.jpg`, `tex/backdrop.jpg`, `tex/pines.webp`.
- Frame per hole: Gold tee at the origin, hole plays toward -Z (three.js x = right, y = up). Shared grids are placed via each hole's E/N frame.

## Round
- Hole picker (tap the hole title), Next Hole / Replay Hole / Scorecard after each hole, classic 9-hole scorecard (score, to-par, putts, fairways, GIR) with Play Front 9 Again.
- 3 mulligans per round (replay the last shot from the exact pre-shot spot, penalties undone). Restart This Hole (keeps earlier holes + mulligans) or Restart Front 9 (back to Hole 1, 3/3 mulligans).
- Per-hole GPU resources are disposed on every hole change; shared imagery stays cached.

## Scripts
- `npm run dev` / `npm run build` / `npm test`
- `node scripts/verify-front9.mjs http://localhost:4317/stock-farm-golf-game/` (after `npx vite preview --port 4317`): tee views, tee shots, mulligan, restart, full 9-hole round, scorecard; screenshots in tmp-verify/
- `scripts/deploy-pages.sh` builds and force-pushes dist/ to gh-pages
- Re-extract: `/workspace/golf-app-design/prerender/pyenv/bin/python scripts/extract-front9.py`; pine atlas: `scripts/render-tree-cards.py` (Blender) + `scripts/build-pine-atlas.py`

## Controls
Drag / ←→ to aim · tap the club card (or C) to change club · SWING / Space: tap 1 start, tap 2 power, tap 3 accuracy (putter: 2 taps) · Green / Map camera peeks · Mulligan (M) · Restart · mute.
