/* oxlint-disable unicorn/no-thenable -- declarative rules name their checks `then` */
import type { ModelNode } from "../../../src/core/index.ts"
import { buildModel } from "../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { oas, proto, run } from "../assert-support.ts"
import { compileCheck, failuresOf } from "../../../src/rules/assert/compile.ts"
import { declarativeRule } from "../../../src/rules/assert/rule.ts"
import { fieldPath, propertyPath } from "../../../src/rules/assert/subject.ts"
import { AssertionDefinitionError } from "../../../src/rules/assert/types.ts"

/** The `$ref`s as written of two fields of the petstore (a stand-in for the engine's `writtenRef`). */
const written = (at: ModelNode | readonly (string | number)[]) => {
  const path = Array.isArray(at) ? at.join("/") : ""
  if (path === "components/schemas/Pet/properties/id") return { source: "pet.yaml", path: [], ref: "./id.yaml" }
  if (path === "components/schemas/Pet/properties/owner") return { source: null, path: [], ref: "./owner.yaml" }
  return undefined
}

const P = '#{{print("property")}}'
const V = '#{{print("value")}}'

const petstore = oas(
  {
    "/pets": {
      get: {
        operationId: "listPets",
        summary: "List pets.",
        parameters: [{ name: "limit", in: "query", required: true, schema: { type: "integer" } }],
        responses: {
          "200": {
            description: "OK",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } },
          },
        },
      },
      post: {
        operationId: "listPets",
        deprecated: true,
        requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } } },
        responses: { "201": { description: "Created" } },
      },
    },
  },
  {
    schemas: {
      Pet: {
        type: "object",
        title: "Animal",
        required: ["id"],
        properties: { id: { type: "string", enum: ["a"] }, owner: { $ref: "#/components/schemas/Owner" } },
      },
      Owner: { type: "object", properties: { id: { type: "integer" } } },
      Orphan: { type: "object" },
    },
  },
  { title: "Pets", version: "1.0.0" },
)

