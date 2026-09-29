#!/usr/bin/env bash
# E-30: run the determinism probe on this host and inside a Linux container (node:24), then compare the hashes.
# Usage: scripts/e30-crossplatform.sh [outdir]   (exit 1 on any difference)
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:-poc/results/e30}"
mkdir -p "$out"
node --experimental-transform-types --no-warnings scripts/e30-hashes.ts --fs > "$out/host.json"
if docker image inspect node:24 >/dev/null 2>&1; then
  docker run --rm -v "$PWD":/w:ro -w /w node:24 node --experimental-transform-types --no-warnings scripts/e30-hashes.ts --fs > "$out/linux.json"
else
  # fallback: transpile the probe (dependencies stay external) and run it on an older local node image
  node_modules/.bin/esbuild scripts/e30-hashes.ts --bundle --platform=node --format=esm --target=node16 --packages=external --outfile=poc/E-30/.build/e30-hashes.mjs --log-level=warning
  docker run --rm -v "$PWD":/w:ro -w /w node:16 node poc/E-30/.build/e30-hashes.mjs --fs > "$out/linux.json"
fi
node -e '
const [a, b] = process.argv.slice(1).map((f) => JSON.parse(require("fs").readFileSync(f, "utf8")).hashes);
const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
const diff = keys.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
for (const k of diff) console.error(`DIFF ${k}: ${JSON.stringify(a[k])} != ${JSON.stringify(b[k])}`);
console.log(`${keys.length - diff.length}/${keys.length} hashes identical`);
process.exit(diff.length ? 1 : 0);
' "$out/host.json" "$out/linux.json"
