import { describe, expect, it } from "vite-plus/test"
import { oas30, oas31, REDOCLY, run } from "../../native-c4c-support.ts"
import { duplicatedEntryInEnum, typedEnum } from "../../../../src/rules/native/schema/enum.ts"
import { noExampleValueAndExternalValue } from "../../../../src/rules/native/schema/example-object.ts"
import {
  noMixedNumberRangeConstraints,
  noSchemaTypeMismatch,
  nullableTypeSibling,
} from "../../../../src/rules/native/schema/keywords.ts"
import { redoclyMinLength } from "../../../../src/rules/native/schema/min-length-redocly.ts"
import {
  requiredStringPropertyMissingMinLength,
  scalarPropertyMissingExample,
} from "../../../../src/rules/native/schema/properties.ts"
import { noRequiredSchemaPropertiesUndefined } from "../../../../src/rules/native/schema/required.ts"
import { schemaRules } from "../../../../src/rules/native/schema/registry.ts"
import { noIllogicalCompositionKeywords } from "../../../../src/rules/native/schema/composition.ts"
import { runRule } from "../../native-c4c-support.ts"

describe("typed-enum", () => {
  it("reports enum values and const of another type (Redocly's messages)", () => {
    const doc = oas30({
      E: { type: "string", enum: ["a", 1, null, [1, [2, null]], { a: 1 }], const: 2 },
      N: { type: "integer", nullable: true, enum: [1, null, 1.5] },
      L: { type: ["string", "null"], enum: ["a", null, true] },
      O: { type: "object", enum: [{}, []] },
      A: { type: "array", enum: [[], {}] },
      Z: { enum: [1] },
      F: { type: "file", enum: ["x"] },
    })
    expect(run(typedEnum, doc)).toEqual([
      '/components/schemas/E/enum/1 Enum value 1 is not of type "string"',
      '/components/schemas/E/enum/2 Enum value null is not of type "string"',
      '/components/schemas/E/enum/3 Enum value [1,[2,null]] is not of type "string"',
      '/components/schemas/E/enum/4 Enum value {"a":1} is not of type "string"',
      '/components/schemas/E/const "const" value 2 is not of type "string"',
      '/components/schemas/N/enum/2 Enum value 1.5 is not of type "integer"',
      '/components/schemas/L/enum/2 Enum value true is not of type "string" or "null"',
      '/components/schemas/O/enum/1 Enum value [] is not of type "object"',
      '/components/schemas/A/enum/1 Enum value {} is not of type "array"',
      '/components/schemas/F/enum/0 Enum value "x" is not of type "file"',
    ])
  })

  it("prints values as template literals and leaves out const with checkConst: false", () => {
    const doc = oas30({ E: { type: ["integer"], enum: [[1, [2, null]], { a: 1 }], const: "x" } })
    expect(run(typedEnum, doc, { options: { checkConst: false } })).toEqual([
      '/components/schemas/E/enum/0 Enum value [1,[2,null]] is not of type "integer"',
      '/components/schemas/E/enum/1 Enum value {"a":1} is not of type "integer"',
    ])
  })

  it("rejects unknown and non-boolean options", () => {
    expect(() => typedEnum.create({ profile: "native", options: { x: true }, facets: [null] })).toThrow(
      '"typed-enum" options: "x" is not an option',
    )
    expect(() => typedEnum.create({ profile: "native", options: { checkConst: 1 }, facets: [null] })).toThrow(
      '"checkConst" must be a boolean',
    )
    expect(() => typedEnum.create({ profile: "native", options: [] as never, facets: [null] })).toThrow(
      "must be an object",
    )
  })

  it("checks every schema object once, AsyncAPI schemas too", () => {
    const shared = { type: "string", enum: [1] }
    const doc = oas30(
      { S: shared },
      {
        "/a": {
          get: {
            responses: {
              "200": { description: "", content: { "a/b": { schema: { $ref: "#/components/schemas/S" } } } },
            },
          },
        },
      },
    )
    expect(run(typedEnum, doc, {}, { repeats: true })).toHaveLength(1)
    const async = {
      asyncapi: "2.6.0",
      info: { title: "t", version: "1" },
      channels: {},
      components: { schemas: { S: shared } },
    }
    expect(run(typedEnum, async)).toEqual(['/components/schemas/S/enum/0 Enum value 1 is not of type "string"'])
  })
})