describe("subjects and where they are written", () => {
  it("reports canonical properties at their member, key-named ones at the node", () => {
    expect(run({ on: "Api", then: { property: "name", pattern: "^x" } }, petstore)).toEqual([
      `/info/title ${V} must match the pattern "^x"`,
    ])
    expect(run({ on: "Api", then: { property: "version", enum: ["2"] } }, petstore)).toEqual([
      `/info/version ${V} must be equal to one of the allowed values: "2"`,
    ])
    expect(run({ on: "Api", then: { property: "description", defined: true } }, petstore)).toEqual([
      `/info/description ${P}must be defined`,
    ])
    expect(run({ on: "Type", then: { property: "name", pattern: "^O" } }, petstore)).toEqual([
      `/components/schemas/Pet "Pet" must match the pattern "^O"`,
    ])
    expect(run({ on: "oas:Parameter", then: { property: "name", pattern: "^x" } }, petstore)).toEqual([
      `/paths//pets/get/parameters/0/name ${V} must match the pattern "^x"`,
    ])
    expect(run({ on: "EnumValue", then: { property: "name", pattern: "^x" } }, petstore)).toEqual([
      `/components/schemas/Pet/properties/id/enum/0 ${V} must match the pattern "^x"`,
    ])
    expect(
      run({ on: "oas:Operation", when: { method: "get" }, then: { property: "description", defined: true } }, petstore),
    ).toEqual([`/paths//pets/get/description ${P}must be defined`])
  })

  it("finds the written member of every canonical property", () => {
    const model = buildModel(petstore)
    const node = (kind: string, pointer: string): ModelNode => {
      const found = model.nodes(kind).find((candidate) => candidate.pointer() === pointer)
      if (found === undefined) throw new Error(pointer)
      return found
    }
    const get = node("oas:Operation", "/paths/~1pets/get")
    const post = node("oas:Operation", "/paths/~1pets/post")
    const parameter = node("oas:Parameter", "/paths/~1pets/get/parameters/0")
    const id = node("Field", "/components/schemas/Pet/properties/id")
    expect(propertyPath(get, "name", "listPets")).toEqual(["operationId"])
    expect(propertyPath(get, "description", "List pets.")).toEqual(["summary"])
    expect(propertyPath(get, "description", "other")).toEqual([])
    expect(propertyPath(post, "deprecated", true)).toEqual(["deprecated"])
    expect(propertyPath(get, "deprecated", false)).toEqual([])
    expect(propertyPath(parameter, "required", true)).toEqual(["required"])
    expect(propertyPath(id, "required", true)).toEqual([])
    expect(propertyPath(parameter, "type", "integer")).toEqual(["schema", "type"])
    expect(propertyPath(id, "rawType", "string")).toEqual(["type"])
    expect(propertyPath(get, "path", "/pets")).toEqual([])
    expect(propertyPath(get, "method", "get")).toEqual([])
    expect(propertyPath(get, "direction", undefined)).toEqual([])
    expect(propertyPath(get, "name", "nothing")).toEqual([])
    expect(propertyPath(get, "name", undefined)).toEqual(["operationId"])
    expect(propertyPath(id, "name", undefined)).toEqual([])
    expect(propertyPath(get, "type", undefined)).toEqual([])
    expect(propertyPath(get, "rawType", undefined)).toEqual([])
    const root = model.root()
    expect(root === undefined ? undefined : propertyPath(root, "deprecated", undefined)).toEqual([])
    const protoModel = buildModel(proto())
    const methods = protoModel.nodes("proto:Method")
    const [getPet, otherPet] = methods
    if (getPet === undefined || otherPet === undefined) throw new Error("methods")
    expect(propertyPath(getPet, "deprecated", true)).toEqual(["options", "deprecated"])
    expect(propertyPath(otherPet, "deprecated", true)).toEqual(["deprecation"])
    expect(propertyPath(getPet, "path", "/v1/pets/{id}")).toEqual(["http", "path"])
    expect(propertyPath(getPet, "method", "get")).toEqual(["http", "method"])
    expect(propertyPath(otherPet, "path", undefined)).toEqual([])
    const reference = protoModel.nodes("proto:Field").find((field) => field.key === "name")
    expect(reference === undefined ? [] : propertyPath(reference, "required", false)).toEqual(["presence"])
  })

  it("reads raw members by name, dot path, JSON pointer or @key", () => {
    expect(fieldPath("a.b")).toEqual(["a", "b"])
    expect(fieldPath("/a~1b/c~0d")).toEqual(["a/b", "c~d"])
    expect(fieldPath("@key")).toBe("@key")
    expect(run({ on: "Api", then: { field: "info.version", pattern: "^2" } }, petstore)).toEqual([
      `/info/version ${V} must match the pattern "^2"`,
    ])
    expect(run({ on: "Api", then: { field: "/info/title", pattern: "^x" } }, petstore)).toEqual([
      `/info/title ${V} must match the pattern "^x"`,
    ])
    expect(run({ on: "Type", then: { field: "@key", pattern: "^O" } }, petstore)).toEqual([
      `/components/schemas/Pet "Pet" must match the pattern "^O"`,
    ])
  })

  it("skips properties the node's format or kind does not have", () => {
    expect(run({ on: "oas:Response", then: { property: "deprecated", const: true } }, petstore)).toEqual([])
    expect(run({ on: "oas:Response", when: { deprecated: false }, then: { truthy: false } }, petstore)).toEqual([])
    expect(run({ on: "oas:Response", when: { not: { deprecated: true } }, then: { truthy: false } }, petstore)).toEqual(
      [],
    )
    expect(run({ on: "EnumValue", then: { property: "description", defined: true } }, petstore)).toEqual([])
  })
})

