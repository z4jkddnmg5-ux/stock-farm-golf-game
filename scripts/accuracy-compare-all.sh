#!/bin/sh
# Build tmp-verify/accuracy/hole-N-compare.jpg (satellite | cart path check | game top-down | drone + game approach + path close-up) for the given holes.
cd "$(dirname "$0")/.."
P=${PY:-/workspace/golf-app-design/prerender/pyenv/bin/python}
S=tmp-verify/accuracy/shots
for n in "$@"; do
  D=$($P -c "import cv2,glob,sys; fs=sorted(glob.glob('/workspace/golf-app-design/club-tours/frames/hole-$n/*.jpg'))[3:]; print(max(fs,key=lambda f:cv2.imread(f).mean()) if fs else '')")
  A=""; [ -f $S/hole-$n-top.png ] && A="$A --game $S/hole-$n-top.png"
  [ -n "$D" ] && [ -f $S/hole-$n-appr.png ] && A="$A --drone $D --gamecam $S/hole-$n-appr.png"
  [ -f $S/hole-$n-path.png ] && A="$A --pathshot $S/hole-$n-path.png"
  nice $P scripts/accuracy-compare.py $n $A --out tmp-verify/accuracy/hole-$n-compare.jpg
done
