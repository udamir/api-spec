// The OpenAPI source descriptions of an Arazzo entry, loaded for `spec-step-operationId-resolved`: relative files inside
// the root are read and bundled; remote, absolute, outside and unreadable sources are left out (D-06).

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { parseDocument } from "../../src/parse/index.ts"
import type { Ruleset } from "../../src/core/index.ts"
import { loadSourceDocuments, readsSources, sourceUrls } from "../../src/linter/arazzo-sources.ts"
import { lint } from "../../src/linter/index.ts"

const base = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-arazzo-sources-")))
afterAll(() => rmSync(base, { recursive: true, force: true }))

const ARAZZO = `arazzo: 1.0.1
info:
  title: Pets
  version: 1.0.0
sourceDescriptions:
  - name: pets
    type: openapi
    url: api/pets.yaml
  - name: outside
    type: openapi
    url: ../outside.yaml
  - name: remote
    type: openapi
    url: https://example.com/openapi.yaml
workflows:
  - workflowId: adopt
    steps:
      - stepId: list
        operationId: listPets
      - stepId: brew
        operationId: $sourceDescriptions.pets.brewCoffee
      - stepId: elsewhere
        operationId: $sourceDescriptions.outside.anything
`

const PETS = `openapi: 3.1.0
info:
  title: Pets
  version: 1.0.0
paths:
  /pets:
    $ref: paths/pets.yaml
`

const PATH_ITEM = `get:
  operationId: listPets
  responses:
    '200':
      description: ok
`

const write = (path: string, text: string): string => {
  const file = join(base, path)
  mkdirSync(join(file, ".."), { recursive: true })
  writeFileSync(file, text)
  return file
}

const ruleset = (value: object): Ruleset => ({ rules: { r: value } }) as unknown as Ruleset

const reading = {
  readFile: (uri: string) => import("node:fs/promises").then((fs) => fs.readFile(uri, "utf8")),
  parse: (text: string, uri: string) => parseDocument(text, uri, { referenced: true }),
}

describe("Arazzo source descriptions", () => {
  it("lets spec-step-operationId-resolved check the steps of a local OpenAPI source", async () => {
    const root = join(base, "project")
    const file = write("project/workflows.arazzo.yaml", ARAZZO)
    write("project/api/pets.yaml", PETS)
    write("project/api/paths/pets.yaml", PATH_ITEM)
    write("outside.yaml", PETS)
    const config = write("project/redocly.yaml", "rules:\n  spec-step-operationId-resolved: error\n")
    const results = await lint({ file }, { cwd: root, ruleset: config })
    expect(results.map((result) => [result.code, result.message, result.path.join("/")])).toEqual([
      [
        "spec-step-operationId-resolved",
        "The operation `brewCoffee` is not defined in the source description `pets`.",
        "workflows/0/steps/1/operationId",
      ],
    ])
  })

  it("reads only relative OpenAPI urls", () => {
    expect(sourceUrls(parseDocument(ARAZZO, "/a.yaml").data)).toEqual(["api/pets.yaml", "../outside.yaml"])
    expect(sourceUrls({ sourceDescriptions: [1, { type: "openapi", url: "/abs.yaml" }, { type: "arazzo" }] })).toEqual(
      [],
    )
    expect(sourceUrls({ sourceDescriptions: {} })).toEqual([])
    expect(sourceUrls(null)).toEqual([])
  })

  it("loads nothing for a source-less entry, and leaves out a source that cannot be read", async () => {
    const data = { sourceDescriptions: [{ type: "openapi", url: "missing.yaml" }] }
    expect(await loadSourceDocuments({ ...parseDocument("{}", null), data }, reading)).toEqual(new Map())
    const entry = { ...parseDocument("{}", join(base, "nested/entry.yaml")), data }
    expect(await loadSourceDocuments(entry, reading)).toEqual(new Map())
    const parent = { ...entry, data: { sourceDescriptions: [{ type: "openapi", url: ".." }] } }
    expect(await loadSourceDocuments(parent, reading)).toEqual(new Map())
    write("nested/loaded.yaml", "openapi: 3.1.0\npaths: {}\n")
    const loaded = { ...entry, data: { sourceDescriptions: [{ type: "openapi", url: "loaded.yaml#/x" }] } }
    expect(await loadSourceDocuments(loaded, { ...reading, root: base })).toEqual(
      new Map([["loaded.yaml#/x", { openapi: "3.1.0", paths: {} }]]),
    )
  })

  it("loads sources only for a ruleset that runs the rule", () => {
    const rule = { canonical: "spec-step-operationId-resolved", severity: 0, enabled: true }
    expect(readsSources(ruleset(rule))).toBe(true)
    expect(readsSources(ruleset({ ...rule, severity: -1 }))).toBe(false)
    expect(readsSources(ruleset({ ...rule, enabled: false }))).toBe(false)
    expect(readsSources(ruleset({ ...rule, canonical: "other" }))).toBe(false)
  })
})
