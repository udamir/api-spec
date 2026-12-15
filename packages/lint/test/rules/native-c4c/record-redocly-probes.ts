// Records Redocly CLI 2.87.0's problems on hand-written probes of its example rules (the CLI run as a black box): the
// behaviours the `redocly` preset of `@api-spec/jv/examples` reproduces (ajv-errors' `errorMessage` ignored, `u`-flag
// patterns, keywords next to `$ref` applied in OpenAPI 3.0 and 3.1, closed objects next to a `$ref`) and the known
// differences that remain.
//
//   node --conditions=source packages/lint/test/rules/native-c4c/record-redocly-probes.ts
//
// Writes packages/lint/test/rules/fixtures/redocly-probes/cases.json.

import { mkdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { runRedocly, tempFile } from "./support.ts"
import type { RedoclyCase } from "./convert-redocly-tests.ts"

const OUT = resolve(import.meta.dirname, "../fixtures/redocly-probes")
const MEDIA = { "no-invalid-media-type-examples": "error" }
const SCHEMA = { "no-invalid-schema-examples": "error" }

/** A document with one media type whose examples are the members of `Probe`, one per example. */
const mediaProbe = (version: string, examples: string, properties: string, schemas = ""): string => `openapi: ${version}
info: { title: probe, version: "1" }
paths:
  /a:
    post:
      requestBody:
        content:
          application/json:
            schema: { $ref: "#/components/schemas/Probe" }
            examples:
${examples}
      responses:
        "200": { description: ok }
components:
  schemas:
    S: { type: string }
    N: { type: number }
    O: { type: object }
    X: { type: object, properties: { a: { type: string } } }
${schemas}    Probe:
      type: object
      properties:
${properties}`

const CORRECTIONS_EXAMPLES = `              msg: { value: { msg: 1 } }
              word: { value: { word: "abc" } }
              short: { value: { short: "abcdef" } }
              req: { value: { req: {} } }
              merged: { value: { merged: { a: "x", b: "y" } } }
              inAllOf: { value: { inAllOf: { a: "x", b: "y", c: 1 } } }
              described: { value: { described: { a: "x", c: 1 } } }
              bound: { value: { bound: 5 } }
              deep: { value: { deep: { a: "x", b: "y" } } }`

const corrections = (version: string, bound: string): string =>
  mediaProbe(
    version,
    CORRECTIONS_EXAMPLES,
    `        msg: { type: string, errorMessage: "CUSTOM-ERROR-MESSAGE" }
        word: { type: string, pattern: "^\\\\p{L}+$" }
        short: { $ref: "#/components/schemas/S", maxLength: 2 }
        req: { $ref: "#/components/schemas/O", required: [a] }
        merged: { $ref: "#/components/schemas/X", properties: { b: { type: string } } }
        inAllOf: { allOf: [{ $ref: "#/components/schemas/X", properties: { b: { type: string } } }] }
        described: { $ref: "#/components/schemas/X", description: d }
        bound: ${bound}
        deep: { $ref: "#/components/schemas/Y" }
`,
    `    Y: { $ref: "#/components/schemas/X", properties: { b: { type: string } } }
`,
  )

const PROBES: readonly { name: string; document: string; rules: Record<string, string> }[] = [
  {
    name: "OpenAPI 3.0: errorMessage ignored, u-flag patterns, $ref siblings applied, closed objects next to a $ref",
    document: corrections("3.0.3", `{ $ref: "#/components/schemas/N", maximum: 5, exclusiveMaximum: true }`),
    rules: MEDIA,
  },
  {
    name: "OpenAPI 3.1: errorMessage ignored, u-flag patterns, $ref siblings applied, closed objects next to a $ref",
    document: corrections("3.1.0", `{ $ref: "#/components/schemas/N", exclusiveMaximum: 5 }`),
    rules: MEDIA,
  },
  {
    name: "OpenAPI 3.0: a sibling nullable without type is Ajv's compile error",
    document: `openapi: 3.0.3
info: { title: probe, version: "1" }
paths:
  /a:
    post:
      requestBody:
        content:
          application/json:
            schema: { $ref: "#/components/schemas/S", nullable: true }
            example: null
      responses:
        "200": { description: ok }
components:
  schemas:
    S: { type: string }
`,
    rules: MEDIA,
  },
  {
    name: "OpenAPI 3.0: a schema example checked against a keyword next to a property's $ref",
    document: `openapi: 3.0.3
info: { title: probe, version: "1" }
paths: {}
components:
  schemas:
    S: { type: string }
    Probe:
      type: object
      properties:
        short: { $ref: "#/components/schemas/S", maxLength: 2 }
      example: { short: "abcdef" }
`,
    rules: SCHEMA,
  },
  {
    name: "an extra member rejected by a closed $ref target and by the closed schema next to the $ref",
    document: mediaProbe(
      "3.1.0",
      `              extra: { value: { merged: { a: "x", b: "y", c: 1 } } }`,
      `        merged: { $ref: "#/components/schemas/X", properties: { b: { type: string } } }
`,
    ),
    rules: MEDIA,
  },
  {
    name: "closed $ref targets of anyOf, oneOf and not branches",
    document: mediaProbe(
      "3.1.0",
      `              oneOfPure: { value: { oneOfPure: { a: "x", c: 1 } } }
              oneOfProps: { value: { oneOfProps: { a: "x", b: "y", c: 1 } } }
              anyOfProps: { value: { anyOfProps: { a: "x", b: "y", c: 1 } } }
              allOfProps: { value: { allOfProps: { a: "x", b: "y", c: 1 } } }
              notProps: { value: { notProps: { a: "x", b: "y" } } }`,
      `        oneOfPure: { oneOf: [{ $ref: "#/components/schemas/X" }] }
        oneOfProps: { oneOf: [{ $ref: "#/components/schemas/X", properties: { b: { type: string } } }] }
        anyOfProps: { anyOf: [{ $ref: "#/components/schemas/X", properties: { b: { type: string } } }] }
        allOfProps: { allOf: [{ $ref: "#/components/schemas/X", properties: { b: { type: string } } }] }
        notProps: { not: { $ref: "#/components/schemas/X", properties: { b: { type: string } } } }
`,
    ),
    rules: MEDIA,
  },
]

const cases: RedoclyCase[] = PROBES.map(({ name, document, rules }) => ({
  file: "probes",
  name,
  document,
  rules,
  snapshot: null,
  expected: runRedocly([tempFile("doc.yaml", document)], rules)
    .filter((problem) => Object.hasOwn(rules, problem.rule))
    .map(({ file: _file, ...rest }) => rest),
}))

mkdirSync(OUT, { recursive: true })
writeFileSync(join(OUT, "cases.json"), `${JSON.stringify(cases, null, 1)}\n`)
// oxlint-disable-next-line no-console -- a script's summary
console.log(`${cases.length} cases, ${cases.reduce((n, c) => n + c.expected.length, 0)} problems`)
