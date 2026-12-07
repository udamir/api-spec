// Redocly CLI 2.87.0's lint e2e cases (tests/e2e/lint, converted by scripts/convert/redocly-config-tests.ts) as checks
// of the `redocly.yaml` front end: for every document Redocly linted, every problem it reported comes from a rule the
// resolved configuration enables at Redocly's severity for that document's API and spec version, both in the merged
// governance and in the layer's cells (rules with a catalog alias). A case whose Redocly run said "No rules were
// configured" has no enabled cell.

import { readFileSync } from "node:fs"
import { join } from "node:path"
import { loadCatalog, resolveRuleId, type Catalog } from "../../src/rules/index.ts"
import { beforeAll, describe, expect, it } from "vite-plus/test"
import type { LoaderIO } from "../../src/config/io.ts"
import { settingParts } from "../../src/config/redocly/cells.ts"
import { rulesFor, type LintedVersion } from "../../src/config/redocly/governance.ts"
import { readChecked, redoclyLayer } from "../../src/config/redocly/index.ts"
import { FIXTURES } from "./support/fixtures.ts"

interface Problem {
  readonly rule: string
  readonly severity: "error" | "warn"
}

interface Case {
  readonly id: string
  readonly files: Readonly<Record<string, string>>
  readonly documents: readonly {
    readonly file: string
    readonly api: string | null
    readonly version: LintedVersion
    readonly problems: readonly Problem[]
  }[]
  readonly noRules: boolean
}

const suite = JSON.parse(readFileSync(join(FIXTURES, "redocly-config/cases.json"), "utf8")) as {
  readonly cases: readonly Case[]
}

const memory = (files: Readonly<Record<string, string>>): Partial<LoaderIO> => ({
  readFile: (file) => {
    const text = files[file]
    return text === undefined ? Promise.reject(new Error(`ENOENT: ${file}`)) : Promise.resolve(text)
  },
})

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
})

const SEVERITY = { error: 0, warn: 1 } as const

/** Cases whose configurable rules Redocly rejects (`redocly-assertions.test.ts` checks the rejection). */
const REJECTED = new Set(["assertions-property-key-not-allowed", "assertions-property-key-required"])

describe("Redocly lint e2e cases: configuration", () => {
  it.each(suite.cases.filter((item) => !REJECTED.has(item.id)).map((item) => [item.id, item] as const))(
    "%s",
    async (_id, item) => {
      const base = `/e2e/${item.id}`
      const files = Object.fromEntries(Object.entries(item.files).map(([file, text]) => [`${base}/${file}`, text]))
      const io = { readFile: memory(files).readFile ?? (() => Promise.reject(new Error("no io"))) }
      const config = await readChecked(`${base}/redocly.yaml`, {
        io: {
          ...io,
          resolvePackage: () => undefined,
          importModule: () => Promise.reject(new Error("no plugins")),
          fetchText: () => Promise.reject(new Error("offline")),
          listDirectory: () => Promise.resolve(undefined),
        },
        catalog,
      })
      const layer = redoclyLayer(catalog, config)
      for (const document of item.documents) {
        const api = config.apis.find((entry) => entry.alias === document.api)
        const governance = api?.governance ?? config.governance
        const cells = layer.view(`${base}/${document.file}`, []).cells
        for (const problem of document.problems) {
          const value = rulesFor(governance, document.version)[problem.rule]
          expect(
            value === undefined ? undefined : settingParts(value).severity,
            `${document.file} ${problem.rule}`,
          ).toBe(problem.severity)
          if (problem.rule.startsWith("rule/")) continue
          // The cells of the rule's catalog targets (a twin Redocly id such as `path-params-defined` has its own, D-90).
          const targets = new Set(resolveRuleId(catalog, "redocly", problem.rule)?.targets.map(({ rule }) => rule.id))
          const set = cells.filter(({ cell }) => targets.has(cell.rule) && cell.version === document.version)
          expect(set.length, `${document.file} ${problem.rule} has cells`).toBeGreaterThan(0)
          const running = set.filter(
            ({ setting }) => setting.enabled && setting.severity === SEVERITY[problem.severity],
          )
          expect(running.length, `${document.file} ${problem.rule} runs`).toBeGreaterThan(0)
        }
      }
      if (item.noRules) expect(layer.view(null, []).cells.filter(({ setting }) => setting.enabled)).toEqual([])
    },
  )

  it("covers Redocly's configuration cases", () => {
    expect(suite.cases.length).toBe(147)
    expect(suite.cases.flatMap((item) => item.documents.flatMap((document) => document.problems)).length).toBe(340)
  })
})
