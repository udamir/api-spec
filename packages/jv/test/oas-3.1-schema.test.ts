// The OpenAPI 3.1 document schema (Spectral's, vendored in test/fixtures/oas-3.1) on small documents with callbacks,
// path items, references and security schemes, against Ajv 2020 with ajv-errors (allErrors): the run-time evaluated
// properties of its `*-or-reference` definitions and of the security scheme's `allOf` of `if`/`then` types meet
// Ajv's `mergeNames` with `true` and with a variable a branch that did not run never declared. The linter's document-schema differential covers the schema at full size; this keeps the validator's
// own suite complete without the linter.

import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "vite-plus/test"
import { expectParity } from "./oracle.ts"

const FIXTURES = join(import.meta.dirname, "fixtures/oas-3.1")
const read = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(FIXTURES, name), "utf8")) as Record<string, unknown>

const references = [
  "dialect.schema.json",
  "meta.schema.json",
  "json-schema-2020-12.json",
  "json-schema-2020-12-validation.json",
]
  .map(read)
  .map((schema) => [String(schema["$id"]), schema] as const)

const info = { title: "t", version: "1" }
const response = { 200: { description: "ok" } }
const callbacks = { onEvent: { "{$request.body#/url}": { post: { responses: response } } } }

const documents = [
  { openapi: "3.1.0", info, paths: { "/a": { post: { callbacks, responses: response } } } },
  { openapi: "3.1.0", info, paths: {}, components: { pathItems: { shared: { get: { responses: response } } } } },
  { openapi: "3.1.0", info, paths: {}, components: { pathItems: { ref: { $ref: "#/components/pathItems/x" } } } },
  { openapi: "3.1.0", info, paths: {}, components: { pathItems: { bad: { get: { responses: response }, nope: 1 } } } },
  { openapi: "3.1.0", info, paths: { "/a": { post: { callbacks: { c: { e: { "x-a": 1, z: 1 } } } } } } },
  {
    openapi: "3.1.0",
    info,
    paths: {},
    components: {
      securitySchemes: {
        k: { type: "apiKey", name: "k", in: "header" },
        o: { type: "oauth2", flows: { implicit: { authorizationUrl: "https://a", scopes: {} } } },
        b: { type: "http", scheme: "bearer" },
        i: { type: "openIdConnect", openIdConnectUrl: "https://a" },
      },
    },
  },
]

describe("the OpenAPI 3.1 document schema", () => {
  it("validates documents as Ajv 2020 with ajv-errors does", () => {
    expectParity(read("index.json"), documents, ["draft2020-12"], Object.fromEntries(references))
  })
})
