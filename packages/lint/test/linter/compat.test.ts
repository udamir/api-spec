import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { COMPAT_MODES as CATALOG_MODES } from "../../src/rules/index.ts"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { clearRulesetCache } from "../../src/linter/cache.ts"
import { checkCompat, COMPAT_MODES, isCompatMode } from "../../src/linter/compat.ts"
import { createLinter, lint } from "../../src/linter/lint.ts"

describe("compat", () => {
  it("lists the catalog's compat modes", () => {
    expect(COMPAT_MODES).toEqual(CATALOG_MODES)
    expect(isCompatMode("redocly")).toBe(true)
    expect(isCompatMode("buf")).toBe(false)
  })

  it("rejects an unknown mode", () => {
    expect(() => checkCompat(undefined)).not.toThrow()
    expect(() => checkCompat("native")).not.toThrow()
    expect(() => createLinter({ compat: "redocly" })).not.toThrow()
    // @ts-expect-error -- a JavaScript caller can pass anything
    expect(() => createLinter({ compat: "eslint" })).toThrow(
      'Unknown compat mode "eslint" (auto, spectral, redocly, vacuum, native)',
    )
  })
})

/** An OpenAPI 3 example with both `value` and `externalValue` (Spectral `oas3-examples-value-or-externalValue`). */
const DOCUMENT = `openapi: 3.0.3
info: { title: T, version: "1", description: D, contact: { name: c } }
servers: [{ url: "https://api.acme.org" }]
tags: [{ name: t, description: d }]
paths:
  /a:
    get:
      operationId: a
      description: d
      tags: [t]
      responses:
        "200":
          description: ok
          content:
            application/json:
              examples:
                one: { value: 1, externalValue: "https://x.org/1.json" }
`

describe("compat and the Spectral presets", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-compat-")))
  const ruleset = join(base, ".spectral.yaml")
  writeFileSync(ruleset, "extends: spectral:oas\nrules:\n  operation-tags: off\n")
  afterAll(() => rmSync(base, { recursive: true, force: true }))

  const codes = async (options: Parameters<typeof lint>[1]): Promise<string[]> =>
    (await lint({ text: DOCUMENT, source: join(base, "openapi.yaml") }, { cwd: base, ...options })).map(
      (result) => result.code,
    )

  it("changes nothing with spectral", async () => {
    const auto = await lint({ text: DOCUMENT }, { ruleset: "spectral:oas" })
    expect(auto.map((result) => result.code)).toContain("oas3-examples-value-or-externalValue")
    expect(await lint({ text: DOCUMENT }, { ruleset: "spectral:oas", compat: "spectral" })).toEqual(auto)
  })

  it("gives vacuum's ids as result codes, for built-in names, defaults and extending rulesets", async () => {
    expect(await codes({ ruleset: "spectral:oas", compat: "vacuum" })).toEqual(["oas3-example-external-check"])
    // the default, aspec:recommended, with vacuum's ids where vacuum has the rule
    expect(await codes({ discover: false })).toContain("no-example-value-and-externalValue")
    const vacuum = await codes({ discover: false, compat: "vacuum" })
    expect(vacuum).toContain("oas3-example-external-check")
    expect(vacuum).not.toContain("no-example-value-and-externalValue")
    clearRulesetCache()
    expect(await codes({ ruleset, compat: "vacuum" })).toEqual(["oas3-example-external-check"])
    expect(await codes({ ruleset, compat: "vacuum" })).toEqual(["oas3-example-external-check"])
    expect(await codes({ ruleset })).toEqual(["oas3-examples-value-or-externalValue"])
    await expect(codes({ ruleset, compat: "vacuum", loader: { builtins: {} } })).rejects.toThrow(
      'Unknown built-in ruleset "spectral:oas"',
    )
  })
})
