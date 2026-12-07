import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { coreFunctions } from "../../src/rules/functions.ts"
import { oas3 } from "../../src/model/index.ts"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { defaultExport, importModule, packageRoot } from "../../src/compat/importer.ts"

const root = mkdtempSync(join(tmpdir(), "fast-lint-importer-"))
const pkg = join(root, "pkg")
mkdirSync(join(pkg, "functions"), { recursive: true })
writeFileSync(join(pkg, "package.json"), '{ "name": "pkg" }')
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const write = (name: string, text: string): string => {
  const file = join(pkg, name)
  writeFileSync(file, text)
  return file
}

describe("importModule", () => {
  it("loads CommonJS rulesets whose requires of Spectral's packages get the facades", async () => {
    const file = write(
      "ruleset.cjs",
      "const { truthy } = require('@stoplight/spectral-functions')\nconst { oas3 } = require('@stoplight/spectral-formats')\nmodule.exports = { formats: [oas3], rules: { r: { given: '$', then: { function: truthy } } } }\n",
    )
    const definition = (await importModule(file)) as {
      formats: unknown[]
      rules: { r: { then: { function: unknown } } }
    }
    expect(definition.formats).toEqual([oas3])
    expect(definition.rules.r.then.function).toBe(coreFunctions["truthy"])
  })

  it("loads TypeScript with type-only imports and extensionless relative imports", async () => {
    write(
      "functions/check.ts",
      'import { createRulesetFunction, IFunctionResult } from "@stoplight/spectral-core"\nexport default createRulesetFunction({ input: null, options: null }, function check(): IFunctionResult[] { return [] })\n',
    )
    const file = write(
      "ruleset.ts",
      'import check from "./functions/check"\nimport { DiagnosticSeverity } from "@stoplight/types"\nimport type { RulesetDefinition } from "@stoplight/spectral-core"\nconst ruleset: RulesetDefinition = { rules: { r: { given: "$", severity: DiagnosticSeverity.Error, then: { function: check } } } }\nexport default ruleset\n',
    )
    const definition = (await importModule(file)) as {
      rules: { r: { severity: number; then: { function: { name: string } } } }
    }
    expect(definition.rules.r.severity).toBe(0)
    expect(definition.rules.r.then.function.name).toBe("check")
  })

  it("imports a module with top-level await", async () => {
    const file = write("async.mjs", "await Promise.resolve()\nexport default { rules: {} }\n")
    expect(await importModule(file)).toEqual({ rules: {} })
  })

  it("rethrows other errors", async () => {
    await expect(importModule(join(pkg, "missing.js"))).rejects.toThrow()
    await expect(importModule(write("broken.cjs", "throw new Error('broken')\n"))).rejects.toThrow("broken")
  })
})

describe("defaultExport and packageRoot", () => {
  it("reads default exports as Spectral's bundler does", () => {
    expect(defaultExport({ __esModule: true, default: 1 })).toBe(1)
    expect(defaultExport({ __esModule: true })).toEqual({ __esModule: true })
    expect(defaultExport(2)).toBe(2)
  })

  it("finds the package of a file, else its directory", () => {
    expect(packageRoot(join(pkg, "functions", "x.js"))).toBe(pkg)
    expect(packageRoot("/x.js")).toBe("/")
  })
})
