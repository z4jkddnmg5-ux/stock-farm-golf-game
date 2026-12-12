#!/usr/bin/env python3
"""Pack the photoreal ponderosa impostor cards (rendered by render-tree-cards.py from the CC0 Poly Haven pines the VR renders use)
into public/tex/pines.webp. Per-hole NAIP / shared imagery is baked by extract-front9.py.
Run with /workspace/golf-app-design/prerender/pyenv/bin/python scripts/build-pine-atlas.py
"""
import os
import numpy as np, cv2
from PIL import Image

# ---------- pine impostor atlas ----------
cards = [Image.open(f"tmp-verify/cards/pine_{v}.png").convert("RGBA") for v in "abc"]
atlas = Image.new("RGBA", (1536, 1024), (0, 0, 0, 0))
for i, c in enumerate(cards): atlas.alpha_composite(c, (i * 512, 0))
# bleed colour into transparent texels so mipmaps don't halo
a = np.asarray(atlas).astype(np.float32); al = a[..., 3:] / 255
col = a[..., :3] * al; blur_c = cv2.GaussianBlur(col, (0, 0), 6); blur_a = cv2.GaussianBlur(al, (0, 0), 6)
fill = blur_c / np.maximum(blur_a, 1e-4)[..., None]
a[..., :3] = np.where(al > 0.02, a[..., :3], fill)
atlas = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA").resize((1152, 768), Image.LANCZOS)
atlas.save("public/tex/pines.webp", quality=82, method=6)
print("public/tex/pines.webp", os.path.getsize("public/tex/pines.webp") // 1024, "KB")
