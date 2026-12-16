import type { JsonObject } from "../../src/core/base.ts"
import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { traverse, type Visit } from "../../src/compile/schema-walk.ts"

const require = createRequire(import.meta.url)
/** json-schema-traverse's `pre` arguments: schema, pointer, root, parent pointer, parent keyword, parent, key. */
type PreArguments = [
  schema: JsonObject,
  pointer: string,
  root: unknown,
  parentPointer: string | undefined,
  parentKeyword: string | undefined,
  parent: JsonObject | undefined,
  key: string | number | undefined,
]
type Pre = (...args: PreArguments) => void
const jsonSchemaTraverse = createRequire(require.resolve("ajv"))("json-schema-traverse") as (
  schema: unknown,
  options: { allKeys?: boolean },
  callback: Pre,
) => void

const visitsOf = (schema: unknown, allKeys: boolean): Visit[] => {
  const visits: Visit[] = []
  traverse(schema, allKeys, (visit) => visits.push(visit))
  return visits
}

const referenceVisits = (schema: unknown, allKeys: boolean): Visit[] => {
  const visits: Visit[] = []
  jsonSchemaTraverse(schema, { allKeys }, (...[node, pointer, , parentPointer, parentKeyword, parent, key]) =>
    visits.push({ schema: node, pointer, parentPointer, parentKeyword, parent, key }),
  )
  return visits
}

/** Same visits as json-schema-traverse 1.0.0 (same objects, in the same order). */
const expectSameVisits = (schema: unknown, allKeys: boolean): Visit[] => {
  const ours = visitsOf(schema, allKeys)
  const reference = referenceVisits(schema, allKeys)
  expect(ours).toEqual(reference)
  ours.forEach((visit, i) => {
    expect(visit.schema).toBe(reference[i]?.schema)
    expect(visit.parent).toBe(reference[i]?.parent)
  })
  return ours
}

const SCHEMA = {
  $id: "root",
  type: "object",
  properties: { "a/b~c": { type: "string" }, list: { items: [{ type: "integer" }, { $ref: "#/$defs/x" }] } },
  patternProperties: { "^x-": { not: { type: "null" } } },
  additionalProperties: { anyOf: [{ type: "string" }, true, { minimum: 1 }] },
  dependencies: { a: ["b"], c: { required: ["d"] } },
  // oxlint-disable-next-line unicorn/no-thenable -- the JSON Schema `then` keyword
  $defs: { x: { if: { const: 1 }, then: { enum: [1] }, else: { contains: { type: "number" } } } },
  definitions: { y: { propertyNames: { maxLength: 3 }, additionalItems: false, oneOf: [{}] } },
  allOf: [{ items: { default: { type: "string" } } }],
  default: { type: "object" },
  enum: [{ type: "string" }],
  const: { properties: {} },
  example: { nested: { type: "string" } },
  "x-ext": [{ type: "string" }],
  oneOf: "not an array",
  properties2: { a: {} },
}

describe("traverse", () => {
  it("visits the schema objects of keywords as json-schema-traverse does", () => {
    const visits = expectSameVisits(SCHEMA, false)
    expect(visits.map((v) => v.pointer)).toEqual([
      "",
      "/properties/a~1b~0c",
      "/properties/list",
      "/properties/list/items/0",
      "/properties/list/items/1",
      "/patternProperties/^x-",
      "/patternProperties/^x-/not",
      "/additionalProperties",
      "/additionalProperties/anyOf/0",
      "/additionalProperties/anyOf/2",
      "/dependencies/c",
      "/$defs/x",
      "/$defs/x/if",
      "/$defs/x/then",
      "/$defs/x/else",
      "/$defs/x/else/contains",
      "/definitions/y",
      "/definitions/y/propertyNames",
      "/definitions/y/oneOf/0",
      "/allOf/0",
      "/allOf/0/items",
    ])
    expect(visits[0]).toEqual({
      schema: SCHEMA,
      pointer: "",
      parentPointer: undefined,
      parentKeyword: undefined,
      parent: undefined,
      key: undefined,
    })
    expect(visits[1]).toMatchObject({ parentPointer: "", parentKeyword: "properties", parent: SCHEMA, key: "a/b~c" })
    expect(visits[4]).toMatchObject({ parentPointer: "/properties/list", parentKeyword: "items", key: 1 })
    expect(visits[6]).toMatchObject({ parentPointer: "/patternProperties/^x-", parentKeyword: "not", key: undefined })
  })

  it("with allKeys, visits every member except the skipped keywords", () => {
    const visits = expectSameVisits(SCHEMA, true)
    expect(visits.map((v) => v.pointer)).toEqual([
      "",
      "/properties/a~1b~0c",
      "/properties/list",
      "/properties/list/items/0",
      "/properties/list/items/1",
      "/patternProperties/^x-",
      "/patternProperties/^x-/not",
      "/additionalProperties",
      "/additionalProperties/anyOf/0",
      "/additionalProperties/anyOf/2",
      "/dependencies/c",
      "/$defs/x",
      "/$defs/x/if",
      "/$defs/x/then",
      "/$defs/x/else",
      "/$defs/x/else/contains",
      "/definitions/y",
      "/definitions/y/propertyNames",
      "/definitions/y/oneOf/0",
      "/allOf/0",
      "/allOf/0/items",
      "/example",
      "/example/nested",
      "/properties2",
      "/properties2/a",
    ])
  })

  it("visits nothing for non-object roots", () => {
    for (const root of [null, true, 1, "s", [{ type: "string" }]]) {
      expect(visitsOf(root, true)).toEqual([])
      expect(referenceVisits(root, true)).toEqual([])
    }
  })

  it("skips non-object members of props keywords", () => {
    expectSameVisits({ properties: null, $defs: "x", definitions: [{ a: 1 }], not: [{}], items: 1 }, true)
    expect(visitsOf({ properties: null, $defs: "x", definitions: [{ a: 1 }] }, true)).toHaveLength(1)
  })
})
