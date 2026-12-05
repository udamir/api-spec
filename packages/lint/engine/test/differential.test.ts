/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions name their clauses `then` */
// Differential tests: Spectral 6.17.1 and the engine run the same rules (Spectral's core functions, the same
// definitions) on hand-made documents; the results must be identical, order included.

import type * as Functions from "@stoplight/spectral-functions"
import type * as Formats from "@stoplight/spectral-formats"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { engineRun, spectralRun, SpectralRuleset, type SpectralRuleDefinition } from "./spectral.ts"

const require = createRequire(import.meta.url)
const fns = require("@stoplight/spectral-functions") as typeof Functions
const formats = require("@stoplight/spectral-formats") as typeof Formats

const root = mkdtempSync(join(tmpdir(), "fast-lint-engine-"))
let counter = 0

/** Writes the files of a case into a fresh directory; returns the entry's absolute path. */
const write = (files: Record<string, string>, entry: string): string => {
  const dir = join(root, String(counter++))
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return join(dir, entry)
}

const compare = async (definition: SpectralRuleDefinition, files: Record<string, string>, entry: string) => {
  const source = write(files, entry)
  const ruleset = new SpectralRuleset(definition)
  const text = files[entry] ?? ""
  const expected = await spectralRun(ruleset, text, source)
  const actual = await engineRun(ruleset, text, source)
  expect(actual).toEqual(expected)
  return actual
}

const openapi = `openapi: 3.0.3
info:
  title: Pets
  version: "1"
  description: ""
tags:
  - name: zoo
  - name: animals
paths:
  /pets/{petId}:
    get:
      operationId: getPet
      tags: [zoo]
      parameters:
        - $ref: "#/components/parameters/PetId"
      responses:
        "200":
          description: A pet
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/Pet"
        default:
          $ref: "#/components/responses/Error"
  /owners:
    post:
      operationId: Create_Owner
      requestBody:
        content:
          application/json:
            schema:
              $ref: "#/components/schemas/Pet"
      responses:
        "201":
          description: ""
components:
  parameters:
    PetId:
      name: petId
      in: path
      required: true
      schema: { type: string }
  responses:
    Error:
      description: Error
  schemas:
    Pet:
      type: object
      required: [name]
      properties:
        name: { type: string, description: "" }
        tag: { type: string }
        owner: { $ref: "#/components/schemas/Owner" }
    Owner:
      type: object
      properties:
        pets: { type: array, items: { $ref: "#/components/schemas/Pet" } }
    Unused:
      type: string
`

const custom = (input: unknown, _options: unknown, context: { path: (string | number)[] }) =>
  typeof input === "object" && input !== null
    ? [
        { message: `keys ${Object.keys(input).length}` },
        { message: "below", path: [...context.path, "nope", "deeper"] },
      ]
    : [{ message: `scalar ${String(input)}` }]
const later = async (input: unknown) => (input === undefined ? undefined : [{ message: "async" }])

