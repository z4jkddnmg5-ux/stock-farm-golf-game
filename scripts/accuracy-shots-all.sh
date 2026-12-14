#!/bin/sh
# one hole per browser run, each under the shared browser lock so only one game browser runs machine-wide
cd "$(dirname "$0")/.."
for n in "$@"; do
  flock /tmp/stockfarm-browser.lock node scripts/accuracy-shots.mjs http://127.0.0.1:5199/stock-farm-golf-game/ $n
done
echo ALL_DONE
