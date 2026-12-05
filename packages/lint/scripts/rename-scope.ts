// Renames the npm names of the linter's packages everywhere (package names, imports, docs, scope.json).
//
// The published packages are `<scope>/lint` (the linter's facade) and `<scope>/jv` (the JSON validator); the
// private workspace packages under `packages/lint/` are `<scope>/lint-<name>`. The scope is recorded once, in
// `scope.json`; this script rewrites every package name of the current scope in the tracked text files of
// `packages/` and then updates `scope.json`.
//
// From the legacy scope `@fast-lint` (fast-lint before it moved into the aspec monorepo) the names are mapped:
// `@fast-lint/validator` → `<scope>/jv`, `@fast-lint/<name>` → `<scope>/lint-<name>`, and the library's bare name
// `fast-lint` (in import specifiers and package.json) → `<scope>/lint-library`.
//
// Usage: node scripts/rename-scope.ts @new-scope

import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

const LINT_ROOT = resolve(import.meta.dirname, "..")
const ROOT = resolve(LINT_ROOT, "../..")
const LEGACY = "@fast-lint"
const TEXT = /\.(ts|mts|json|md|yaml|yml|mjs)$/

type Rewrite = (text: string, file: string) => string

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")

/** Both spellings of a package name: `scope/name` and the regular-expression `scope\/name`. */
const both = (from: string, to: string): Rewrite => {
  const plain = new RegExp(`${escapeRegExp(from)}(?![\\w-])`, "g")
  const escaped = new RegExp(`${escapeRegExp(from.replace("/", "\\/"))}(?![\\w-])`, "g")
  return (text) => text.replace(plain, to).replace(escaped, to.replace("/", "\\/"))
}

/** The legacy names: the validator, the other `@fast-lint/<name>` packages and the bare library name. */
const legacyRewrites = (next: string): Rewrite[] => [
  both(`${LEGACY}/validator`, `${next}/jv`),
  (text) =>
    text.replace(
      /@fast-lint(\\?\/)([a-z][a-z0-9-]*)/g,
      (_, slash: string, name: string) => `${next}${slash}lint-${name}`,
    ),
  // import specifiers of the library: `from "fast-lint"`, `from "fast-lint/embed"`, `import("fast-lint")`
  (text) => text.replace(/((?:from|import\(|mock\()\s*")fast-lint(\/[a-z-]+)?"/g, `$1${next}/lint-library$2"`),
  // package.json: the library's name and the dependencies on it
  (text, file) =>
    file.endsWith("package.json")
      ? text
          .replace(/"name": "fast-lint"/g, `"name": "${next}/lint-library"`)
          .replace(/"fast-lint": "workspace:\*"/g, `"${next}/lint-library": "workspace:*"`)
      : text,
]

/** A scope rename: `<current>/lint…` and `<current>/jv` to the new scope. */
const scopeRewrites = (current: string, next: string): Rewrite[] => [
  (text) => text.replace(new RegExp(`${escapeRegExp(current)}(\\\\?/)(lint|jv)`, "g"), `${next}$1$2`),
]

const next = process.argv[2]
if (next === undefined || !/^@[a-z0-9][a-z0-9-._]*$/.test(next)) {
  console.error("usage: node scripts/rename-scope.ts @new-scope")
  process.exit(2)
}
const scopeFile = join(LINT_ROOT, "scope.json")
const current = (JSON.parse(readFileSync(scopeFile, "utf8")) as { scope: string }).scope
const rewrites = current === LEGACY ? legacyRewrites(next) : scopeRewrites(current, next)
const files = execFileSync("git", ["ls-files", "packages"], { cwd: ROOT, encoding: "utf8" })
  .split("\n")
  .filter((file) => TEXT.test(file) && !file.endsWith("scope.json") && !file.endsWith("rename-scope.ts"))
let changed = 0
for (const file of files) {
  const path = join(ROOT, file)
  const text = readFileSync(path, "utf8")
  const out = rewrites.reduce((value, rewrite) => rewrite(value, file), text)
  if (out !== text) {
    writeFileSync(path, out)
    changed++
  }
}
writeFileSync(scopeFile, `${JSON.stringify({ scope: next }, null, 2)}\n`)
console.log(`renamed ${current} -> ${next} in ${changed} files; run pnpm install to relink the workspace`)
