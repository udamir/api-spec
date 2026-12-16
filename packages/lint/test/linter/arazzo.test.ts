// `extends: spectral:arazzo` end to end: a ruleset file that extends the built-in Arazzo ruleset, loaded and run on
// an Arazzo document, gives Spectral 6.17.1's results (its recommended rules, the ruleset's own severities).

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { lint } from "../../src/linter/index.ts"

const require = createRequire(import.meta.url)
const core = require("@stoplight/spectral-core")
const parsers = require("@stoplight/spectral-parsers")
const { arazzo } = require("@stoplight/spectral-rulesets")

const DOCUMENT = `arazzo: 1.0.0
info:
  title: Pets
  version: 1.0.0
sourceDescriptions:
  - name: pets
    url: ./pets.yaml
    type: openapi
workflows:
  - workflowId: adopt pet
    steps:
      - stepId: find
        operationId: $sourceDescriptions.pets.findPets
        outputs:
          id: $response.body#/0/id
      - stepId: find
        operationPath: "{$sourceDescriptions.other.url}#/paths/~1pets/get"
        successCriteria:
          - condition: $statusCode == 200
            type: regex
    outputs:
      pet: $steps.nope.outputs.id
`

const base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-arazzo-")))
afterAll(() => rmSync(base, { recursive: true, force: true }))

const view = (result: { code: string | number; message: string; path: readonly unknown[]; severity: number }) => ({
  code: String(result.code),
  message: result.message,
  path: result.path.map(String),
  severity: result.severity,
})

describe("extends: spectral:arazzo", () => {
  it("loads the built-in Arazzo ruleset and gives Spectral's results", async () => {
    const file = join(base, "workflows.arazzo.yaml")
    writeFileSync(file, DOCUMENT)
    writeFileSync(join(base, ".spectral.yaml"), "extends: spectral:arazzo\n")
    const results = await lint({ file }, { cwd: base })
    const spectral = new core.Spectral()
    spectral.setRuleset({ extends: [arazzo] })
    const expected = await spectral.run(new core.Document(DOCUMENT, parsers.Yaml, file))
    expect(results.map(view)).toEqual(expected.map(view))
    expect(results.length).toBeGreaterThan(5)
    expect(new Set(results.map((result) => result.code))).toContain("arazzo-workflow-workflowId")
  })
})
