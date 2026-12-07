// The `given` expressions of the OpenLint conformance suites (specification tests and interop cases), matched on each
// test's document as nimma 0.2.3 matches them in Spectral. Expectations that need rule functions are left to the
// engine; this checks only which nodes each `given` selects.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { validateJsonPath } from "../../src/query/expression.ts"
import { compareMatches, nimmaMatches, planMatches } from "./oracle.ts"
import { spectralDocument } from "./spectral.ts"

const require = createRequire(import.meta.url)
const yaml = require("@stoplight/yaml") as { parse: (text: string) => unknown }

const ROOT =
  process.env["FAST_LINT_TEST_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/fast-linter-test-corpus"
const SUITES = [join(ROOT, "openlint-spec/v1/conformance"), join(ROOT, "openlint-conformance/cases")]

const caseDirs = (suite: string): string[] =>
  existsSync(suite)
    ? readdirSync(suite, { withFileTypes: true })
        .filter((group) => group.isDirectory())
        .flatMap((group) =>
          readdirSync(join(suite, group.name), { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => join(suite, group.name, entry.name)),
        )
        .sort()
    : []

const givensOf = (ruleset: unknown): string[] => {
  const rules = (ruleset as { rules?: Record<string, { given?: unknown }> } | null)?.rules ?? {}
  return Object.values(rules)
    .flatMap((rule) => (Array.isArray(rule?.given) ? rule.given : [rule?.given]))
    .filter((given): given is string => typeof given === "string" && given.startsWith("$"))
}

const documentOf = (dir: string): string | undefined =>
  ["document.yaml", "document.yml", "document.json"].map((name) => join(dir, name)).find((file) => existsSync(file))

const cases = SUITES.flatMap(caseDirs).flatMap((dir) => {
  const rulesetFile = ["ruleset.yaml", "ruleset.yml", "ruleset.json"].map((name) => join(dir, name)).find(existsSync)
  const document = documentOf(dir)
  if (rulesetFile === undefined || document === undefined) return []
  let ruleset: unknown
  try {
    ruleset = yaml.parse(readFileSync(rulesetFile, "utf8"))
  } catch {
    return []
  }
  const givens = [...new Set(givensOf(ruleset))]
  return givens.length > 0 ? [{ name: dir.slice(ROOT.length + 1), givens, document }] : []
})

describe.skipIf(cases.length === 0)("OpenLint conformance givens match as in Spectral", () => {
  for (const { name, givens, document } of cases) {
    it(name, () => {
      const data = spectralDocument(document).data
      const valid = givens.filter((given) => validateJsonPath(given) === null)
      if (valid.length === 0) return
      expect(compareMatches(nimmaMatches(valid, data), planMatches(valid, data))).toEqual([])
    })
  }

  it("found the suites", () => {
    expect(cases.length).toBeGreaterThan(50)
  })
})
