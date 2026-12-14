// The multi-rule cases of the Redocly parity suite: the OpenAPI 3.x documents of Redocly CLI 2.87.0's rule unit cases
// (`test/config/fixtures/redocly-parity/unit.json`) and a few documents written here, each linted with one
// configuration of many rules (the rules of `@api-spec/cli`'s engine stage and `no-unresolved-refs`), Redocly CLI as
// the oracle (`REDOCLY_TELEMETRY=off`). The unit cases run only the rules under test; rules that meet on one document
// (`struct` skipping a node for every other rule, a rule nested under another type) need them together.
// `packages/cli/test/lint/redocly-parity.test.ts` runs them through `aspec lint --compat redocly`.
//
//   REDOCLY_WORK=<directory for the case files, default: the system's> node scripts/convert/redocly-multi-rule.ts
//   → test/config/fixtures/redocly-parity/multi-rule.json

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { runRedoclyArgs } from "./redocly-cli.ts"
import { writeDocuments } from "./redocly-tests-unit.ts"

const ROOT = resolve(import.meta.dirname, "../..")
const FIXTURES = join(ROOT, "test/config/fixtures/redocly-parity")
const WORK = process.env["REDOCLY_WORK"] ?? tmpdir()

/** The Redocly rules of `@api-spec/cli`'s engine stage (`src/lint/engineRules.ts`) and `no-unresolved-refs`. */
const RULES = [
  "no-ambiguous-paths",
  "no-duplicated-enum-values",
  "no-duplicated-tag-names",
  "no-empty-servers",
  "no-enum-type-mismatch",
  "no-example-value-and-externalValue",
  "no-identical-paths",
  "no-illogical-composition-keywords",
  "no-mixed-number-range-constraints",
  "no-path-trailing-slash",
  "no-required-schema-properties-undefined",
  "no-schema-type-mismatch",
  "no-server-trailing-slash",
  "no-server-variables-empty-enum",
  "no-undefined-server-variable",
  "no-unresolved-refs",
  "no-unsafe-markdown",
  "operation-2xx-response",
  "operation-4xx-response",
  "operation-operationId",
  "operation-operationId-unique",
  "operation-operationId-url-safe",
  "operation-parameters-unique",
  "operation-summary",
  "path-declaration-must-exist",
  "path-not-include-query",
  "path-parameters-defined",
  "security-defined",
  "security-scopes-defined",
  "spec-components-invalid-map-name",
  "struct",
  "tag-description",
]

const CONFIG = { extends: [], rules: Object.fromEntries(RULES.map((id) => [id, "error"])) }

interface UnitCase {
  readonly id: number
  readonly file: string
  readonly name: string
  readonly entry: string
  readonly documents: Readonly<Record<string, string>>
}

const OPENAPI_3 = /^openapi\s*:\s*['"]?3\.|^\s*\{[^]*?"openapi"\s*:\s*"3\./m

/** Documents written here: what the unit cases do not have. */
const WRITTEN: readonly UnitCase[] = [
  {
    id: -1,
    file: "written",
    name: "an operation behind a reference to a missing file",
    entry: "openapi.yaml",
    documents: {
      "openapi.yaml": `openapi: 3.1.0
info:
  title: t
  version: '1'
paths:
  /pets/{petId}:
    get:
      $ref: ./missing.yaml#/get
    put:
      $ref: '#/components/x-missing'
`,
    },
  },
  {
    id: -2,
    file: "written",
    name: "path keys without a leading slash",
    entry: "openapi.yaml",
    documents: {
      "openapi.yaml": `openapi: 3.0.3
info:
  title: t
  version: '1'
security: []
paths:
  pets/{id}:
    get:
      summary: s
      responses: {}
  /pets/{id}:
    get:
      operationId: getPet
      responses:
        '200':
          description: ok
`,
    },
  },
  {
    id: -3,
    file: "written",
    name: "nodes of the wrong type and a path item with a field of the wrong type",
    entry: "openapi.yaml",
    documents: {
      "openapi.yaml": `openapi: 3.1.0
info:
  title: t
  version: '1'
paths:
  /a:
    summary: null
    get:
      responses:
        '200':
          description: ok
  /b:
    get: null
    put:
      responses: null
  /c/{id}:
    parameters: 5
    get:
      summary: 7
      responses:
        '200':
          description: ok
components:
  schemas:
    S:
      type: object
      required: [x]
      properties: 5
`,
    },
  },
]

const main = (): void => {
  const unit = (JSON.parse(readFileSync(join(FIXTURES, "unit.json"), "utf8")) as { cases: UnitCase[] }).cases
  const selected = [...unit.filter((item) => OPENAPI_3.test(item.documents[item.entry] ?? "")), ...WRITTEN]
  const cases = selected.map((item, id) => {
    const dir = mkdtempSync(join(WORK, "redocly-multi-rule-"))
    writeDocuments(dir, { ...item.documents, "redocly.yaml": `${JSON.stringify(CONFIG, null, 2)}\n` })
    const run = runRedoclyArgs(dir, [item.entry, "--config", "redocly.yaml"])
    const { file, name, entry, documents } = item
    return {
      id,
      unit: item.id,
      file,
      name,
      entry,
      documents,
      config: CONFIG,
      oracle: run.stopped ? "stopped" : "cli",
      problems: run.problems.map(({ start: _start, ...problem }) => problem),
    }
  })
  writeFileSync(join(FIXTURES, "multi-rule.json"), `${JSON.stringify({ redocly: "2.87.0", cases }, null, 1)}\n`)
  const stopped = cases.filter((item) => item.oracle === "stopped").length
  console.log(`multi-rule: ${String(cases.length)} cases (${String(stopped)} where Redocly stops)`)
}

main()