describe("differential: engine vs Spectral", () => {
  it("templates messages and maps resolved paths to their definitions", async () => {
    const results = await compare(
      {
        formats: [formats.oas3],
        rules: {
          "description-truthy": {
            given: "$..description",
            severity: "warn",
            message: "{{property}} at {{path}}: {{error}} [{{value}}] #{{print('property')}}",
            then: { function: fns.truthy },
          },
          "schema-props": {
            description: "Schema properties need descriptions.",
            given: "$.paths[*][*].responses[*].content[*].schema.properties[*]",
            then: { field: "description", function: fns.truthy },
          },
          "op-id-casing": {
            given: "$.paths[*][*]",
            severity: "error",
            message: "#{{print('value')}} {{description}}",
            description: "camel case",
            then: { field: "operationId", function: fns.casing, functionOptions: { type: "camel" } },
          },
          "missing-summary": {
            given: "$.paths[*][*]",
            severity: "info",
            then: { field: "summary", function: fns.defined },
          },
        },
      },
      { "openapi.yaml": openapi },
      "openapi.yaml",
    )
    expect(results.length).toBeGreaterThan(5)
  })

  it("runs unresolved rules on the document as written, with @key, lodash and JSONPath fields", async () => {
    await compare(
      {
        formats: [formats.oas3],
        rules: {
          "raw-refs": {
            given: "$.paths[*][*].responses[*]",
            resolved: false,
            then: { field: "description", function: fns.truthy },
          },
          "path-keys": {
            given: "$.paths",
            resolved: false,
            then: { field: "@key", function: fns.pattern, functionOptions: { match: "^/[a-z/{}]+$" } },
          },
          "deep-field": {
            given: "$.components",
            then: { field: "$..type", function: fns.enumeration, functionOptions: { values: ["object", "array"] } },
          },
          "lodash-field": {
            given: "$",
            then: { field: "tags[0].description", function: fns.truthy },
          },
          unused: {
            given: "$.components.schemas",
            resolved: false,
            then: {
              function: fns.unreferencedReusableObject,
              functionOptions: { reusableObjectsLocation: "#/components/schemas" },
            },
          },
          "tags-sorted": {
            given: "$",
            then: { field: "tags", function: fns.alphabetical, functionOptions: { keyedBy: "name" } },
          },
          "required-properties": {
            given: "$.components.schemas[*]",
            then: {
              function: fns.schema,
              functionOptions: { schema: { type: "object", required: ["description"] } },
            },
          },
        },
      },
      { "openapi.yaml": openapi },
      "openapi.yaml",
    )
  })

  it("maps results into referenced files, reports their parser diagnostics and missing files", async () => {
    const entry = `openapi: 3.0.3
info: { title: Multi, version: "1" }
paths:
  /pets:
    get:
      responses:
        "200":
          $ref: "./responses.yaml#/Ok"
        "404":
          $ref: "./missing.yaml"
components:
  schemas:
    Pet:
      $ref: "./schemas/pet.json"
`
    const files = {
      "openapi.yaml": entry,
      "responses.yaml": `Ok:\n  description: ""\n  content:\n    application/json:\n      schema:\n        $ref: "./schemas/pet.json"\nOk: duplicate\n`,
      "schemas/pet.json": `{\n  "type": "object",\n  "properties": {\n    "name": { "type": "string", "description": "" },\n    "name": { "type": "string" }\n  }\n}\n`,
    }
    await compare(
      {
        formats: [formats.oas3],
        rules: {
          "response-description": {
            given: "$.paths..responses[*]",
            then: { field: "description", function: fns.truthy },
          },
          "property-description": {
            given: "$.components.schemas[*].properties[*]",
            then: { field: "description", function: fns.truthy },
          },
          "raw-pet": {
            given: "$.components.schemas.Pet",
            resolved: false,
            then: { field: "type", function: fns.defined },
          },
        },
      },
      files,
      "openapi.yaml",
    )
  })

  it("applies parserOptions to the entry's parser diagnostics and reports unrecognized formats", async () => {
    const text = "a: 1\na: 2\nb: [1,\n"
    await compare(
      {
        formats: [formats.oas3, formats.oas2],
        parserOptions: { duplicateKeys: "hint" },
        rules: { any: { given: "$", formats: [formats.oas3], then: { function: fns.truthy } } },
      },
      { "doc.yaml": text },
      "doc.yaml",
    )
    await compare(
      {
        parserOptions: { duplicateKeys: "off" },
        rules: { root: { given: "$", then: { field: "a", function: fns.falsy } } },
      },
      { "doc.yaml": "a: 1\na: 2\n" },
      "doc.yaml",
    )
  })

  it("walks without nimma's traversal zones where json-ref-resolver's dereference froze the document", async () => {
    const content = { content: { "application/json": { description: "no schema" } } }
    const parameters = (name: string) => [{ name, in: "header", ...content }]
    const document = (refs: boolean): string =>
      JSON.stringify({
        openapi: "3.0.3",
        paths: {
          "/books": {
            post: { parameters: parameters("a") },
            put: {
              parameters: parameters("b"),
              requestBody: refs ? { $ref: "#/components/requestBodies/B" } : content,
            },
            get: { responses: { 200: { description: "ok", ...content } } },
          },
          "/other": { patch: { parameters: parameters("c") } },
        },
        components: { requestBodies: { B: content } },
      })
    const given = [
      "$.paths[*][post,put,patch].requestBody.content[*]",
      "$.paths[*][get,post,put,patch,delete][parameters,responses][*].content[*]",
    ]
    for (const resolved of [true, false])
      for (const refs of [true, false]) {
        const definition = {
          formats: [formats.oas3],
          rules: { "content-schema": { given, resolved, then: { field: "schema", function: fns.truthy } } },
        }
        const results = await compare(definition, { "openapi.json": document(refs) }, "openapi.json")
        expect(results.length).toBeGreaterThan(2)
      }
  })

  it("expands scoped aliases for the detected formats", async () => {
    await compare(
      {
        formats: [formats.oas2, formats.oas3],
        aliases: {
          Operation: {
            description: "operations",
            targets: [
              { formats: [formats.oas2], given: ["$.paths[*][get,put]"] },
              { formats: [formats.oas3], given: ["$.paths[*][get,post]"] },
            ],
          },
        },
        rules: { "op-summary": { given: "#Operation", then: { field: "summary", function: fns.truthy } } },
      },
      { "openapi.yaml": openapi },
      "openapi.yaml",
    )
  })

  it("handles custom and async functions, result paths and documents that are not objects", async () => {
    const rules = {
      custom: { given: ["$", "$.info", "$.info.title"], then: { function: custom } },
      later: { given: "$.paths[*]", then: { function: later } },
    }
    await compare({ rules }, { "openapi.yaml": openapi }, "openapi.yaml")
    await compare({ rules }, { "list.yaml": "- 1\n- two\n" }, "list.yaml")
    await compare({ rules }, { "scalar.yaml": "just text\n" }, "scalar.yaml")
  })
})
