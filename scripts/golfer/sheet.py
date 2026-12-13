import sys, glob
from PIL import Image
d, clip, out = sys.argv[1], sys.argv[2], sys.argv[3]
views = sys.argv[4].split(",") if len(sys.argv) > 4 else ["face", "dtl"]
rows = [sorted(glob.glob(f"{d}/{clip}_*_{v}.png")) for v in views]
W, H = Image.open(rows[0][0]).size
m = Image.new("RGB", (W * len(rows[0]), H * len(rows)))
for r, fs in enumerate(rows):
    for i, f in enumerate(fs): m.paste(Image.open(f).convert("RGB"), (i * W, r * H))
s = min(1.0, 1400 / m.width); m = m.resize((int(m.width * s), int(m.height * s))); m.save(out)
