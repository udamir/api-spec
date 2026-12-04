// Lists Redocly CLI 2.87.0's `redocly lint` e2e cases (`tests/e2e/lint/*.test.ts`, `tests/e2e/lint-config`, MIT): the
// directories its directory-scanning test files lint with `redocly lint` (every directory with a `redocly.yaml`, the
// Arazzo ones `rules.test.ts` leaves out aside), the explicit tests of `lint.test.ts` with their arguments, and the
// `--lint-config` cases. Each case keeps the files of its directory, so a fixture needs no checkout.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

export interface E2eCase {
  readonly suite: "lint" | "lint-config"
  readonly name: string
  /** The case directory, relative to the suite directory. */
  readonly dir: string
  /** `redocly lint` arguments, relative to the case directory. */
  readonly args: readonly string[]
}

const EXCLUDED = new Set([
  "arazzo-type-extensions-with-plugin",
  "arazzo-not-valid-test-description",
  "arazzo-valid-test-description",
])

const directoryCases = (lintDir: string): E2eCase[] =>
  readdirSync(lintDir)
    .filter((name) => statSync(join(lintDir, name)).isDirectory())
    .filter((name) => !EXCLUDED.has(name) && existsSync(join(lintDir, name, "redocly.yaml")))
    .sort()
    .map((name) => ({ suite: "lint", name, dir: name, args: [] }))

const STRING = /'([^']*)'|`([^`]*)`/g

/** The arguments of a `getParams(indexEntryPoint, [...])` call; `join(testPath, 'x')` is `x`. */
const argsOf = (block: string): string[] | undefined => {
  const start = block.indexOf("getParams(indexEntryPoint, [")
  if (start < 0) return undefined
  const body = block.slice(start, block.indexOf("]);", start))
  const unjoined = body.replace(/join\(testPath, ('[^']*')\)/g, "$1")
  return [...unjoined.matchAll(STRING)].map((m) => m[1] ?? m[2] ?? "").filter((arg) => arg !== "lint")
}

/** The explicit tests of `lint.test.ts`. */
const explicitCases = (lintDir: string): E2eCase[] => {
  const text = readFileSync(join(lintDir, "lint.test.ts"), "utf8")
  const cases: E2eCase[] = []
  for (const block of text.split(/\n {2}test\(/).slice(1)) {
    const name = /^'([^']*)'/.exec(block)?.[1] ?? "?"
    const dir = /dirName = '([^']*)'/.exec(block)?.[1] ?? /join\(__dirname, '([^']*)'\)/.exec(block)?.[1]
    const args = argsOf(block)
    if (dir === undefined || args === undefined || !existsSync(join(lintDir, dir))) continue
    cases.push({ suite: "lint", name: `lint.test.ts: ${name}`, dir, args })
  }
  return cases
}

const LINT_CONFIG: readonly (readonly [string, string | null, string?])[] = [
  ["invalid-config--lint-config-off", "off"],
  ["invalid-config--lint-config-warn", "warn"],
  ["invalid-config--lint-config-error", "error"],
  ["invalid-lint-config-severity", "something"],
  ["invalid-config--no-option", null],
  ["invalid-custom-rule-config", "warn"],
  ["invalid-config-assertation-config-type", "warn"],
  ["invalid-config-format-json", "warn", "json"],
  ["config-with-refs", "warn"],
  ["config-with-refs-extended", "error"],
  ["config-structure", "error"],
  ["deprecated-properties", null],
]

const lintConfigCases = (): E2eCase[] => [
  ...LINT_CONFIG.map(([dir, option, format]) => ({
    suite: "lint-config" as const,
    name: `lint-config: ${dir}`,
    dir,
    args: [
      "../__fixtures__/valid-openapi.yaml",
      ...(option === null ? [] : [`--lint-config=${option}`]),
      ...(format === undefined ? [] : [`--format=${format}`]),
    ],
  })),
  ...["error", "warn"].map((option) => ({
    suite: "lint-config" as const,
    name: `lint-config: invalid-definition-and-config ${option}`,
    dir: "invalid-definition-and-config",
    args: ["../__fixtures__/invalid-openapi.yaml", `--lint-config=${option}`],
  })),
]

/** Every e2e case of the checkout. */
export const e2eCases = (e2eDir: string): E2eCase[] => [
  ...directoryCases(join(e2eDir, "lint")),
  ...explicitCases(join(e2eDir, "lint")),
  ...lintConfigCases(),
]

const TEXT = /\.(ya?ml|json|graphql|md|txt|m?js|cjs)$/

/** The files of a case (its directory, and the shared files an argument names), relative to its directory. */
export const caseFiles = (e2eDir: string, item: E2eCase): Record<string, string> => {
  const dir = join(e2eDir, item.suite, item.dir)
  const files: Record<string, string> = {}
  const walk = (at: string): void => {
    for (const name of readdirSync(at)) {
      const path = join(at, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (TEXT.test(name) && !name.startsWith("snapshot")) files[relative(dir, path)] = readFileSync(path, "utf8")
    }
  }
  walk(dir)
  for (const arg of item.args)
    if (arg.startsWith("../") && existsSync(join(dir, arg))) files[arg] = readFileSync(join(dir, arg), "utf8")
  return files
}
