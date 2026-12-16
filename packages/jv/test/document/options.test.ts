// The DocumentValidator options of a plain Ajv on one document: `refSiblings` (keywords next to `$ref` apply, targets
// inlined or called as Ajv compiles them), `unicodeRegExp` (`pattern`/`patternProperties` with the `u` flag) and
// `ignoreErrorMessage` (no ajv-errors), each differential against Ajv configured that way.

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { DocumentValidator } from "../../src/document/validator.ts"
import type { ValidationError, CheckResult } from "../../src/core/types.ts"
import type { DocumentValidatorOptions } from "../../src/document/validator.ts"

const require = createRequire(import.meta.url)
const Ajv2020 = require("ajv/dist/2020").default
const Ajv7 = require("ajv").default
const ajvErrors = require("ajv-errors")

interface AjvFunction {
  (value: unknown): boolean
  errors?: ValidationError[] | null
}
interface AjvInstance {
  compile(schema: unknown): AjvFunction
  addSchema(schema: unknown, key?: string): unknown
}

interface AjvSetup {
  readonly unicodeRegExp: boolean
  readonly errorMessages: boolean
  /** Ajv's draft-07 class instead of Ajv2020 (`dialect: "draft7"`). */
  readonly draft7?: boolean
}

/** Ajv 2020 with the document added as `doc`, no meta-schema or format checks. */
const ajvWith = (document: unknown, setup: AjvSetup, allErrors: boolean): AjvInstance => {
  const Ajv = setup.draft7 === true ? Ajv7 : Ajv2020
  const ajv = new Ajv({
    allErrors,
    strict: false,
    logger: false,
    validateSchema: false,
    validateFormats: false,
    unicodeRegExp: setup.unicodeRegExp,
  }) as AjvInstance
  if (setup.errorMessages && allErrors) ajvErrors(ajv)
  ajv.addSchema(structuredClone(document), "doc")
  return ajv
}

/** Ajv's outcome without schema paths: `null` (valid), the errors, or the message it throws. */
const ajvOutcome = (ajv: AjvInstance, pointer: string, value: unknown): unknown => {
  let validate: AjvFunction
  try {
    validate = ajv.compile({ $ref: `doc#${pointer}` })
  } catch (error) {
    // a missing reference is no result for the validator (`skip`), whatever Ajv's message names as the base
    return (error as Error).constructor.name === "MissingRefError" ? "skip" : (error as Error).message
  }
  return validate(value) ? null : strip(validate.errors ?? [])
}

/** The errors without schema paths (also those an `errorMessage` lists in its params): Ajv's start at `doc#`. */
const strip = (errors: readonly ValidationError[]): unknown =>
  JSON.parse(
    JSON.stringify(
      errors.map(({ instancePath, keyword, params, message }) => ({ instancePath, keyword, params, message })),
      (key, value: unknown) => (key === "schemaPath" ? undefined : value),
    ),
  )

const mine = (result: CheckResult): unknown => {
  if (result === null || result === "skip") return result
  return Array.isArray(result) ? strip(result) : result.message
}

const BASE: DocumentValidatorOptions = {
  dialect: "draft2020-12",
  metaValidation: "off",
  ignoreFormats: true,
  cycles: "follow",
}

/** The outcome with the options (and `allErrors`, default true) for the value at a pointer of the document. */
const check = (
  document: unknown,
  { allErrors = true, ...options }: DocumentValidatorOptions & { readonly allErrors?: boolean },
  pointer: string,
  value: unknown,
) => {
  const validator = new DocumentValidator(document, { ...BASE, ...options })
  const node = validator.nodeAt(pointer)
  expect(node).toBeDefined()
  return mine(validator.check(node!, value, { allErrors }))
}

/** Every pointer and value against Ajv, for both allErrors settings. */
const differential = (
  document: unknown,
  options: DocumentValidatorOptions,
  setup: AjvSetup,
  cases: readonly (readonly [string, unknown])[],
): void => {
  for (const allErrors of [false, true]) {
    const ajv = ajvWith(document, setup, allErrors)
    for (const [pointer, value] of cases)
      expect({
        pointer,
        value,
        allErrors,
        outcome: check(document, { ...options, allErrors }, pointer, value),
      }).toEqual({
        pointer,
        value,
        allErrors,
        outcome: ajvOutcome(ajv, pointer, value),
      })
  }
}

const PLAIN: AjvSetup = { unicodeRegExp: false, errorMessages: false }

