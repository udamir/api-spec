// Option validation of every function against Spectral's validators (createRulesetFunction with Ajv, ajv-errors and
// ajv-formats): the same errors (code, message, path) for the same options; defineFunction's input handling.

import { describe, expect, it } from "vite-plus/test"
import { PAIRS, spectralContext, thrown, toContext } from "../../oracle.ts"
import { ANY_INPUT, checked, defineFunction, invalidOptions } from "../../../../src/rules/spectral/define/define.ts"
import { FunctionOptionsError, optionsError } from "../../../../src/rules/spectral/define/options-error.ts"

const OPTIONS: readonly unknown[] = [
  undefined,
  null,
  1,
  "x",
  [],
  {},
  { a: 1 },
  { keyedBy: 1 },
  { keyedBy: "x", b: 2 },
  { type: "foo" },
  { type: "camel", separator: {} },
  { type: 1, separator: { char: "ab", x: 1 }, y: 2 },
  { values: [1, {}, []] },
  { values: "x" },
  { min: "1" },
  { min: 1, max: 2, z: 1 },
  { match: 1 },
  { match: "x", notMatch: {} },
  { match: /x/ },
  { properties: ["a"] },
  { properties: [1, 2] },
  { properties: "a", x: 1 },
  { schema: 1, dialect: "x", allErrors: 2 },
  { reusableObjectsLocation: "x" },
  { reusableObjectsLocation: 1 },
  { reusableObjectsLocation: "#/a" },
  { schema: {} },
  { type: "camel", disallowDigits: "x" },
  { oasVersion: 4, schemaField: 1, type: "x" },
  { oasVersion: 2 },
  { resolved: "yes" },
  { resolved: true },
  { objectType: "Server" },
  { objectType: 1 },
  { checkSubstitutions: "x", requireDefault: true },
  { type: "default" },
  { type: "examples", extra: 1 },
  { "a/b~c": 1 },
  { separator: { "x/y": 1 }, type: "camel" },
]

describe("option validation", () => {
  it.each(Object.keys(PAIRS))("%s throws Spectral's errors", (name) => {
    const [oracle, fn] = PAIRS[name]!
    for (const options of OPTIONS)
      expect([options, thrown(() => fn.validator?.(options))]).toEqual([
        options,
        thrown(() => oracle.validator(options)),
      ])
  })

  it("remembers valid option objects", () => {
    const fn = PAIRS["pattern"]![1]
    const options = { match: "a" }
    fn.validator?.(options)
    expect(() => fn.validator?.(options)).not.toThrow()
    const callable = Object.assign(() => undefined, { match: "a" })
    expect(thrown(() => fn.validator?.(callable))).toContain("invalid options")
  })

  it("names an anonymous function <unknown>", () => {
    expect(
      thrown(() => {
        throw invalidOptions("", { type: "object" }, 1)
      }),
    ).toContain("<unknown>")
    const fn = defineFunction({ name: "", input: ANY_INPUT, options: null }, () => undefined)
    expect(thrown(() => fn.validator?.(1))).toContain("function does not accept any options")
  })

  it("prints Ajv's message for other keywords", () => {
    const error = optionsError("f", {
      keyword: "minItems",
      instancePath: "/a",
      schemaPath: "#",
      params: {},
      message: "m",
    })
    expect(error).toBeInstanceOf(FunctionOptionsError)
    expect([error.code, error.message, error.path, error.name]).toEqual([
      "invalid-function-options",
      "m",
      ["functionOptions", "a"],
      "FunctionOptionsError",
    ])
  })
})

describe("defineFunction", () => {
  const context = toContext(spectralContext({}))

  it("skips or reports invalid input", () => {
    const skip = defineFunction({ name: "f", input: checked<string>({ type: "string" }), options: null }, () => [
      { message: "ran" },
    ])
    expect(skip(1, null, context)).toBeUndefined()
    expect(skip("a", null, context)).toEqual([{ message: "ran" }])
    const report = defineFunction(
      { name: "f", input: checked<string>({ type: "string" }), errorOnInvalidInput: true, options: null },
      () => undefined,
    )
    expect(report(1, null, context)).toEqual([{ message: "invalid input" }])
    expect(report.name).toBe("f")
  })
})
