import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { Resources } from "../../src/compile/resources.ts"
import { nullableAt, relaxRequired, resolvedView, preparedCopy } from "../../src/document/prepared-copy.ts"
import { rewriteNullable } from "../../src/results/schema-results.ts"
import type { ValidationError } from "../../src/core/types.ts"

const require = createRequire(import.meta.url)
const { Resolver } = require("@stoplight/json-ref-resolver") as {
  Resolver: new () => { resolve: (source: unknown) => Promise<{ result: unknown }> }
}

/** Document-mode resources: local pointers, with Spectral's cut and broken references. */
const resources = (root: unknown): Resources => new Resources(root, { idKey: null, cuts: true })

const view = (root: unknown): unknown => resolvedView(resources(root), root)

describe("resolvedView", () => {
  it("returns scalars and maps arrays", () => {
    expect(view(1)).toBe(1)
    expect(view(null)).toBeNull()
    expect(view([1, [2]])).toEqual([1, [2]])
  })

  it("replaces local references by their resolved targets, shared as json-ref-resolver shares them", async () => {
    const document = {
      a: { $ref: "#/definitions/item" },
      b: [{ $ref: "#/definitions/item" }],
      definitions: {
        item: { type: "object", properties: { id: { $ref: "#/definitions/id" } } },
        id: { type: "integer" },
      },
    }
    const resolved = view(document) as { a: unknown; b: unknown[]; definitions: { item: unknown } }
    expect(resolved).toEqual({
      a: { type: "object", properties: { id: { type: "integer" } } },
      b: [{ type: "object", properties: { id: { type: "integer" } } }],
      definitions: {
        item: { type: "object", properties: { id: { type: "integer" } } },
        id: { type: "integer" },
      },
    })
    expect(resolved.b[0]).toBe(resolved.a)
    expect(resolved).toEqual((await new Resolver().resolve(structuredClone(document))).result)
  })

  it("keeps cut, broken, external and non-string references as objects", async () => {
    const document = {
      node: { properties: { next: { $ref: "#/node" } } },
      broken: { $ref: "#/missing" },
      external: { $ref: "other.json#/a" },
      number: { $ref: 1, x: { $ref: "#/node/properties" } },
    }
    const resolved = view(document) as { node: unknown; number: { x: unknown } }
    expect(resolved).toEqual({
      node: { properties: { next: { $ref: "#/node" } } },
      broken: { $ref: "#/missing" },
      external: { $ref: "other.json#/a" },
      number: { $ref: 1, x: { next: { $ref: "#/node" } } },
    })
    expect(resolved.node).not.toBe(document.node)
    const local = { node: document.node, broken: document.broken, number: document.number }
    expect(view(local)).toEqual((await new Resolver().resolve(structuredClone(local))).result)
  })

  it("views a position below the root", () => {
    const document = { a: { b: { $ref: "#/c" } }, c: [1] }
    expect(resolvedView(resources(document), document.a)).toEqual({ b: [1] })
  })
})

/** A schema with readOnly and writeOnly properties, also under `not`. */
const relaxSample = () => ({
  type: "object",
  required: ["id", "secret", "name"],
  properties: {
    id: { type: "integer", readOnly: true },
    secret: { type: "string", writeOnly: true },
    name: { type: "string" },
    nested: { required: ["a"], properties: { a: { readOnly: true } } },
    list: { items: { readOnly: true }, required: "a" },
    text: { required: "a", properties: { a: { readOnly: true } } },
  },
  not: {
    required: ["id"],
    properties: { id: { readOnly: true }, deep: { required: ["x"], properties: { x: { readOnly: true } } } },
  },
})

describe("relaxRequired", () => {
  it("drops readOnly properties from required lists for requests", () => {
    const value = relaxSample()
    relaxRequired(value, true, false)
    expect(value.required).toEqual(["secret", "name"])
    expect(value.properties.nested).toEqual({ properties: { a: { readOnly: true } } })
    expect(value.properties.list).toEqual({ items: { readOnly: true }, required: "a" })
    expect(value.properties.text.required).toBe("a")
    expect(value.not).toEqual(relaxSample().not)
  })

  it("drops writeOnly properties from required lists for responses", () => {
    const value = relaxSample()
    relaxRequired(value, false, true)
    expect(value.required).toEqual(["id", "name"])
    expect(value.properties.nested.required).toEqual(["a"])
  })

  it("changes nothing outside requests and responses", () => {
    const value = relaxSample()
    relaxRequired(value, false, false)
    expect(value).toEqual(relaxSample())
    relaxRequired(true, true, true)
  })
})

