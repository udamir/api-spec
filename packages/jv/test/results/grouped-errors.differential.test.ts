// Differential test of `describeErrors` against @stoplight/better-ajv-errors 1.0.3 on generated error lists: instance
// paths with every kind of token (array indexes, escapes, characters the grouping does not take), mixed keywords on
// one level, enum errors to merge and suggest from, property paths and target values of every type.

import type { Segment } from "../../src/core/base.ts"
import fc from "fast-check"
import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { describeErrors, type ErrorDescription } from "../../src/results/grouped-errors.ts"
import type { ValidationError } from "../../src/core/types.ts"

const require = createRequire(import.meta.url)
type Reference = (
  schema: unknown,
  errors: readonly ValidationError[],
  options: { propertyPath: readonly Segment[]; targetValue: unknown },
) => ErrorDescription[]
const reference = require("@stoplight/better-ajv-errors") as Reference

const RUNS = Number(process.env["ASPEC_LINT_RUNS"] ?? (process.env["ASPEC_LINT_FULL"] === "1" ? 30000 : 2000))

const TOKENS = [
  "",
  "a",
  "b",
  "id",
  "0",
  "1",
  "01",
  "items",
  "~1",
  "~0",
  "a~1b",
  "é",
  "x y",
  ".",
  "$a",
  "-",
  "0b",
  "a%20",
]
const KEYWORDS = [
  "type",
  "enum",
  "enum",
  "enum",
  "anyOf",
  "oneOf",
  "required",
  "additionalProperties",
  "errorMessage",
  "minimum",
  "not",
  "const",
  "pattern",
  "maxItems",
  "format",
  "if",
]
const MESSAGES = [
  "must be string",
  "must NOT have more than 2 items",
  "must have required property 'name'",
  "must be equal to one of the allowed values",
  "Custom 'message' NOT cleaned",
  "must match a schema in anyOf",
  "",
]
const WORDS = ["", "a", "ab", "abc", "apple", "banana", "bananna", 'q"t', "b\\s", "cherry", "x-y"]

const scalar = fc.oneof(
  fc.constantFrom(...WORDS),
  fc.integer({ min: -2, max: 3 }),
  fc.constantFrom(null, true, false, undefined, Number.NaN, 0, -0),
)
const json: fc.Arbitrary<unknown> = fc.letrec<{ value: unknown }>((tie) => ({
  value: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    scalar,
    fc.array(tie("value"), { maxLength: 3 }),
    fc.dictionary(fc.constantFrom("a", "b", "id", "items", "/", "~", "a/b", "é", "x y", "$a"), tie("value"), {
      maxKeys: 4,
      noNullPrototype: true,
    }),
  ),
})).value

const instancePath = fc
  .array(fc.constantFrom(...TOKENS), { maxLength: 4 })
  .map((tokens) => tokens.map((token) => `/${token}`).join(""))

const allowedValues = fc.oneof(
  { weight: 5, arbitrary: fc.array(scalar, { maxLength: 4 }) },
  { weight: 1, arbitrary: scalar },
  { weight: 1, arbitrary: fc.array(fc.oneof(scalar, fc.constant({ a: 1 }), fc.constant([1])), { maxLength: 3 }) },
)

const ajvError: fc.Arbitrary<ValidationError> = fc
  .record({
    keyword: fc.constantFrom(...KEYWORDS),
    instancePath: fc.oneof(instancePath, instancePath, fc.constantFrom("", "/", "a", "//a", "/a/")),
    message: fc.constantFrom(...MESSAGES),
    allowedValues,
    extra: fc.option(fc.constantFrom("extra", 3, "a'b"), { nil: undefined }),
  })
  .map(({ keyword, instancePath: path, message, allowedValues: allowed, extra }) => ({
    keyword,
    instancePath: path,
    schemaPath: `#/${keyword}`,
    params:
      keyword === "enum"
        ? { allowedValues: allowed }
        : keyword === "additionalProperties"
          ? { additionalProperty: extra }
          : {},
    message,
  }))

const propertyPath = fc.array(fc.oneof(fc.constantFrom("a", "", "/x", "b~1c"), fc.nat(5)), { maxLength: 3 })

describe("describeErrors on generated errors", () => {
  it("matches @stoplight/better-ajv-errors 1.0.3", () => {
    fc.assert(
      fc.property(fc.array(ajvError, { maxLength: 8 }), propertyPath, json, (errors, path, value) => {
        let expected: ErrorDescription[]
        try {
          expected = reference(null, structuredClone(errors), { propertyPath: path, targetValue: value })
        } catch {
          // The reference throws when it reads an enum value below a scalar target, which Ajv never reports
          return
        }
        expect(describeErrors(structuredClone(errors), path, value)).toStrictEqual(expected)
      }),
      { seed: 20261214, numRuns: RUNS },
    )
  })

  it("matches on string values close to the allowed ones", () => {
    const word = fc.string({ unit: fc.constantFrom("a", "b", "c"), maxLength: 6 })
    fc.assert(
      fc.property(word, fc.array(fc.array(word, { maxLength: 4 }), { minLength: 1, maxLength: 3 }), (value, lists) => {
        const errors: ValidationError[] = lists.map((list) => ({
          keyword: "enum",
          instancePath: "",
          schemaPath: "#/enum",
          params: { allowedValues: list },
          message: "must be equal to one of the allowed values",
        }))
        const ours = describeErrors(structuredClone(errors), [], value)
        expect(ours).toStrictEqual(reference(null, structuredClone(errors), { propertyPath: [], targetValue: value }))
      }),
      { seed: 7, numRuns: RUNS },
    )
  })
})
