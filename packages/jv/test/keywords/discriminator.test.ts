// The options Redocly's Ajv runs with (Redocly CLI 2.87.0 `rules/ajv.ts`): `discriminator: true` as its Ajv fork
// implements the keyword, `multipleOfPrecision`, and references on cycles followed.

import { describe, expect, it } from "vite-plus/test"
import { DocumentValidator } from "../../src/document/validator.ts"
import type { ValidationError, CheckResult } from "../../src/core/types.ts"

const OPTIONS = { dialect: "draft2020-12", metaValidation: "off", discriminator: true } as const

const check = (document: unknown, pointer: string, value: unknown, options: object = OPTIONS): CheckResult => {
  const validator = new DocumentValidator(document, { ...OPTIONS, ...options })
  const node = validator.nodeAt(pointer)
  if (node === undefined) throw new Error(`no schema at ${pointer}`)
  return validator.check(node, value, { allErrors: true })
}

const summary = (outcome: CheckResult): unknown =>
  Array.isArray(outcome)
    ? outcome.map((error: ValidationError) => `${error.instancePath} ${error.schemaPath} ${error.message}`)
    : outcome

const pets = {
  schemas: {
    Pet: {
      type: "object",
      required: ["kind"],
      discriminator: { propertyName: "kind", mapping: { doggo: "#/schemas/Dog" } },
      oneOf: [{ $ref: "#/schemas/Dog" }, { $ref: "#/schemas/Cat" }],
    },
    Dog: { properties: { kind: { type: "string" }, bark: { type: "boolean" } } },
    Cat: { allOf: [{ properties: { kind: { enum: ["cat", "kitty"] } } }], properties: { claws: { type: "integer" } } },
    Any: {
      discriminator: { propertyName: "t" },
      anyOf: [
        { properties: { t: { const: "a" } }, required: ["t"] },
        { properties: { t: { const: "b" } }, required: ["t"] },
      ],
    },
  },
}

const issue = (schema: object, extra: object = {}): unknown => {
  const outcome = check({ s: schema, ...extra }, "/s", {})
  if (outcome === null || Array.isArray(outcome)) return "compiled"
  return outcome === "skip" ? outcome : outcome.message
}

