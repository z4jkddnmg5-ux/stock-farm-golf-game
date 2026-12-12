#!/usr/bin/env bash
# Build and publish dist/ to the gh-pages branch of z4jkddnmg5-ux/stock-farm-golf-game
set -euo pipefail
cd "$(dirname "$0")/.."
npm run build
rm -rf .deploy && mkdir .deploy && cp -r dist/. .deploy/ && touch .deploy/.nojekyll
cd .deploy
git init -q -b gh-pages
git add -A
git -c user.name="Golf App" -c user.email="golf-app@users.noreply.github.com" commit -qm "Deploy $(date -Iseconds)"
git push -f "https://github.com/z4jkddnmg5-ux/stock-farm-golf-game.git" gh-pages
cd .. && rm -rf .deploy
echo "Deployed: https://z4jkddnmg5-ux.github.io/stock-farm-golf-game/"
