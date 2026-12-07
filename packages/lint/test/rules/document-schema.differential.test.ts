// oasDocumentSchema on generated documents against spectral-rulesets' precompiled validators (Ajv code with
// ajv-errors): OpenAPI 2.0, 3.0, 3.1 and 3.2 documents built from valid ones and changed at random places, so the
// native `errorMessage` and the run-time evaluated properties of the 3.1/3.2 schemas (unevaluatedProperties next to
// oneOf, if/then, dependentSchemas and called definitions) meet their edge cases. FAST_LINT_RUNS sets the number of
// documents per version (FAST_LINT_FULL=1: 5,000).

import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { compare, type CaseContext } from "./oracle.ts"

const RUNS = Number(process.env["FAST_LINT_RUNS"] ?? (process.env["FAST_LINT_FULL"] === "1" ? 5000 : 300))

const info = { title: "t", version: "1", contact: { name: "c" }, license: { name: "MIT", identifier: "MIT" } }
const schema = { type: "object", properties: { a: { type: "string" } }, required: ["a"] }

const oas3 = (openapi: string): Record<string, unknown> => ({
  openapi,
  info,
  servers: [{ url: "https://x/{v}", variables: { v: { default: "1", enum: ["1"] } } }],
  paths: {
    "/a/{id}": {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
      get: {
        operationId: "a",
        tags: ["t"],
        parameters: [
          { name: "q", in: "query", schema: { type: "integer" }, style: "form", explode: true },
          { name: "h", in: "header", content: { "application/json": { schema } } },
          { $ref: "#/components/parameters/c" },
        ],
        requestBody: {
          content: { "multipart/form-data": { schema, encoding: { a: { contentType: "text/plain", style: "form" } } } },
        },
        responses: {
          200: {
            description: "ok",
            headers: { h: { schema: { type: "string" }, style: "simple" } },
            content: { "application/json": { schema: { $ref: "#/components/schemas/s" }, example: { a: "x" } } },
            links: { l: { operationId: "a", parameters: { id: "$response.body#/a" } } },
          },
          default: { $ref: "#/components/responses/r" },
        },
        callbacks: { cb: { "{$request.body#/u}": { post: { responses: { 200: { description: "x" } } } } } },
        security: [{ k: [] }],
      },
    },
  },
  webhooks: {
    w: { post: { requestBody: { content: { "text/plain": {} } }, responses: { 200: { description: "x" } } } },
  },
  components: {
    schemas: { s: { ...schema, discriminator: { propertyName: "a" }, xml: { name: "s" }, externalDocs: { url: "u" } } },
    parameters: { c: { name: "c", in: "cookie", schema: { type: "string" } } },
    responses: { r: { description: "r" } },
    examples: { e: { summary: "s", value: 1 } },
    securitySchemes: {
      k: { type: "apiKey", name: "k", in: "header" },
      o: { type: "oauth2", flows: { implicit: { authorizationUrl: "https://a", scopes: {} } } },
      b: { type: "http", scheme: "bearer" },
    },
  },
  tags: [{ name: "t", externalDocs: { url: "https://d" } }],
  "x-ext": 1,
})

const oas2 = {
  swagger: "2.0",
  info,
  host: "x",
  basePath: "/",
  schemes: ["https"],
  paths: {
    "/a": {
      get: {
        parameters: [
          { name: "q", in: "query", type: "string" },
          { name: "b", in: "body", schema },
        ],
        responses: {
          200: { description: "ok", schema: { $ref: "#/definitions/s" }, headers: { h: { type: "string" } } },
        },
      },
    },
  },
  definitions: { s: schema },
  securityDefinitions: {
    basic: { type: "basic" },
    apiKey: { type: "apiKey", name: "k", in: "header" },
    oauth2: { type: "oauth2", flow: "implicit", authorizationUrl: "https://a", scopes: {} },
  },
}

const BASES: readonly (readonly [unknown, readonly string[]])[] = [
  [oas2, ["oas2"]],
  [oas3("3.0.3"), ["oas3", "oas3_0"]],
  [oas3("3.1.0"), ["oas3", "oas3_1"]],
  [oas3("3.2.0"), ["oas3", "oas3_2"]],
]

const KEYS = ["x-a", "foo", "$ref", "schema", "content", "in", "style", "type", "name", "required", "identifier", "url"]
const VALUES: readonly unknown[] = [
  1,
  "x",
  true,
  null,
  [],
  {},
  { $ref: "#/components/schemas/s" },
  { foo: 1 },
  { type: "string" },
  "query",
  "path",
  "header",
  "cookie",
  "form",
  "matrix",
  "deepObject",
  "oauth2",
  "http",
  "basic",
  { name: "p", in: "query" },
  { schema: {}, content: {} },
  { description: "d" },
]

/** All object and array positions of a value (paths), in document order. */
const positions = (value: unknown, path: readonly (string | number)[] = []): (readonly (string | number)[])[] => {
  if (typeof value !== "object" || value === null) return []
  const entries: [string | number, unknown][] = Array.isArray(value)
    ? value.map((item, i): [number, unknown] => [i, item])
    : Object.entries(value)
  return [path, ...entries.flatMap(([key, item]) => positions(item, [...path, key]))]
}

type Edit = readonly [number, number, number, number]

/** Sets, adds or deletes a member at a chosen position of a copy. */
const applyEdit = (document: unknown, [where, action, key, value]: Edit): unknown => {
  const copy = structuredClone(document)
  const all = positions(copy)
  const path = all[where % all.length] ?? []
  let node: unknown = copy
  for (const step of path) node = Reflect.get(node as object, step)
  const container = node as Record<string, unknown>
  const members = Object.keys(container)
  const existing = members[key % Math.max(members.length, 1)]
  if (action === 0 && existing !== undefined) Reflect.deleteProperty(container, existing)
  else if (action === 1 && existing !== undefined) Reflect.set(container, existing, VALUES[value % VALUES.length])
  else Reflect.set(container, KEYS[key % KEYS.length] ?? "x", VALUES[value % VALUES.length])
  return copy
}

const editArb = fc.tuple(fc.nat(500), fc.nat(2), fc.nat(50), fc.nat(50))

describe("oasDocumentSchema on generated documents vs Spectral's precompiled validators", () => {
  for (const [base, formats] of BASES) {
    it(`${formats.at(-1)} documents`, async () => {
      let withResults = 0
      await fc.assert(
        fc.asyncProperty(fc.array(editArb, { minLength: 1, maxLength: 4 }), async (edits) => {
          const document = edits.reduce(applyEdit, base)
          const spec: CaseContext = { formats, data: document }
          const { expected, actual } = await compare("oasDocumentSchema", document, null, spec)
          if (expected !== "[]") withResults++
          expect(actual).toBe(expected)
        }),
        { numRuns: RUNS, seed: 20261207 },
      )
      console.log(`oasDocumentSchema ${formats.at(-1)}: ${RUNS} documents, ${withResults} with results`)
      expect(withResults).toBeGreaterThan(0)
    })
  }

  it("accepts the base documents", async () => {
    for (const [base, formats] of BASES) {
      const { expected, actual } = await compare("oasDocumentSchema", base, null, { formats, data: base })
      expect([formats, actual]).toEqual([formats, expected])
    }
  })
})