describe("check structure", () => {
  it("applies canonical property shorthands, `not`, `formats` and `message`", () => {
    expect(
      run({ on: "oas:Operation", when: { deprecated: true }, then: { field: "x-sunset", defined: true } }, petstore),
    ).toEqual([`/paths//pets/post/x-sunset ${P}must be defined`])
    expect(run({ on: "oas:Operation", when: { method: { enum: ["post"] } }, then: { falsy: true } }, petstore)).toEqual(
      [`/paths//pets/post ${P}must be falsy`],
    )
    expect(run({ on: "oas:Operation", then: { not: { deprecated: true } } }, petstore)).toEqual([
      `/paths//pets/post ${P}must not satisfy {"deprecated":true}`,
    ])
    expect(run({ on: "Field", then: { formats: ["asyncapi"], property: "name", pattern: "^x" } }, petstore)).toEqual([])
    expect(run({ on: "Field", then: { formats: ["oas3_1"], property: "name", pattern: "^i" } }, petstore)).toEqual([
      `/components/schemas/Pet/properties/owner "owner" must match the pattern "^i"`,
    ])
    expect(run({ on: "Api", then: { property: "name", pattern: "^x", message: "Bad title" } }, petstore)).toEqual([
      "/info/title Bad title",
    ])
    expect(run({ on: "Api", then: { name: { pattern: "^P" }, version: "1.0.0" } }, petstore)).toEqual([])
    expect(run({ on: "oas:Response", then: { deprecated: true } }, petstore)).toEqual([])
    expect(run({ on: "oas:Response", then: { property: "deprecated", const: true, message: "m" } }, petstore)).toEqual(
      [],
    )
  })

  it("checks references", () => {
    expect(run({ on: "Type", then: { references: "used" } }, petstore)).toEqual([
      "/components/schemas/Orphan {{path}} is not referenced",
    ])
    expect(run({ on: "Type", then: { references: "unused" } }, petstore)).toEqual([
      "/components/schemas/Pet {{path}} must not be referenced",
      "/components/schemas/Owner {{path}} must not be referenced",
    ])
    const broken = oas(
      {},
      {
        schemas: {
          A: {
            properties: {
              b: { $ref: "#/components/schemas/Nope" },
              c: { $ref: "other.yaml#/X" },
              d: { $ref: "#%E0" },
              e: { $ref: "#/components/schemas/A" },
              f: { type: "string" },
            },
          },
        },
      },
    )
    expect(run({ on: "Field", then: { references: "resolvable" } }, broken)).toEqual([
      '/components/schemas/A/properties/b Reference "#/components/schemas/Nope" cannot be resolved',
      '/components/schemas/A/properties/c Reference "other.yaml#/X" cannot be resolved',
      '/components/schemas/A/properties/d Reference "#%E0" cannot be resolved',
    ])
    expect(run({ on: "Field", then: { ref: true } }, petstore)).toEqual([
      `/components/schemas/Pet/properties/id ${P}must be a reference`,
      `/components/schemas/Owner/properties/id ${P}must be a reference`,
    ])
    expect(run({ on: "Field", then: { ref: false } }, petstore)).toEqual([
      `/components/schemas/Pet/properties/owner ${P}must not be a reference`,
    ])
    expect(run({ on: "Field", then: { ref: "Owner$" } }, petstore)).toEqual([
      `/components/schemas/Pet/properties/id ${P}must be a reference matching "Owner$"`,
      `/components/schemas/Owner/properties/id ${P}must be a reference matching "Owner$"`,
    ])
  })

  it("reads `ref` from the `$ref` as written where the engine knows it", () => {
    expect(run({ on: "Field", then: { ref: "^[.]/" } }, petstore, written)).toEqual([
      `/components/schemas/Owner/properties/id ${P}must be a reference matching "^[.]/"`,
    ])
    expect(run({ on: "Field", then: { field: "@key", ref: false } }, petstore, written)).toEqual([])
  })

  it("reports repeated values of `unique` once per later occurrence in its scope", () => {
    expect(run({ on: "Operation", then: { property: "name", unique: "Api" } }, petstore)).toEqual([
      `/paths//pets/post/operationId ${V} must be unique in the API (also at #/paths/~1pets/get/operationId)`,
    ])
    expect(run({ on: "Field", then: { property: "name", unique: "Type" } }, petstore)).toEqual([])
    expect(run({ on: "Operation", then: { property: "name", unique: "Service" } }, petstore)).toEqual([])
    expect(run({ on: "Field", then: { property: "required", unique: "Api" } }, petstore)).toEqual([
      `/components/schemas/Owner/properties/id false must be unique in the API (also at #/components/schemas/Pet/properties/owner)`,
    ])
    expect(run({ on: "Type", then: { field: "properties", unique: "Api", optional: true } }, petstore)).toEqual([])
    expect(run({ on: "proto:Field", then: { property: "type", unique: "Type" } }, proto())).toEqual([])
    expect(run({ on: "proto:Method", then: { field: "request", unique: "Service" } }, proto())).toEqual([])
    expect(
      run(
        {
          on: "proto:Method",
          then: [
            { property: "streaming", unique: "Service" },
            { property: "name", casing: "pascal" },
          ],
        },
        proto(),
      ),
    ).toEqual(["/services/shop.v1.Shop/methods/get_pet must be pascal case"])
  })
})