describe("x-webhooks (Redocly's vendor facet)", () => {
  const doc = oas30(
    {},
    {},
    {
      "x-webhooks": {
        hook: { post: { requestBody: { content: { "a/b": { schema: { type: "string", enum: [1] } } } } } },
      },
    },
  )

  it("checks an object written twice there, and in the components, once", () => {
    const shared = { type: "string", enum: [1] }
    const twice = oas30(
      { S: shared },
      {},
      {
        "x-webhooks": {
          hook: {
            post: {
              requestBody: { content: { "a/b": { schema: shared } } },
              responses: { "200": { description: "", content: { "a/b": { schema: shared } } } },
            },
          },
        },
      },
    )
    expect(run(typedEnum, twice, REDOCLY)).toEqual([
      '/x-webhooks/hook/post/requestBody/content/a/b/schema/enum/0 All values of `enum` field must be of the same type as the `type` field: expected "string" but received "integer".',
    ])
  })

  it("is linted only with the facet", () => {
    expect(run(typedEnum, doc)).toEqual([])
    expect(run(typedEnum, doc, REDOCLY)).toEqual([
      '/x-webhooks/hook/post/requestBody/content/a/b/schema/enum/0 All values of `enum` field must be of the same type as the `type` field: expected "string" but received "integer".',
    ])
  })

  it("checks compositions and required properties there (members named by their bundled `$ref`)", () => {
    const hooks = oas30(
      { S: { type: "string" } },
      {},
      {
        "x-webhooks": {
          hook: {
            post: {
              requestBody: {
                content: {
                  "a/b": {
                    schema: {
                      oneOf: [{ $ref: "#/components/schemas/S" }, { type: "string", required: ["x"] }],
                    },
                  },
                },
              },
            },
          },
        },
      },
    )
    const at = "/x-webhooks/hook/post/requestBody/content/a/b/schema"
    expect(run(noIllogicalCompositionKeywords, hooks, REDOCLY)).toEqual([
      `${at}/oneOf Schemas in \`oneOf\` must be mutually exclusive. Found overlapping schemas: \`#/components/schemas/S\` and schema at position 2. Both schemas accept \`string\`. (key)`,
    ])
    expect(run(noRequiredSchemaPropertiesUndefined, hooks, REDOCLY)).toEqual([
      `${at}/oneOf/1/required/0 Required property 'x' is not defined.`,
    ])
  })

  it("is not linted in OpenAPI 3.1 or without webhooks", () => {
    const later = { ...(doc as object), openapi: "3.1.0" }
    expect(run(typedEnum, later, REDOCLY)).toEqual([])
    expect(run(typedEnum, oas30({}, {}, { "x-webhooks": 1 }), REDOCLY)).toEqual([])
  })
})

describe("duplicated-entry-in-enum", () => {
  it("reports repeats of primitives and of structured values", () => {
    const doc = oas30({ E: { enum: ["a", "b", "a", { x: [1] }, { x: [1] }, [1], [1], null, null] }, F: { enum: "x" } })
    expect(run(duplicatedEntryInEnum, doc)).toEqual([
      '/components/schemas/E/enum/2 Enum value "a" is not unique',
      '/components/schemas/E/enum/4 Enum value {"x":[1]} is not unique',
      "/components/schemas/E/enum/6 Enum value [1] is not unique",
      "/components/schemas/E/enum/8 Enum value null is not unique",
    ])
  })
})

