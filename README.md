# Stock Farm Club · 18 Holes — Wii-style 3D golf

Live: https://z4jkddnmg5-ux.github.io/stock-farm-golf-game/  (`?hole=5` starts on any hole)

A real-time Three.js golf game on all 18 real holes (Front 9 + Back 9, par 72, Hamilton, Montana), with the VR app's photoreal look.

## Real data (scripts/extract-course.py)
- `public/holes/hole-{n}.json` per hole, loaded on demand (next hole prefetched); `public/course-manifest.json` (par, stroke index, Copper/Gold/Silver card yards).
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

## 18 holes
- Pick a Hole: intro button, HUD hole title or the Holes button opens a 1-18 grid (Front 9 / Back 9, par + yardage for the chosen tee, current + finished holes highlighted); a tap loads that hole immediately with full GPU disposal.
- 18-hole scorecard with Out / In / Tot subtotals; 3 mulligans per nine; Restart Hole / Front 9 / Back 9 / Full 18.

## Native Montana vegetation + greens (src/vegetation.ts, scripts/build-veg-atlas.py)
- 2048 px botanical alpha-cutout atlas (Big Sagebrush x2, bitterbrush / serviceberry scrub, Idaho fescue), colour-bled, mipmapped, max anisotropy.
- Volumetric star-tuft instancing (3-4 intersecting cards), dome normals, contact AO + litter decals, slope-aware snapping to the 3DEP ground, translucent backlight, wind sway, chunked culling + distance LOD.
- Ecological placement from the real surface map; nothing on fairways, greens, tees, bunkers, cart paths or water.
- Greens: light bentgrass tone, view-dependent double-cut stripes, micro-blade grain, lidar undulation shading, 0.2 m signed-distance collar / apron, chamfered cup + white liner, red/white checkered flag, dappled pine shadows, black pyramid tee markers.

## Graphics (5 passes on top of the real data)
1. Light & atmosphere: bright Montana daylight sun + sky fill, soft VSM shadows, physically-motivated sky (deep zenith blue, Belt of Venus, cirrus wisps, dithered), aerial-perspective haze with height falloff shared by sky and every material so the real Bitterroot/Sapphire DEM melts into cool purple-blue distance; rippled reflective ponds; snow on the real peaks above ~2150 m.
2. Ground craft from the real surface map: mowing stripes along the line of play, crosscut greens and darker collars, blonde fescue wisps, bright bunkers with sun/shade faces and crisp turf lips; textured cup; burgundy Stock Farm flag (readable both sides) streaming with the live wind.
3. Pines: lit/shaded crown normals, colour families, natural lean, wind sway, pine-straw contact shadows; rustic dark tee markers with brass rings at the real tees; flush 200/150/100 yd plates on the mapped centerline (fairway only).
4. Ball & shots: dimpled clear-coat ball, screen-stable tracer fading near the camera, apex dot + carry ring, divot/landing/sand/water-spray effects with ripples; calmer Stimp 11 bead grid that highlights the ball-to-cup corridor.
5. Camera & HUD: address camera searches nearby spots for the clearest real sight line to the landing zone (trees never move); Cinzel type, lighter HUD scrim, brass-edged glass chips.

`node scripts/shots.mjs <base> <prefix> m-tee-1,d-putt-5,...` captures quick visual-QA frames.

## Putting (src/putting.ts, src/putt-dots.ts)
- **Break read:** a dotted line (soft white fading to brass, flat on the lidar green) is the game's own roll at the planned pace along your aim, with the real slopes and cup. Setting in the side bar (Read: Full / Partial / Off, default Partial = the first 65 % of the roll), stored in localStorage as `sf-putt-preview`. While the meter climbs the dots follow it (re-run ~12 times a second), and the ball takes exactly the roll the dots draw for the pace you release at.
- **Green speed:** Stimp 11 (USGA Stimpmeter test measures 11.0 ft on a level patch); rolling resistance is constant, so the ball breaks late as it slows.
- **Meter in feet:** the putt meter is linear in feet of flat-green pace; the scale is set per putt (10-100 ft in 5 ft steps) so the caddie's pace sits mid-bar. A Stimp / slope strip under the HUD chips reads uphill / downhill and side slope along the line.
- **Cup:** Holmes-style capture (dead centre drops up to ~1.6 m/s; an edge hit only if nearly stopped), deterministic lip-outs that bend toward the cup, animated drop with a ring pulse and sound.

## Shot tracer & instant replay
- `src/tracer.ts`: one fixed-size screen-space-width ribbon (Line2-style, shader-expanded, near-plane clipped): warm-white core, brass halo, soft tail; full shots only; stays until the next strike. Buffers are allocated once (~58 KB), a point is written per ~0.9 m, nothing allocates per frame and a resting trail uploads nothing.
- `src/replay.ts` (rules, prefs, `StateGuard`), `src/replay-ui.ts` + `replay.css` (Replay button, tap-to-skip layer, slow-mo chip, Settings sheet). A replay re-runs the real swing + flight + straight-behind camera on the recorded `ShotResult`; the borrowed game state is saved and restored, so strokes, score, lie, ball and golfer cannot change.
- Auto replay (Settings, `sf-replay-auto`, default on): holed full shots (eagles or better, aces) and approaches inside 3 ft from more than 100 yds. Slow-mo at impact: `sf-replay-slowmo` (default off).
- QA: `REPLAY=1 AUTO=1 node scripts/tracer-qa.mjs <h1d|par3|range>` under `flock /tmp/stockfarm-browser.lock`.

## Scripts
- `npm run dev` / `npm run build` / `npm test`
- `node scripts/verify18.mjs http://localhost:4317/stock-farm-golf-game/` (after `npx vite preview --port 4317`): tee views, tee shots, mulligan, restart, full 9-hole round, scorecard; screenshots in tmp-verify/
- `scripts/deploy-pages.sh` builds and force-pushes dist/ to gh-pages
- Re-extract: `/workspace/golf-app-design/prerender/pyenv/bin/python scripts/extract-course.py`; pine atlas: `scripts/render-tree-cards.py` (Blender) + `scripts/build-pine-atlas.py`

## Controls
Drag / ←→ to aim · tap the club card (or C) to change club · SWING / Space: tap 1 start, tap 2 power, tap 3 accuracy (putter: 2 taps) · Green / Map camera peeks · Mulligan (M) · Restart · mute.
