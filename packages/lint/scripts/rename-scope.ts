// Renames the npm scope of the monorepo's packages everywhere (package names, imports, docs, scope.json).
//
// Every workspace package is `<scope>/<name>`: the published `<scope>/cli`, `<scope>/lint`, `<scope>/jv` and
// `<scope>/yaml`, and the private `<scope>/api-check`. The scope is recorded once, in `scope.json`; this script rewrites
// every package name of the current scope in the tracked text files of the repository and then updates `scope.json`.
// (The symbol keys `<scope>/lint-compat.*` of the module hook's registries keep their old package names.)
//
// Usage: node scripts/rename-scope.ts @new-scope

import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

const LINT_ROOT = resolve(import.meta.dirname, "..")
const ROOT = resolve(LINT_ROOT, "../..")
const TEXT = /(\.(ts|mts|json|md|yaml|yml|mjs|snap)|(^|\/)NOTICE)$/

type Rewrite = (text: string) => string

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")

/** A scope rename: every `<current>/<name>` to the new scope. */
const scopeRewrites = (current: string, next: string): Rewrite[] => [
  (text) => text.replace(new RegExp(`${escapeRegExp(current)}(\\\\?/)([a-z])`, "g"), `${next}$1$2`),
]

const next = process.argv[2]
if (next === undefined || !/^@[a-z0-9][a-z0-9-._]*$/.test(next)) {
  console.error("usage: node scripts/rename-scope.ts @new-scope")
  process.exit(2)
}
const scopeFile = join(LINT_ROOT, "scope.json")
const current = (JSON.parse(readFileSync(scopeFile, "utf8")) as { scope: string }).scope
const rewrites = scopeRewrites(current, next)
const files = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" })
  .split("\n")
  .filter((file) => TEXT.test(file) && !file.endsWith("scope.json") && !file.endsWith("rename-scope.ts"))
let changed = 0
for (const file of files) {
  const path = join(ROOT, file)
  const text = readFileSync(path, "utf8")
  const out = rewrites.reduce((value, rewrite) => rewrite(value), text)
  if (out !== text) {
    writeFileSync(path, out)
    changed++
  }
}
writeFileSync(scopeFile, `${JSON.stringify({ scope: next }, null, 2)}\n`)
console.log(`renamed ${current} -> ${next} in ${changed} files; run pnpm install to relink the workspace`)
