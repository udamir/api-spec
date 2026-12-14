// Oracles for the differential tests of the helpers whose behaviour Spectral and graphql-eslint take from lodash: the
// lodash 4.18.1 Spectral itself loads (through `@stoplight/spectral-core`) and the `lodash.lowercase` 4.3.0
// graphql-eslint loads. Neither is a dependency of the workspace packages.

import { readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"

const require = createRequire(import.meta.url)
const spectralRequire = createRequire(require.resolve("@stoplight/spectral-core"))
const graphqlEslintRequire = createRequire(require.resolve("@graphql-eslint/eslint-plugin"))

export const lodash = spectralRequire("lodash") as {
  readonly VERSION: string
  toPath(path: string): string[]
  get(object: unknown, path: string): unknown
  escapeRegExp(text: string): string
  escape(text: string): string
}

export const lowercase = graphqlEslintRequire("lodash.lowercase") as (text: string) => string

/** Property runs: 20,000 under FAST_LINT_FULL=1, 2,000 otherwise. */
export const RUNS = process.env["FAST_LINT_FULL"] === "1" ? 20_000 : 2_000

const PACKAGE = join(import.meta.dirname, "../..")

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : files(path)
    return /\.(?:ts|json|ya?ml)$/.test(entry.name) ? [path] : []
  })

/**
 * The string values of a member named `name` (`name: "…"`, `"name": '…'`) in the rule sources and the test fixtures
 * of the package, without escape sequences: the `then.field` values and casing separators rulesets use.
 */
export const memberValues = (name: string): string[] => {
  const quoted = new RegExp(`["']?\\b${name}["']?\\s*:\\s*(["'])((?:(?!\\1)[^\\\\\\n])*)\\1`, "g")
  // YAML plain scalars: `field: info.contact`
  const plain = new RegExp(`^\\s*(?:- )?${name}:[ \\t]+([^\\s'"#|>{[][^\\n#]*?)[ \\t]*$`, "gm")
  const found = new Set<string>()
  for (const dir of ["src/rules", "test"]) {
    for (const file of files(join(PACKAGE, dir))) {
      const text = readFileSync(file, "utf8")
      for (const match of text.matchAll(quoted)) found.add(match[2] ?? "")
      if (!file.endsWith(".ts")) for (const match of text.matchAll(plain)) found.add(match[1] ?? "")
    }
  }
  return [...found].sort()
}