describe("discriminator (Redocly's Ajv fork)", () => {
  it("validates the branch the tag selects", () => {
    expect(check(pets, "/schemas/Pet", { kind: "doggo", bark: true })).toBeNull()
    expect(summary(check(pets, "/schemas/Pet", { kind: "kitty", claws: 1.5 }))).toEqual([
      "/claws #/oneOf/1/properties/claws/type must be integer",
    ])
    expect(summary(check(pets, "/schemas/Pet", { kind: 1 }))).toEqual([' #/discriminator tag "kind" must be string'])
    expect(summary(check(pets, "/schemas/Pet", { kind: "cow" }))).toEqual([
      ' #/discriminator value of tag "kind" must be in oneOf or anyOf',
    ])
    expect(check(pets, "/schemas/Any", "not an object")).toBeNull()
    expect(check(pets, "/schemas/Any", { t: "b" })).toBeNull()
    expect(summary(check(pets, "/schemas/Any", { t: "c" }))).toEqual([
      ' #/discriminator value of tag "t" must be in oneOf or anyOf',
    ])
  })

  it("merges the evaluated properties of the selected branch", () => {
    const document = {
      closed: { allOf: [{ $ref: "#/schemas/Pet" }], unevaluatedProperties: false },
      schemas: pets.schemas,
    }
    expect(summary(check(document, "/closed", { kind: "doggo", bark: true, extra: 1 }))).toEqual([
      " #/unevaluatedProperties must NOT have unevaluated properties",
    ])
  })

  it("reports the first failure without allErrors", () => {
    const validator = new DocumentValidator(pets, OPTIONS)
    const node = validator.nodeAt("/schemas/Pet")
    expect(node === undefined ? undefined : summary(validator.check(node, { kind: 2 }))).toEqual([
      ' #/discriminator tag "kind" must be string',
    ])
    expect(node === undefined ? undefined : validator.check(node, { kind: "cow" })).toHaveLength(1)
  })

  it("leaves oneOf to Ajv's own keyword without the option", () => {
    expect(summary(check(pets, "/schemas/Any", { t: "c" }, { discriminator: false }))).toEqual([
      "/t #/anyOf/0/properties/t/const must be equal to constant",
      "/t #/anyOf/1/properties/t/const must be equal to constant",
      " #/anyOf must match a schema in anyOf",
    ])
  })

  it("has the fork's compile errors", () => {
    expect(issue({ discriminator: "kind", oneOf: [] })).toBe('discriminator value must be ["object"]')
    expect(issue({ discriminator: {}, oneOf: [] })).toBe("discriminator: requires propertyName")
    expect(issue({ discriminator: { propertyName: "k" } })).toBe(
      "discriminator: requires oneOf or anyOf composite keyword",
    )
    expect(issue({ discriminator: { propertyName: "k" }, oneOf: [{}] })).toBe(
      'discriminator: oneOf subschemas (or referenced schemas) must have "properties/k" or match mapping',
    )
    expect(issue({ discriminator: { propertyName: "k" }, oneOf: [{ properties: { k: null } }] })).toBe(
      "Cannot read properties of null (reading 'const')",
    )
    expect(issue({ discriminator: { propertyName: "k" }, oneOf: [{ properties: { k: {} }, required: ["k"] }] })).toBe(
      'discriminator: "properties/k" must have "const" or "enum"',
    )
    expect(issue({ discriminator: { propertyName: "k" }, oneOf: [{ properties: { k: { const: "a" } } }] })).toBe(
      'discriminator: "k" must be required',
    )
    expect(
      issue({
        discriminator: { propertyName: "k" },
        required: ["k"],
        oneOf: [{ properties: { k: { enum: ["a", "a"] } } }],
      }),
    ).toBe('discriminator: "k" values must be unique strings')
    expect(
      issue({
        discriminator: { propertyName: "k" },
        required: ["k"],
        oneOf: [{ properties: { k: { const: "toString" } } }],
      }),
    ).toBe('discriminator: "k" values must be unique strings')
    expect(
      issue({ discriminator: { propertyName: "k" }, required: ["k"], oneOf: [{ properties: { k: { const: 1 } } }] }),
    ).toBe('discriminator: "k" values must be unique strings')
    expect(issue({ discriminator: { propertyName: "k" }, oneOf: [{ $ref: "#/nowhere" }] })).toBe("skip")
    expect(
      issue(
        { discriminator: { propertyName: "k" }, oneOf: [{ $ref: "#/t", type: "object" }] },
        { t: { properties: { k: { const: "a" } } } },
      ),
    ).toBe('discriminator: oneOf subschemas (or referenced schemas) must have "properties/k" or match mapping')
    expect(
      issue(
        { discriminator: { propertyName: "k", mapping: { a: "" } }, oneOf: [{ $ref: "" }, "x"] },
        { properties: { k: { const: "a" } } },
      ),
    ).toBe('discriminator: oneOf subschemas (or referenced schemas) must have "properties/k" or match mapping')
    expect(
      issue({
        discriminator: { propertyName: "k" },
        required: ["k"],
        oneOf: [{ allOf: [{}, { properties: { k: { const: "a" } } }] }],
      }),
    ).toBe("compiled")
    expect(issue({ discriminator: { propertyName: "k" }, required: ["k"], oneOf: [{ allOf: {} }] })).toBe(
      'discriminator: oneOf subschemas (or referenced schemas) must have "properties/k" or match mapping',
    )
    expect(
      issue({
        discriminator: { propertyName: "k" },
        oneOf: [{ allOf: [{ required: ["k"] }], properties: { k: { const: "a" } } }],
      }),
    ).toBe("compiled")
    expect(issue({ discriminator: { propertyName: "k" }, oneOf: [true] })).toBe(
      'discriminator: oneOf subschemas (or referenced schemas) must have "properties/k" or match mapping',
    )
    expect(issue({ discriminator: { propertyName: "k" }, required: ["k"], oneOf: [{ allOf: [{}] }] })).toBe(
      'discriminator: oneOf subschemas (or referenced schemas) must have "properties/k" or match mapping',
    )
    expect(
      issue({ discriminator: { propertyName: "k" }, required: ["k"], oneOf: [{ properties: { k: { enum: "ab" } } }] }),
    ).toBe('enum value must be ["array"]')
    expect(issue({ discriminator: { propertyName: "k" }, oneOf: {} })).toBe('oneOf value must be ["array"]')
  })
})

describe("Redocly's other Ajv options", () => {
  it("multipleOfPrecision", () => {
    const document = { s: { multipleOf: 0.1 } }
    expect(summary(check(document, "/s", 98.8, { discriminator: false }))).toEqual([
      " #/multipleOf must be multiple of 0.1",
    ])
    expect(check(document, "/s", 98.8, { multipleOfPrecision: 6 })).toBeNull()
    expect(summary(check(document, "/s", 98.85, { multipleOfPrecision: 6 }))).toEqual([
      " #/multipleOf must be multiple of 0.1",
    ])
  })

  it("follows references on cycles", () => {
    const document = { tree: { properties: { child: { $ref: "#/tree" }, n: { type: "integer" } } } }
    const value = { child: { child: { n: "x" } } }
    expect(check(document, "/tree", value)).toBe("skip")
    expect(summary(check(document, "/tree", value, { cycles: "follow" }))).toEqual([
      "/child/child/n #/properties/child/properties/child/properties/n/type must be integer",
    ])
  })
})

describe("discriminator below a composite", () => {
  it("collects the composite's branches when errorMessage counts the errors", () => {
    const document = {
      schemas: {
        ...pets.schemas,
        Wrapper: { anyOf: [{ $ref: "#/schemas/Pet" }, { type: "string" }], errorMessage: "bad" },
      },
    }
    expect(summary(check(document, "/schemas/Wrapper", 5))).toEqual([" #/errorMessage bad"])
    expect(check(document, "/schemas/Wrapper", { kind: "doggo" })).toBeNull()
  })
})
