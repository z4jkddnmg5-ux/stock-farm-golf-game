#!/usr/bin/env bash
# Rebuild the hero PBR texture sets + hero .glb assets and Draco-compress the meshes (KHR_draco_mesh_compression).
set -euo pipefail
cd "$(dirname "$0")/.."
nice -n 10 python3 scripts/build-pbr.py
nice -n 10 python3 scripts/build-hero-pines.py
for f in public/models/foliage/*.glb; do
  npx -y @gltf-transform/cli@4 draco "$f" "$f.tmp.glb" --method edgebreaker --quantize-position 14 --quantize-normal 10 --quantize-texcoord 12 --quantize-color 8 >/dev/null
  mv "$f.tmp.glb" "$f"
done
du -ch public/models/foliage/*.glb public/textures/pbr/* | tail -1