describe("refSiblings", () => {
  const document = {
    components: {
      schemas: {
        Id: { type: "string" },
        Money: { type: "object", required: ["amount"], properties: { amount: { type: "number" } } },
        Order: {
          type: "object",
          properties: {
            customerId: { $ref: "#/components/schemas/Id", maxLength: 3 },
            total: { $ref: "#/components/schemas/Money", required: ["currency"] },
            node: { $ref: "#/components/schemas/Tree" },
          },
        },
        Tree: {
          type: "object",
          properties: { children: { type: "array", items: { $ref: "#/components/schemas/Tree", minProperties: 1 } } },
          unevaluatedProperties: false,
        },
        Nullable: { $ref: "#/components/schemas/Money", nullable: true },
      },
    },
  }
  const cases = [
    ["/components/schemas/Order", { customerId: "abcd", total: { amount: 1 } }],
    ["/components/schemas/Order", { customerId: 1, total: {} }],
    ["/components/schemas/Order", { node: { children: [{}, { children: [] }], extra: 1 } }],
    ["/components/schemas/Order", { customerId: "ab", total: { amount: 1, currency: "EUR" } }],
    ["/components/schemas/Tree", { children: [{ children: [{}] }] }],
    ["/components/schemas/Nullable", null],
  ] as const

  it("drops the keywords next to $ref by default (Spectral's resolved copy)", () => {
    expect(check(document, {}, "/components/schemas/Order", { customerId: "abcd" })).toBeNull()
  })

  it("applies them with refSiblings", () => {
    expect(check(document, { refSiblings: "apply" }, "/components/schemas/Order", { customerId: "abcd" })).toEqual([
      {
        instancePath: "/customerId",
        keyword: "maxLength",
        params: { limit: 3 },
        message: "must NOT have more than 3 characters",
      },
    ])
  })

  it("matches Ajv on one document", () => {
    differential(document, { refSiblings: "apply" }, PLAIN, cases)
  })
})

describe("unicodeRegExp", () => {
  const document = {
    components: {
      schemas: {
        Upper: { type: "string", pattern: "^\\p{Lu}+$" },
        Keys: { type: "object", patternProperties: { "^\\p{Ll}+$": { type: "integer" } } },
        Escape: { type: "string", pattern: "^\\-a$" },
      },
    },
  }
  const cases = [
    ["/components/schemas/Upper", "ÀB"],
    ["/components/schemas/Upper", "ab"],
    ["/components/schemas/Keys", { é: "x", A: "y" }],
    ["/components/schemas/Escape", "-a"],
  ] as const

  it("compiles patterns without the u flag by default (Spectral)", () => {
    expect(check(document, {}, "/components/schemas/Upper", "ÀB")).not.toBeNull()
    expect(check(document, {}, "/components/schemas/Escape", "-a")).toBeNull()
  })

  it("compiles them with the u flag with unicodeRegExp", () => {
    expect(check(document, { unicodeRegExp: true }, "/components/schemas/Upper", "ÀB")).toBeNull()
    expect(check(document, { unicodeRegExp: true }, "/components/schemas/Escape", "-a")).toMatch(/Invalid/)
  })

  it("matches Ajv on one document", () => {
    differential(document, { unicodeRegExp: true }, { unicodeRegExp: true, errorMessages: false }, cases)
    differential(document, {}, PLAIN, cases)
  })
})

describe("ignoreErrorMessage", () => {
  const document = {
    components: {
      schemas: {
        Name: { type: "string", minLength: 3, errorMessage: "too short" },
        Only: { errorMessage: "never" },
        Holder: { type: "object", properties: { name: { $ref: "#/components/schemas/Name" } }, required: ["id"] },
        Either: { anyOf: [{ $ref: "#/components/schemas/Name" }, { type: "number" }], maxLength: 4 },
        Plain: { oneOf: [{ type: "string" }, { minLength: 2 }], errorMessage: "plain" },
      },
    },
  }
  const cases = [
    ["/components/schemas/Either", "a"],
    ["/components/schemas/Either", "abcde"],
    ["/components/schemas/Either", 1],
    ["/components/schemas/Plain", "a"],
    ["/components/schemas/Plain", "abc"],
    ["/components/schemas/Plain", 1],
    ["/components/schemas/Name", "a"],
    ["/components/schemas/Name", 1],
    ["/components/schemas/Only", 1],
    ["/components/schemas/Holder", { name: "a" }],
  ] as const

  it("applies errorMessage with allErrors by default (ajv-errors)", () => {
    expect(check(document, {}, "/components/schemas/Name", "a")).toEqual([
      expect.objectContaining({ keyword: "errorMessage", message: "too short" }),
    ])
  })

  it("leaves it out with ignoreErrorMessage", () => {
    expect(check(document, { ignoreErrorMessage: true }, "/components/schemas/Name", "a")).toEqual([
      expect.objectContaining({ keyword: "minLength" }),
    ])
  })

  it("matches Ajv with and without ajv-errors", () => {
    differential(document, { ignoreErrorMessage: true }, PLAIN, cases)
    differential(document, {}, { unicodeRegExp: false, errorMessages: true }, cases)
  })
})

