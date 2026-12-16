// The vendor-name check (`pnpm check:vendors`, part of `pnpm verify`): `src/` describes its logic in YAML terms and
// never names another YAML or linting tool; exits 1 listing each line that does.

import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const NAMES = /js-yaml|eemeli|libyaml|pyyaml|spectral|stoplight|redocly|ajv|vacuum/i
const SRC = fileURLToPath(new URL("../src/", import.meta.url))

const hits: string[] = []
for (const entry of readdirSync(SRC, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue
  const file = join(entry.parentPath, entry.name)
  readFileSync(file, "utf8")
    .split("\n")
    .forEach((line, i) => {
      if (NAMES.test(line)) hits.push(`${file.slice(SRC.length)}:${i + 1}: ${line.trim()}`)
    })
}
hits.sort()
for (const hit of hits) console.log(hit)
console.log(hits.length === 0 ? "no vendor names in src/" : `${hits.length} vendor name(s) in src/`)
if (hits.length > 0) process.exitCode = 1
