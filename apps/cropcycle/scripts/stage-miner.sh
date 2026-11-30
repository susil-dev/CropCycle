#!/usr/bin/env bash
# Copy only what the Netlify miner site needs into a clean folder, so a deploy
# can never upload .env, the database or anything else in this app.
#   scripts/stage-miner.sh [out-dir]      (default: ./.miner-stage)
# Then deploy that folder, for example: cd .miner-stage && npx netlify deploy --prod
set -euo pipefail
app="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-$app/.miner-stage}"
rm -rf "$out"
mkdir -p "$out/src/fallback"
cp -r "$app/miner" "$out/"
cp "$app/src/fallback/weather.ts" "$app/src/fallback/current.ts" "$out/src/fallback/"
cat > "$out/netlify.toml" <<'EOF'
[build]
  publish = "miner/public"
  command = "echo static"

[functions]
  directory = "miner/netlify/functions"
  node_bundler = "esbuild"

[[headers]]
  for = "/miner.yaml"
  [headers.values]
    Content-Type = "text/yaml; charset=utf-8"
EOF
printf '{\n  "name": "cropcycle-miner",\n  "private": true,\n  "type": "module"\n}\n' > "$out/package.json"
if grep -rlqE "PRIVATE_KEY=|0x[0-9a-fA-F]{64}" "$out"; then echo "refusing: something secret-looking was staged" >&2; exit 1; fi
echo "staged $(find "$out" -type f | wc -l) files in $out"
