// Renames the npm scope of the workspace packages everywhere (package names, imports, docs, scope.json).
//
// The scope is a placeholder until the owner decides the npm scope. It is recorded once, in `scope.json`;
// this script rewrites every occurrence of `<old scope>/` in tracked text files and then updates `scope.json`.
//
// Usage: node scripts/rename-scope.ts @new-scope

import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

const ROOT = resolve(import.meta.dirname, "..")
const next = process.argv[2]
if (next === undefined || !/^@[a-z0-9][a-z0-9-._]*$/.test(next)) {
  console.error("usage: node scripts/rename-scope.ts @new-scope")
  process.exit(2)
}
const scopeFile = join(ROOT, "scope.json")
const current = (JSON.parse(readFileSync(scopeFile, "utf8")) as { scope: string }).scope
const files = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" })
  .split("\n")
  .filter((f) => /\.(ts|json|md|yaml|yml|mjs)$/.test(f))
let changed = 0
for (const file of files) {
  const path = join(ROOT, file)
  const text = readFileSync(path, "utf8")
  const out = text.split(`${current}/`).join(`${next}/`)
  if (out !== text) {
    writeFileSync(path, out)
    changed++
  }
}
writeFileSync(scopeFile, `${JSON.stringify({ scope: next }, null, 2)}\n`)
console.log(`renamed ${current} -> ${next} in ${changed} files; run pnpm install to relink the workspace`)