const error = (definition: unknown, options = {}): unknown => {
  try {
    compileCheck(definition, options)
  } catch (thrown) {
    if (!(thrown instanceof AssertionDefinitionError)) throw thrown
    return [thrown.message, thrown.path]
  }
  return undefined
}
const ruleError = (definition: Record<string, unknown>): unknown => {
  try {
    declarativeRule({ name: "r", on: "Api", then: { defined: true }, ...definition })
  } catch (thrown) {
    if (!(thrown instanceof AssertionDefinitionError)) throw thrown
    return [thrown.message, thrown.path]
  }
  return undefined
}
describe("definition errors", () => {
  it.each([
    ["x", ["a check must be an object", []]],
    [{ nope: 1 }, ['unknown assertion "nope"', ["nope"]]],
    [{ property: "name", field: "x", defined: true }, ['"property" and "field" exclude each other', []]],
    [
      { property: "colour", defined: true },
      [
        '"property" must be one of name, description, deprecated, required, type, rawType, version, path, method, direction, streaming',
        ["property"],
      ],
    ],
    [{ property: 1, defined: true }, ['"property" must be a string', ["property"]]],
    [{ property: "name" }, ["a check needs at least one assertion", []]],
    [{ unique: "Api" }, ['"unique" is only allowed in a top-level "then" item', ["unique"]]],
    [{ formats: [], defined: true }, ['"formats" must be a non-empty list', ["formats"]]],
    [{ formats: ["oas9"], defined: true }, ['unknown format or family "oas9"', ["formats", 0]]],
    [{ formats: [1], defined: true }, ["unknown format or family 1", ["formats", 0]]],
    [{ formats: "openapi", defined: true }, ['"formats" must be a non-empty list', ["formats"]]],
    [{ message: 1, defined: true }, ['"message" must be a string', ["message"]]],
    [{ defined: "yes" }, ['"defined" must be a boolean', ["defined"]]],
    [{ or: ["a"] }, ['"or" must be a list of at least two member names', ["or"]]],
    [{ pattern: 1 }, ['"pattern" must be a regular expression (string)', ["pattern"]]],
    [{ pattern: "(" }, ['"pattern" must be a valid regular expression', ["pattern"]]],
    [{ pattern: "/a/z" }, ['"pattern" must be a valid regular expression', ["pattern"]]],
    [
      { casing: "upper" },
      [
        '"casing" must be one of flat, camel, pascal, kebab, cobol, snake, macro or { type, disallowDigits, separator }',
        ["casing"],
      ],
    ],
    [
      { casing: { type: "camel", disallowDigits: 1 } },
      [
        '"casing" must be one of flat, camel, pascal, kebab, cobol, snake, macro or { type, disallowDigits, separator }',
        ["casing"],
      ],
    ],
    [
      { casing: { type: "camel", separator: {} } },
      [
        '"casing" must be one of flat, camel, pascal, kebab, cobol, snake, macro or { type, disallowDigits, separator }',
        ["casing"],
      ],
    ],
    [{ enum: "a" }, ['"enum" must be a list of values', ["enum"]]],
    [{ minLength: -1 }, ['"minLength" must be a non-negative integer', ["minLength"]]],
    [{ length: { min: "1" } }, ['"length" must be a non-negative integer or { min, max }', ["length"]]],
    [{ length: {} }, ['"length" must be a non-negative integer or { min, max }', ["length"]]],
    [
      { format: "colour" },
      [
        `"format" must be one of date, time, date-time, iso-time, iso-date-time, duration, uri, uri-reference, uri-template, url, email, hostname, ipv4, ipv6, regex, uuid, json-pointer, json-pointer-uri-fragment, relative-json-pointer, byte, int32, int64, float, double`,
        ["format"],
      ],
    ],
    [{ schema: true }, ['"schema" must be a JSON Schema object', ["schema"]]],
    [{ sortOrder: "up" }, ['"sortOrder" must be "asc", "desc" or { direction, property }', ["sortOrder"]]],
    [
      { sortOrder: { direction: "asc", property: 1 } },
      ['"sortOrder" must be "asc", "desc" or { direction, property }', ["sortOrder"]],
    ],
    [{ ref: 1 }, ['"ref" must be a regular expression (string)', ["ref"]]],
    [{ references: "maybe" }, ['"references" must be one of used, unused, resolvable', ["references"]]],
    [{ not: { unique: "Api" } }, ['"unique" is only allowed in a top-level "then" item', ["not", "unique"]]],
    [{ name: { unique: "Api" } }, ['"unique" is only allowed in a top-level "then" item', ["name", "unique"]]],
  ])("%j", (definition, expected) => {
    expect(
      error(definition, {
        unique: !(definition !== null && typeof definition === "object" && "unique" in definition),
      }),
    ).toEqual(expected)
  })

  it("rejects rules without kinds, with unknown kinds or formats, or without `then`", () => {
    expect(ruleError({ on: [] })).toEqual(['"on" must name at least one kind', ["on"]])
    expect(ruleError({ on: "Thing" })).toEqual(['unknown kind "Thing"', ["on"]])
    expect(ruleError({ on: ["Api", "oas:Thing"] })).toEqual(['unknown kind "oas:Thing"', ["on", 1]])
    expect(ruleError({ formats: ["openapi", "oas9"] })).toEqual(['unknown format or family "oas9"', ["formats", 1]])
    expect(ruleError({ then: [] })).toEqual(['"then" must hold at least one check', ["then"]])
    expect(ruleError({ then: undefined })).toEqual(['"then" must hold at least one check', ["then"]])
    expect(ruleError({ when: [{ defined: true }, { nope: 1 }] })).toEqual([
      'unknown assertion "nope"',
      ["when", 1, "nope"],
    ])
    expect(ruleError({ then: { nope: 1 } })).toEqual(['unknown assertion "nope"', ["then", "nope"]])
  })
})

