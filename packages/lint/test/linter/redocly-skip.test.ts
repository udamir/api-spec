import type { JsonPath, LintResult } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { skippedNodes, withoutSkipped } from "../../src/linter/redocly-skip.ts"

const result = (code: string, path: JsonPath, message = "m", source = "/api/a.yaml"): LintResult => ({
  code,
  message,
  path,
  severity: 1,
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
  source,
})

/** A result without a source. */
const sourceless = (code: string, path: JsonPath, message = "m"): LintResult => {
  const { source: _source, ...rest } = result(code, path, message)
  return rest
}

const typeError = (path: JsonPath, source = "/api/a.yaml"): LintResult =>
  result("struct", path, "Expected type `string` but got `integer`.", source)

const codes = (results: readonly LintResult[]): string[] =>
  results.map((item) => `${item.code} ${item.source ?? "-"}#/${item.path.join("/")}`)

describe("Redocly's skipped nodes", () => {
  it("are the parents of fields with a value of the wrong type, and nodes of the wrong type", () => {
    expect([
      ...skippedNodes([
        typeError(["info", "version"]),
        result("struct", ["servers"], "Expected type `ServerList` (array) but got `null`"),
        result("info-license", ["info"]),
        sourceless("struct", ["paths"], "Expected type `string` but got `integer`."),
      ]),
    ]).toEqual(["/api/a.yaml#/info", "/api/a.yaml#/servers"])
  })

  it("keep every result when no node is skipped, or the document is no version Redocly lints", async () => {
    const results = [result("info-license", ["info"])]
    expect(await withoutSkipped({ results, entry: "/api/a.yaml", read: () => ({}) })).toBe(results)
    const typed = [typeError(["info", "version"]), ...results]
    expect(await withoutSkipped({ results: typed, entry: "/api/a.yaml", read: () => ({ openapi: "2.0" }) })).toBe(typed)
  })

  it("drop the results of visitors on a skipped node and nested below it, in the entry and in referenced files", async () => {
    const documents: Record<string, unknown> = {
      "/api/a.yaml": {
        openapi: "3.0.3",
        info: { title: "t", version: 1 },
        servers: null,
        externalDocs: ["not an object"],
        paths: {
          "/a": { $ref: "./paths/../paths/a.yaml#/item" },
          "/b": { get: { summary: null, tags: ["x"], responses: { "200": { description: "ok" } } } },
          "/c": { $ref: "#/missing" },
          "/d": { $ref: "https://example.com/d.yaml" },
          "/e": { $ref: "/abs/e.yaml" },
          "/f": { $ref: "#/x-loop" },
          "/g": { $ref: "#/paths/~1b/get~zz/x" },
          "/h": { $ref: "#/paths/~1b/get/tags/0/x" },
        },
        "x-loop": { $ref: "#/x-loop" },
        components: {
          schemas: {
            Pet: {
              type: "object",
              required: ["id"],
              properties: { id: { type: "string", required: true }, name: { $ref: "#/components/schemas/Name" } },
              discriminator: { propertyName: "kind", mapping: { cat: "#/components/schemas/Name" } },
              allOf: [{ $ref: "#/components/schemas/Name" }],
            },
            Name: { type: "string" },
            Bad: { $ref: "%E0%A4%A.yaml" },
          },
        },
      },
      "/api/paths/a.yaml": { item: { get: { operationId: 5, description: "d" } } },
    }
    const results = [
      typeError(["info", "version"]),
      result("info-license", ["info"]),
      result("info-contact", ["info", "contact"]),
      result("no-empty-servers", ["servers"]),
      typeError(["paths", "/b", "get", "summary"]),
      result("operation-summary", ["paths", "/b", "get", "summary"]),
      result("operation-singular-tag", ["paths", "/b", "get", "tags"]),
      result("security-defined", ["paths", "/b", "get"]),
      result("operation-4xx-response", ["paths", "/b", "get", "responses"]),
      result("path-segment-plural", ["paths", "/b"]),
      typeError(["item", "get", "operationId"], "/api/paths/a.yaml"),
      result("operation-description", ["item", "get", "description"], "m", "/api/paths/a.yaml"),
      result("path-parameters-defined", ["item", "get", "parameters"], "m", "/api/paths/a.yaml"),
      typeError(["components", "schemas", "Pet", "properties", "id", "required"]),
      result("scalar-property-missing-example", ["components", "schemas", "Pet", "properties", "id"]),
      result("no-enum-type-mismatch", ["components", "schemas", "Pet", "properties", "id", "enum"]),
      result("rule/x", ["elsewhere"], "m", "/api/other.yaml"),
      sourceless("rule/y", ["info"]),
    ]
    const kept = await withoutSkipped({ results, entry: "/api/a.yaml", read: (source) => documents[source] })
    expect(codes(results.filter((item) => !kept.includes(item)))).toEqual([
      "info-license /api/a.yaml#/info",
      "info-contact /api/a.yaml#/info/contact",
      "operation-summary /api/a.yaml#/paths//b/get/summary",
      "operation-singular-tag /api/a.yaml#/paths//b/get/tags",
      "security-defined /api/a.yaml#/paths//b/get",
      "operation-4xx-response /api/a.yaml#/paths//b/get/responses",
      "operation-description /api/paths/a.yaml#/item/get/description",
      "path-parameters-defined /api/paths/a.yaml#/item/get/parameters",
      "no-enum-type-mismatch /api/a.yaml#/components/schemas/Pet/properties/id/enum",
    ])
  })

  it("walk lists whose item type depends on the item (Arazzo)", async () => {
    const documents: Record<string, unknown> = {
      "/api/a.yaml": {
        arazzo: "1.0.1",
        info: { title: "t", version: "1" },
        sourceDescriptions: [{ name: "api", type: "openapi", url: 5, description: "d" }],
        workflows: [],
      },
    }
    const results = [
      typeError(["sourceDescriptions", 0, "url"]),
      result("rule/z", ["sourceDescriptions", 0, "description"]),
      result("rule/z", ["info"]),
    ]
    const kept = await withoutSkipped({ results, entry: "/api/a.yaml", read: (source) => documents[source] })
    expect(codes(kept)).toEqual(["struct /api/a.yaml#/sourceDescriptions/0/url", "rule/z /api/a.yaml#/info"])
  })

  it("visit a node reached twice once per type", async () => {
    const shared = { type: "string", minLength: "1" }
    const documents: Record<string, unknown> = {
      "/api/a.yaml": {
        swagger: "2.0",
        definitions: { A: { properties: { x: shared } }, B: { properties: { y: shared } } },
      },
    }
    const results = [
      typeError(["definitions", "A", "properties", "x", "minLength"]),
      result("no-enum-type-mismatch", ["definitions", "A", "properties", "x"]),
      result("no-enum-type-mismatch", ["definitions", "B", "properties", "y"]),
    ]
    const kept = await withoutSkipped({ results, entry: "/api/a.yaml", read: (source) => documents[source] })
    expect(codes(kept)).toEqual([
      "struct /api/a.yaml#/definitions/A/properties/x/minLength",
      "no-enum-type-mismatch /api/a.yaml#/definitions/B/properties/y",
    ])
  })

  it("keep a result below a skipped place the walk does not reach", async () => {
    const documents: Record<string, unknown> = {
      "/api/a.yaml": { openapi: "3.0.3", info: { title: "t", version: "1" }, "x-a": { b: { c: 1 } } },
    }
    const results = [typeError(["x-a", "b", "c"]), result("rule/w", ["x-a", "b", "c", "d"])]
    const kept = await withoutSkipped({ results, entry: "/api/a.yaml", read: (source) => documents[source] })
    expect(kept).toEqual(results)
  })

  it("drop the visitors nested under a skipped Path Item, and keep the top-level ones below it", async () => {
    const documents: Record<string, unknown> = {
      "/api/a.yaml": {
        openapi: "3.1.0",
        info: { title: "t", version: "1" },
        paths: { "/ping": { summary: null, get: { responses: {} } } },
      },
    }
    const results = [
      typeError(["paths", "/ping", "summary"]),
      result("operation-operationId", ["paths", "/ping", "get", "operationId"]),
      result("security-defined", ["paths", "/ping", "get"]),
      result("operation-summary", ["paths", "/ping", "get", "summary"]),
      result("no-path-trailing-slash", ["paths", "/ping"]),
      result("no-ambiguous-paths", ["paths", "/ping"]),
    ]
    const kept = await withoutSkipped({ results, entry: "/api/a.yaml", read: (source) => documents[source] })
    expect(codes(kept)).toEqual([
      "struct /api/a.yaml#/paths//ping/summary",
      "operation-summary /api/a.yaml#/paths//ping/get/summary",
      "no-ambiguous-paths /api/a.yaml#/paths//ping",
    ])
  })

  it("drop the visitors of a node of the wrong type", async () => {
    const documents: Record<string, unknown> = {
      "/api/a.yaml": {
        openapi: "3.1.0",
        info: { title: "t", version: "1" },
        paths: { "/a": { get: null, put: { responses: null } } },
      },
    }
    const results = [
      result("struct", ["paths", "/a", "get"], "Expected type `Operation` (object) but got `null`"),
      result("struct", ["paths", "/a", "put", "responses"], "Expected type `Responses` (object) but got `null`"),
      result("security-defined", ["paths", "/a", "get"]),
      result("operation-2xx-response", ["paths", "/a", "put", "responses"]),
      result("security-defined", ["paths", "/a", "put"]),
      result("no-unsafe-markdown", ["paths", "/a", "put", "responses"]),
      // reported by a visitor of the operation above the skipped node, nested under its Path Item and the root
      result("operation-operationId", ["paths", "/a", "put", "responses"]),
    ]
    const kept = await withoutSkipped({ results, entry: "/api/a.yaml", read: (source) => documents[source] })
    expect(codes(kept)).toEqual([
      "struct /api/a.yaml#/paths//a/get",
      "struct /api/a.yaml#/paths//a/put/responses",
      "security-defined /api/a.yaml#/paths//a/put",
      "operation-operationId /api/a.yaml#/paths//a/put/responses",
    ])
  })

  it("drop the visitors below a paths key without a leading slash, which the walk does not visit", async () => {
    const shared = { get: { responses: {} } }
    const documents: Record<string, unknown> = {
      "/api/a.yaml": {
        openapi: "3.0.3",
        info: { title: "t", version: "1" },
        paths: { "pets/{id}": { get: { parameters: [{ $ref: "#/x" }] } }, ping: { $ref: "#/x-shared" }, "/a": shared },
        "x-shared": shared,
      },
    }
    const results = [
      result("struct", ["paths", "pets/{id}"], "Property `pets/{id}` is not expected here."),
      result("operation-operationId", ["paths", "pets/{id}", "get", "operationId"]),
      result("path-parameters-defined", ["paths", "pets/{id}", "get", "parameters"]),
      result("security-defined", ["paths", "pets/{id}", "get"]),
      result("no-ambiguous-paths", ["paths", "pets/{id}"]),
      // no place above has a type the rule visits
      result("operation-operationId", ["paths", "pets/{id}"]),
      result("security-defined", ["paths", "/a", "get"]),
    ]
    const kept = await withoutSkipped({ results, entry: "/api/a.yaml", read: (source) => documents[source] })
    expect(codes(kept)).toEqual([
      "struct /api/a.yaml#/paths/pets/{id}",
      "no-ambiguous-paths /api/a.yaml#/paths/pets/{id}",
      "security-defined /api/a.yaml#/paths//a/get",
    ])
  })

  it("drop the visitors of an operation behind a reference that does not resolve", async () => {
    const documents: Record<string, unknown> = {
      "/api/a.yaml": {
        openapi: "3.1.0",
        info: { title: "t", version: "1" },
        paths: { "/pets/{id}": { get: { $ref: "./missing.yaml#/get" }, put: { $ref: "#/x-missing" } } },
      },
    }
    const results = [
      result("no-unresolved-refs", ["paths", "/pets/{id}", "get"]),
      result("path-parameters-defined", ["paths", "/pets/{id}", "get", "parameters"]),
      result("path-parameters-defined", ["paths", "/pets/{id}", "put", "parameters"]),
      result("no-path-trailing-slash", ["paths", "/pets/{id}"]),
    ]
    const kept = await withoutSkipped({ results, entry: "/api/a.yaml", read: (source) => documents[source] })
    expect(codes(kept)).toEqual([
      "no-unresolved-refs /api/a.yaml#/paths//pets/{id}/get",
      "no-path-trailing-slash /api/a.yaml#/paths//pets/{id}",
    ])
  })

  it("keep the first walk of a place reached as two types", async () => {
    const documents: Record<string, unknown> = {
      "/api/a.yaml": {
        openapi: "3.1.0",
        info: { title: "t", version: "1" },
        paths: {
          "/a": {
            get: { responses: { "200": { description: "ok", headers: { X: { $ref: "#/components/parameters/P" } } } } },
          },
        },
        components: { parameters: { P: { name: "p", in: "query", deprecated: 5 } } },
      },
    }
    const results = [
      typeError(["components", "parameters", "P", "deprecated"]),
      result("parameter-description", ["components", "parameters", "P"]),
    ]
    const kept = await withoutSkipped({ results, entry: "/api/a.yaml", read: (source) => documents[source] })
    expect(codes(kept)).toEqual(["struct /api/a.yaml#/components/parameters/P/deprecated"])
  })
})
