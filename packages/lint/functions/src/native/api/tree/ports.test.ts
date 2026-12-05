// Places the rule tests of the v1 rules do not reach, checked port against v1 rule by the harness.
import { Sink, adaptNative, runTree } from "@aspec/lint-engine/tree"
import { builtinTree } from "@aspec/lint-kinds"
import { detectFormats, treeKey } from "@aspec/lint-model"
import { describe, expect, it } from "vite-plus/test"
import { openapi, runBoth, runNative } from "../../../../test/native-api-support.ts"
import { API_RULES } from "../registry.ts"
import { referencedFrom, type Place } from "./nav.ts"

const rule = (id: string) => {
  const found = API_RULES[id]
  if (found === undefined) throw new Error(id)
  return found
}

const place = (path: string[], value: unknown, parent?: Place): Place => ({
  kind: "k",
  key: path.at(-1),
  value,
  path,
  parent: () => parent,
})

describe("the tree ports", () => {
  it("find the `$ref` site a node was reached through, not a parent it is written below", () => {
    const site = place(["paths", "/a"], { $ref: "#/x", get: {} })
    expect(referencedFrom(place(["x", "get"], {}, site))).toBe(site)
    expect(referencedFrom(place(["paths", "/a", "get"], {}, site))).toBeUndefined()
  })

  it("natively check operations of `paths` only, and the keys of a `paths` object only", () => {
    const params = [
      { name: "a", in: "query" },
      { name: "a", in: "query" },
    ]
    const doc = openapi("3.1.0", { webhooks: { hook: { post: { parameters: params } } } })
    expect(runNative(rule("operation-parameters"), doc)).toEqual([])
    expect(runNative(rule("path-keys-no-trailing-slash"), openapi("3.1.0", { paths: ["/a/"] }))).toEqual([])
  })

  it("check a boolean parameter by its schema in OpenAPI 3.x, by its type in 2.0", () => {
    const parameter = { name: "flag", in: "query", type: "boolean" }
    const doc3 = openapi("3.0.3", { paths: { "/a": { get: { parameters: [parameter] } } } })
    expect(runBoth(rule("boolean-parameter-prefixes"), doc3)).toEqual({ native: [], redocly: [] })
  })

  it("check a component reached in both scopes (a callback inverts them) once", () => {
    const operation = {
      parameters: [{ $ref: "#/components/parameters/P" }],
      responses: { "404": { $ref: "#/components/responses/R" } },
    }
    const doc = openapi("3.1.0", {
      paths: { "/a": { get: { ...operation, callbacks: { cb: { "{$url}": { post: operation } } } } } },
      components: {
        parameters: { P: { name: "p", in: "query", schema: { type: "array" } } },
        responses: { R: { description: "r" } },
      },
    })
    expect(runNative(rule("array-parameter-serialization"), doc)).toEqual([
      '/components/parameters/P Array parameter "p" does not set both "style" and "explode"',
    ])
    expect(runNative(rule("operation-4xx-problem-details-rfc7807"), doc)).toEqual([
      '/components/responses/R@key Response "404" has no "application/problem+json" content',
    ])
  })
})

describe("the collector ports (stage T2)", () => {
  it("exist for every rule of the group under both profiles", () => {
    for (const [id, implementation] of Object.entries(API_RULES))
      for (const profile of ["native", "redocly"] as const)
        expect(implementation.create({ profile, options: {}, facets: [null], alias: null }).tree, id).toBeDefined()
  })

  it("run without the bundle's facts (the walk of a resolved tree has none)", () => {
    const doc = openapi("3.0.3", {
      paths: { "/a": { get: { parameters: [{ $ref: "#/components/parameters/P" }], responses: {} } } },
      components: {
        parameters: { P: { name: "p", in: "query", description: "d" } },
        schemas: { A: { discriminator: { propertyName: "k", mapping: { x: "X" } } } },
      },
    })
    const lines = (id: string): string[] => {
      const sink = new Sink()
      const created = rule(id).create({ profile: "redocly", options: {}, facets: [null], alias: null })
      runTree({
        rules: [adaptNative(created)],
        tree: builtinTree(treeKey(detectFormats(doc))),
        root: doc,
        sink,
        sinkTree: "model-raw",
      })
      return sink.results.map((result) => `${result.path.join("/")} ${result.message}`)
    }
    expect(lines("component-name-unique")).toEqual([])
    expect(lines("no-unresolved-refs")).toEqual([
      "components/schemas/A/discriminator/mapping/x Discriminator mapping value 'X' does not point to an existing schema component.",
    ])
    expect(lines("spec-strict-refs")).toEqual([])
    expect(lines("no-$ref-siblings")).toEqual([])
  })

  it("leave a `$ref` in an extension whose target is no object to the other checks", () => {
    const doc = openapi("3.0.3", { info: { title: "t", version: "1", "x-a": { $ref: "#/info/title" } } })
    expect(runNative(rule("spec-strict-refs"), doc)).toEqual([])
  })

  it("collect the operations of Redocly's `x-webhooks` once, those with an id", () => {
    const shared = { operationId: "a", responses: {} }
    const doc = openapi("3.0.3", {
      paths: { "/a": { get: shared } },
      "x-webhooks": { hook: { post: shared, put: { responses: {} } }, other: { get: { operationId: "a" } } },
    })
    expect(
      runNative(rule("operation-operationId-unique"), doc, { profile: "redocly", facets: [null, "x-webhooks"] }),
    ).toEqual(["/x-webhooks/other/get/a Every operation must have a unique `operationId`."])
  })
})