describe("declarativeRule", () => {
  it("compiles to a native rule of the IR", () => {
    const rule = declarativeRule({
      name: "r",
      on: ["Operation", "proto:Method"],
      formats: ["openapi", "oas3_1", "protoapi"],
      then: { defined: true },
      description: "d",
      message: "m",
      severity: 0,
      resolved: true,
      documentationUrl: "https://example.com",
      categories: ["style"],
      aliases: ["R"],
      enabled: false,
    })
    expect(rule).toMatchObject({
      type: "native",
      name: "r",
      on: ["Operation", "proto:Method"],
      needs: "resolved",
      severity: 0,
      description: "d",
      message: "m",
      documentationUrl: "https://example.com",
      categories: ["style"],
      aliases: ["R"],
      enabled: false,
      families: null,
    })
    expect(rule.formats?.map((format) => format.displayName)).toEqual([
      "OpenAPI 2.0 (Swagger)",
      "OpenAPI 3.x",
      "OpenAPI 3.1.x",
      "ProtoAPI 0.x",
    ])
    const plain = declarativeRule({ name: "p", on: "Api", then: { defined: true } })
    expect(plain).toMatchObject({
      severity: 1,
      needs: "raw",
      formats: null,
      description: null,
      message: null,
      documentationUrl: null,
    })
    expect("enabled" in plain || "aliases" in plain || "categories" in plain).toBe(false)
  })

  it("numbers stateful assertions of a check compiled on its own", () => {
    expect(typeof compileCheck({ property: "name", unique: "Api" }, { unique: true })).toBe("function")
  })

  it("lists failures of several checks", () => {
    const model = buildModel(petstore)
    const root = model.root()
    if (root === undefined) throw new Error("root")
    const checks = [
      compileCheck({ property: "name", pattern: "^x" }),
      compileCheck({ property: "version", pattern: "^x" }),
    ]
    const state = { root: undefined, referenced: undefined, unique: new Map() }
    expect(failuresOf(checks, { node: root, state, formats: null }).map((failure) => failure.path)).toEqual([
      ["info", "title"],
      ["info", "version"],
    ])
  })
})