describe("schema keyword rules", () => {
  it("no-schema-type-mismatch: items and properties of other types", () => {
    const doc = oas30({
      A: { type: "string", items: { type: "string" }, properties: { a: {} } },
      B: { type: "array", items: {}, properties: {} },
      C: { type: ["object"], properties: { a: {} } },
      D: { type: "object", properties: { a: {} }, items: {} },
    })
    expect(run(noSchemaTypeMismatch, doc)).toEqual([
      '/components/schemas/A/items "items" does not apply to a schema of type "string"',
      '/components/schemas/A/properties "properties" does not apply to a schema of type "string"',
      '/components/schemas/B/properties "properties" does not apply to a schema of type "array"',
      '/components/schemas/D/items "items" does not apply to a schema of type "object"',
    ])
  })

  it("nullable-type-sibling: nullable without type", () => {
    const doc = oas30({ A: { nullable: true }, B: { nullable: false, type: "string" } })
    expect(run(nullableTypeSibling, doc, REDOCLY)).toEqual([
      "/components/schemas/A/nullable The `type` field must be defined when the `nullable` field is used.",
    ])
  })

  it("no-mixed-number-range-constraints: both bounds, reported on the key", () => {
    const doc = oas31({
      A: { maximum: 1, exclusiveMaximum: 2, minimum: 0, exclusiveMinimum: 0 },
      B: { maximum: 1, exclusiveMaximum: true },
    })
    expect(run(noMixedNumberRangeConstraints, doc, REDOCLY)).toEqual([
      "/components/schemas/A/exclusiveMaximum Schema should not have both `maximum` and `exclusiveMaximum`. Use one or the other. (key)",
      "/components/schemas/A/exclusiveMinimum Schema should not have both `minimum` and `exclusiveMinimum`. Use one or the other. (key)",
    ])
  })
})

describe("no-required-schema-properties-undefined", () => {
  it("finds properties in the schema, allOf, every anyOf/oneOf branch and the composition root", () => {
    const doc = oas31({
      Base: { type: "object", properties: { id: {} } },
      A: { required: ["id", "x", 3], allOf: [{ $ref: "#/components/schemas/Base" }] },
      B: { required: ["a"], anyOf: [{ properties: { a: {} } }, { properties: { a: {} } }] },
      C: { required: ["a"], oneOf: [{ properties: { a: {} } }, { properties: { b: {} } }] },
      D: {
        properties: { p: {} },
        allOf: [{ required: ["p", "q"] }, { $ref: "#/components/schemas/Missing" }],
      },
      E: { $ref: "#/components/schemas/Base", required: ["id", "zz"] },
      F: { required: [] },
      G: { required: ["a"], anyOf: [] },
      H: { allOf: [{ $ref: "#/components/schemas/H2" }] },
      H2: { required: ["h"], allOf: [{ $ref: "#/components/schemas/H" }] },
      I: { $ref: "#/components/schemas/I2" },
      I2: { $ref: "#/components/schemas/I3", properties: { i: {} } },
      I3: { required: ["i"] },
    })
    expect(run(noRequiredSchemaPropertiesUndefined, doc)).toEqual([
      '/components/schemas/A/required/1 Required property "x" is not defined',
      '/components/schemas/A/required/2 Required property "3" is not defined',
      '/components/schemas/C/required/0 Required property "a" is not defined',
      '/components/schemas/D/allOf/0/required/1 Required property "q" is not defined',
      '/components/schemas/E/required/1 Required property "zz" is not defined',
      '/components/schemas/G/required/0 Required property "a" is not defined',
      '/components/schemas/H2/required/0 Required property "h" is not defined',
      '/components/schemas/I3/required/0 Required property "i" is not defined',
    ])
  })
})

