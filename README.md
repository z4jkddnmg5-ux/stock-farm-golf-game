# Stock Farm Club · Hole 1 — Wii-style 3D golf

Live: https://z4jkddnmg5-ux.github.io/stock-farm-golf-game/

A real-time Three.js golf game on the real Hole 1 (Par 4, Hamilton, Montana).

## Real data (scripts/extract-hole1.py -> public/hole1-data.json)
- Terrain: USGS 3DEP lidar / QL2 bare-earth DEM (0.5 m core + 1 m corridor), 2 m game grid; 10 m mid ring; 50 m USGS DEM for the Bitterroot and Sapphire ranges.
- Surfaces (tee, fairway, rough, fescue, bunker, green, fringe, cart path, water): OpenStreetMap course polygons + NAIP turf masks from the prerender pipeline.
- Green: 0.5 m lidar moving-least-squares green surface + mapped green outline; Stimp 11.
- Trees: 3DEP lidar canopy trees (positions + heights).
- Tees: mapped Copper (420), Gold (375, default), Silver (350) tee positions; pin from the course mapping.
- Frame: Gold tee at the origin, hole plays toward -Z (three.js x = right, y = up).

## Scripts
- `npm run dev` / `npm run build` / `npm test`
- `node scripts/verify.mjs http://localhost:4317/stock-farm-golf-game/` (after `npx vite preview --port 4317`) saves screenshots to tmp-verify/
- `scripts/deploy-pages.sh` builds and force-pushes dist/ to gh-pages
- Re-extract data: `/workspace/golf-app-design/prerender/pyenv/bin/python scripts/extract-hole1.py`

## Controls
Drag / ←→ to aim · tap the club card (or C) to change club · SWING / Space: tap 1 start, tap 2 power, tap 3 accuracy (putter: 2 taps) · Green / Map camera peeks · mute toggle.