describe("malformed schemas Ajv compiles without its meta-schema check", () => {
  const schemas = {
    Null: null,
    ToNull: { type: "object", properties: { a: { $ref: "#/components/schemas/Null" } } },
    ThroughNull: { $ref: "#/components/schemas/Null/x" },
    ThroughText: { $ref: "#/components/schemas/Text/x" },
    External: { $ref: "other.json#/components/schemas/Null" },
    Whole: { $ref: "#" },
    Text: "text",
    Property: { properties: { a: { pattern: "(" }, b: null } },
    Pattern: { patternProperties: { "(": {}, b: null } },
    Dependency: { dependencies: { a: { pattern: "(" }, b: null } },
    AllOf: { allOf: [{ pattern: "(" }, null] },
    AllOfFirst: { allOf: [null, { pattern: "(" }] },
    OneOf: { oneOf: [{}, null] },
    AnyOfAfterValid: { anyOf: [{}, null] },
    AnyOfBeforeValid: { anyOf: [null, {}] },
    AnyOfNoValid: { anyOf: [{ type: "string" }, null] },
    AnyOfIssueFirst: { anyOf: [{}, { pattern: "(" }, null] },
    PrefixItems: { prefixItems: [null] },
    Additional: { additionalProperties: "x" },
    AdditionalArray: { type: "object", properties: { a: { type: "string" } }, additionalProperties: [] },
  }
  const document = { components: { schemas } }
  const pairs = Object.keys(schemas)
    .filter((name) => name !== "Null" && name !== "Text")
    .map((name) => [`/components/schemas/${name}`, { a: 1 }] as const)

  it("throws as Ajv does at null members, null reference targets and an invalid additionalProperties", () => {
    differential(document, { refSiblings: "apply" }, PLAIN, pairs)
    differential(document, { refSiblings: "apply", dialect: "draft7" }, { ...PLAIN, draft7: true }, pairs)
  })

  it("follows Spectral's resolved copy without refSiblings (a reference to null is no compile issue there)", () => {
    expect(check(document, {}, "/components/schemas/ToNull", { a: 1 })).toBeNull()
    expect(check(document, { refSiblings: "apply" }, "/components/schemas/ToNull", { a: 1 })).toBe(
      "Cannot read properties of null (reading '$id')",
    )
    expect(check(document, { refSiblings: "apply", dialect: "draft4" }, "/components/schemas/ToNull", { a: 1 })).toBe(
      "Cannot read properties of null (reading 'id')",
    )
  })
})

describe("keyword values of the wrong type below replayed keywords (no meta-schema check)", () => {
  const schemas: Record<string, object> = {}
  for (const unevaluated of ["unevaluatedProperties", "unevaluatedItems"])
    for (const value of [false, true, 1])
      for (const keyword of ["allOf", "anyOf", "oneOf", "not", "if", "items", "properties"]) {
        schemas[`one-${keyword}-${String(value)}-${unevaluated}`] = {
          oneOf: [{ [keyword]: value }],
          [unevaluated]: false,
        }
        schemas[`any-${keyword}-${String(value)}-${unevaluated}`] = {
          anyOf: [{ [keyword]: value }],
          [unevaluated]: false,
        }
        schemas[`then-${keyword}-${String(value)}-${unevaluated}`] = {
          if: true,
          // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema has a "then" keyword
          then: { [keyword]: value },
          [unevaluated]: false,
        }
      }
  const document = { components: { schemas } }
  const pairs = Object.keys(schemas).flatMap((name) =>
    [{ a: 1 }, [1]].map((value) => [`/components/schemas/${name}`, value] as const),
  )

  it("gives Ajv's compile error, in place and with refSiblings", () => {
    differential(document, {}, PLAIN, pairs)
    differential(document, { refSiblings: "apply" }, PLAIN, pairs)
  })
})