describe("property rules", () => {
  const doc = oas30({
    Str: { type: "string" },
    A: {
      type: "object",
      required: ["a", "b", "c", "r"],
      properties: {
        a: { type: "string" },
        b: { type: "object", required: ["x"], properties: { x: { type: "integer" } } },
        c: { type: "string", minLength: 0 },
        r: { $ref: "#/components/schemas/Str" },
        d: { type: "string" },
      },
    },
    B: { required: "x", properties: { x: { type: "string" } } },
  })

  it("required-string-property-missing-min-length: natively against the property's own parent", () => {
    expect(run(requiredStringPropertyMissingMinLength, doc)).toEqual([
      '/components/schemas/A/properties/a Required string property "a" has no "minLength" (key)',
      '/components/schemas/A/properties/c Required string property "c" has no "minLength" (key)',
      '/components/schemas/A/properties/r Required string property "r" has no "minLength" (key)',
    ])
  })

  it("required-string-property-missing-min-length: Redocly's last-entered required set and target places", () => {
    expect(run(requiredStringPropertyMissingMinLength, doc, REDOCLY)).toEqual([
      "/components/schemas/A/properties/a Property minLength is required. (key)",
      "/components/schemas/B/properties/x Property minLength is required. (key)",
    ])
    const ref = oas30({
      Str: { type: "string" },
      A: { required: ["r"], properties: { r: { $ref: "#/components/schemas/Str" }, u: { $ref: "#/x" } } },
    })
    expect(runRule(redoclyMinLength(), ref)).toEqual(["/components/schemas/Str Property minLength is required. (key)"])
    expect(() =>
      requiredStringPropertyMissingMinLength.create({
        ...REDOCLY,
        profile: "redocly",
        options: { a: true },
        facets: [],
      }),
    ).toThrow()
  })

  it("scalar-property-missing-example: scalar properties without example(s)", () => {
    const scalars = oas31({
      A: {
        properties: {
          a: { type: "string" },
          b: { type: "string", examples: ["x"] },
          c: { type: ["string", "null"] },
          d: { type: ["string", "object"] },
          e: { type: "string", format: "binary" },
          f: { type: "string", allOf: [] },
          g: {},
          h: { $ref: "#/components/schemas/S" },
        },
      },
      S: { type: "integer", example: 1 },
      T: { properties: [] },
    })
    expect(run(scalarPropertyMissingExample, scalars)).toEqual([
      '/components/schemas/A/properties/a Scalar property "a" has neither "example" nor "examples" (key)',
      '/components/schemas/A/properties/c Scalar property "c" has neither "example" nor "examples" (key)',
    ])
    expect(run(scalarPropertyMissingExample, oas30({ A: { properties: { a: { type: "boolean" } } } }))).toEqual([
      '/components/schemas/A/properties/a Scalar property "a" has no "example" (key)',
    ])
  })
})

describe("no-example-value-and-externalValue", () => {
  const doc = {
    openapi: "3.0.3",
    info: { title: "T", version: "1" },
    paths: {},
    components: {
      examples: {
        both: { value: 1, externalValue: "x" },
        zero: { value: 0, externalValue: "x" },
        none: { summary: "s" },
        one: { value: 1 },
      },
    },
  }

  it("natively: both members present; requireOne also reports neither", () => {
    expect(run(noExampleValueAndExternalValue, doc)).toEqual([
      '/components/examples/both/value Example has both "value" and "externalValue" (key)',
      '/components/examples/zero/value Example has both "value" and "externalValue" (key)',
    ])
    expect(run(noExampleValueAndExternalValue, doc, { options: { requireOne: true } })).toContain(
      '/components/examples/none Example has neither "value" nor "externalValue"',
    )
  })

  it("Redocly: both members truthy", () => {
    expect(run(noExampleValueAndExternalValue, doc, REDOCLY)).toEqual([
      "/components/examples/both/value Example object can have either `value` or `externalValue` fields. (key)",
    ])
  })
})