describe("preparedCopy", () => {
  it("copies the schema and relaxes required properties", () => {
    const schema = { required: ["a"], properties: { a: { readOnly: true } }, "x-nullable": true }
    const copy = preparedCopy(schema, { oas2: false, readOnly: true, writeOnly: false })
    expect(copy).toEqual({ properties: { a: { readOnly: true } }, "x-nullable": true })
    expect(schema.required).toEqual(["a"])
  })

  it("for OpenAPI 2.0, drops a boolean required and rewrites x-nullable", () => {
    const schema = {
      required: true,
      type: "object",
      "x-nullable": true,
      properties: { a: { type: "string", "x-nullable": true }, b: { "x-nullable": false } },
    }
    expect(preparedCopy(schema, { oas2: true, readOnly: false, writeOnly: false })).toEqual({
      type: "object",
      nullable: true,
      properties: { a: { type: "string", nullable: true }, b: { "x-nullable": false } },
    })
    expect(schema.required).toBe(true)
    expect(preparedCopy({ required: true }, { oas2: false, readOnly: false, writeOnly: false })).toEqual({
      required: true,
    })
    expect(preparedCopy({ required: ["a"] }, { oas2: true, readOnly: false, writeOnly: false })).toEqual({
      required: ["a"],
    })
    expect(preparedCopy([{ required: true }], { oas2: true, readOnly: false, writeOnly: false })).toEqual([
      { required: true },
    ])
  })
})

/** What `rewriteNullable` decides on the copy of the resolved schema, for a type error at `schemaPath`. */
const onCopy = (doc: Resources, raw: unknown, schemaPath: string, oas2: boolean): boolean => {
  const copy = preparedCopy(resolvedView(doc, raw), { oas2, readOnly: false, writeOnly: false })
  const error = { keyword: "type", schemaPath, message: "must be string" } as unknown as ValidationError
  rewriteNullable(copy, [error])
  return error.message.endsWith(",null")
}

describe("nullableAt", () => {
  /** Every pointer of the resolved tree below the root (objects and arrays, references followed once) and below it. */
  const pointers = (value: unknown, at: string, out: string[], depth: number): string[] => {
    out.push(at)
    if (depth === 0 || typeof value !== "object" || value === null) return out
    for (const [key, item] of Object.entries(value))
      pointers(item, `${at}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`, out, depth - 1)
    return out
  }

  it("decides as rewriteNullable on the copy of the resolved schema, for every position", () => {
    const document = {
      definitions: {
        Nullable: { type: "string", "x-nullable": true, nullable: false },
        Pet: {
          type: "object",
          "x-nullable": true,
          properties: {
            name: { $ref: "#/definitions/Nullable" },
            tag: { type: "string", nullable: true },
            "x-nullable": { type: "string", "x-nullable": true },
            nested: { properties: { deep: { "x-nullable": true, type: "integer" } } },
            alias: { $ref: "#/definitions/Alias" },
            self: { $ref: "#/definitions/Pet" },
            broken: { $ref: "#/definitions/Missing" },
            remote: { $ref: "other.json#/x" },
          },
          additionalProperties: { "x-nullable": true },
          items: { "x-nullable": true },
          not: { nullable: true, "x-nullable": true },
          allOf: [{ "x-nullable": true }],
          dependencies: { a: { "x-nullable": true }, b: ["c"] },
          patternProperties: { "^x": { "x-nullable": true } },
          "x-custom": { "x-nullable": true, nullable: true },
          example: { "x-nullable": true },
          __proto__: { nullable: true },
        },
        Alias: { $ref: "#/definitions/Nullable" },
        List: [{ nullable: true }],
      },
    }
    const own = JSON.parse(
      '{ "__proto__": { "nullable": true, "type": "string" }, "properties": { "__proto__": { "x-nullable": true } } }',
    )
    Object.assign(document.definitions, { Own: own })
    const doc = resources(document)
    const raws = [own, document.definitions.Pet, document.definitions.Alias, document.definitions.Nullable, document, 1]
    for (const raw of raws)
      for (const at of pointers(resolvedView(doc, raw), "", [], 6))
        for (const schemaPath of [`#${at}/type`, `${at}/type`, "#", "#/type"])
          for (const oas2 of [false, true])
            expect([schemaPath, oas2, nullableAt(doc, raw, schemaPath, oas2)]).toEqual([
              schemaPath,
              oas2,
              onCopy(doc, raw, schemaPath, oas2),
            ])
  })
})