describe("Redocly's wording under its profile", () => {
  it("typed-enum and duplicated-entry-in-enum", () => {
    const doc = oas30({
      E: { type: "string", enum: ["a", 1, 1.5, null, [1]], const: 2 },
      L: { type: ["string", "null"], enum: [true] },
      T: { type: ["integer"], enum: [[1, [2, null]], { a: 1 }] },
      D: { enum: ["a", "a", { x: [1] }, { x: [1] }] },
    })
    expect(run(typedEnum, doc, REDOCLY)).toEqual([
      '/components/schemas/E/enum/1 All values of `enum` field must be of the same type as the `type` field: expected "string" but received "integer".',
      '/components/schemas/E/enum/2 All values of `enum` field must be of the same type as the `type` field: expected "string" but received "number".',
      '/components/schemas/E/enum/3 All values of `enum` field must be of the same type as the `type` field: expected "string" but received "null".',
      '/components/schemas/E/enum/4 All values of `enum` field must be of the same type as the `type` field: expected "string" but received "array".',
      '/components/schemas/E/const The `const` value must be of the same type as the `type` field: expected "string" but received "integer".',
      "/components/schemas/L/enum/0 Enum value `true` must be of allowed types: `string,null`.",
      "/components/schemas/T/enum/0 Enum value `1,2,` must be of allowed types: `integer`.",
      "/components/schemas/T/enum/1 Enum value `[object Object]` must be of allowed types: `integer`.",
    ])
    expect(run(duplicatedEntryInEnum, doc, REDOCLY)).toEqual([
      "/components/schemas/D/enum/1 Duplicated enum value found: 'a'.",
      "/components/schemas/D/enum/3 Duplicated enum value found: '{\"x\":[1]}'.",
    ])
  })

  it("keyword, required and property rules", () => {
    const doc = oas30({
      A: { type: "string", items: {}, properties: {}, required: ["x"] },
      P: { properties: { a: { type: "boolean" } } },
    })
    expect(run(noSchemaTypeMismatch, doc, REDOCLY)).toEqual([
      "/components/schemas/A/items Schema type mismatch: 'string' type should not contain 'items' field.",
      "/components/schemas/A/properties Schema type mismatch: 'string' type should not contain 'properties' field.",
    ])
    expect(run(noRequiredSchemaPropertiesUndefined, doc, REDOCLY)).toEqual([
      "/components/schemas/A/required/0 Required property 'x' is not defined.",
    ])
    expect(run(scalarPropertyMissingExample, doc, REDOCLY)).toEqual([
      '/components/schemas/P/properties/a Scalar property should have "example" defined. (key)',
    ])
    expect(
      run(scalarPropertyMissingExample, oas31({ P: { properties: { a: { type: "boolean" } } } }), REDOCLY),
    ).toEqual(['/components/schemas/P/properties/a Scalar property should have "example" or "examples" defined. (key)'])
  })
})

describe("aspec lint's wording of the keyword rules", () => {
  it("nullable-type-sibling and no-mixed-number-range-constraints", () => {
    expect(run(nullableTypeSibling, oas30({ A: { nullable: true } }))).toEqual([
      '/components/schemas/A/nullable Schema has "nullable" but no "type"',
    ])
    expect(run(noMixedNumberRangeConstraints, oas31({ A: { maximum: 1, exclusiveMaximum: 2 } }))).toEqual([
      '/components/schemas/A/exclusiveMaximum Schema has both "maximum" and "exclusiveMaximum" (key)',
    ])
  })
})

describe("registry", () => {
  it("lists the C4c schema rules by canonical id", () => {
    expect(Object.keys(schemaRules)).toContain("typed-enum")
    for (const implementation of Object.values(schemaRules)) {
      const rule = implementation.create({ profile: "native", options: {}, facets: [null] })
      expect(rule.type).toBe("native")
      expect(rule.needs).toBe("raw")
      expect(rule.tree).toBeDefined()
      expect(rule.on).toBeUndefined()
    }
  })
})
