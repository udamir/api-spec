import { createRequire } from "node:module"
import type { FunctionContext } from "@fast-lint/core"
import { describe, expect, it, vi } from "vite-plus/test"
import { createRulesetFunction, settled } from "./create-function.ts"

const require = createRequire(import.meta.url)
const spectral = require("@stoplight/spectral-core") as {
  createRulesetFunction: (
    spec: unknown,
    fn: (...args: unknown[]) => unknown,
  ) => ((...args: unknown[]) => unknown) & { validator(o: unknown): void }
}

const outcome = (validate: () => void): unknown => {
  try {
    validate()
    return "valid"
  } catch (error) {
    const errors = error instanceof AggregateError ? (error.errors as Error[]) : [error as Error]
    return errors.map((e) => ({ message: e.message, code: Reflect.get(e, "code"), path: Reflect.get(e, "path") }))
  }
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    match: { type: "string" },
    nested: { type: "object", properties: { deep: { enum: ["a", 1, null] } }, required: ["deep"] },
    list: { type: ["array", "string"], items: { type: "integer" } },
    nullable: true,
  },
  required: ["match"],
}

const OPTIONS: readonly unknown[] = [
  { match: "x" },
  { match: 1 },
  {},
  { match: "x", extra: true },
  { match: "x", nested: {} },
  { match: "x", nested: { deep: "b" } },
  { match: "x", list: [1, "a"] },
  { match: "x", list: 2 },
  "text",
  null,
]

const context = {} as FunctionContext

describe("createRulesetFunction (differential with spectral-core)", () => {
  const theirs = spectral.createRulesetFunction({ input: null, options: SCHEMA }, function named() {
    return undefined
  })
  const ours = createRulesetFunction({ input: null, options: SCHEMA }, function named() {
    return undefined
  })

  it.each(OPTIONS.map((options) => [JSON.stringify(options), options] as const))("options %s", (_name, options) => {
    expect(outcome(() => ours.validator?.(options))).toEqual(outcome(() => theirs.validator(options)))
  })

  it("names the function, keeps its schemas and remembers valid option objects", () => {
    expect(ours.name).toBe("named")
    expect(Reflect.get(ours, "schemas")).toEqual({ input: null, options: SCHEMA })
    const options = { match: "x" }
    ours.validator?.(options)
    ours.validator?.(options)
    expect(ours(1, options, context)).toBeUndefined()
  })

  it("accepts only null without options", () => {
    const anonymous = createRulesetFunction({ input: null, options: null }, () => [{ message: "m" }])
    Object.defineProperty(anonymous, "name", { value: "" })
    expect(anonymous(1, null, context)).toEqual([{ message: "m" }])
    const unnamed = createRulesetFunction(
      { input: null, options: null },
      (
        () => () =>
          undefined
      )(),
    )
    expect(outcome(() => unnamed.validator?.({}))).toEqual([
      {
        message: '"<unknown>" function does not accept any options',
        code: "invalid-function-options",
        path: ["functionOptions"],
      },
    ])
  })

  it("skips invalid input, or reports it with the schema's errorMessage", async () => {
    const input = { type: "string", errorMessage: "must be a string" }
    const skipping = createRulesetFunction({ input, options: null }, () => [{ message: "ran" }])
    const reporting = createRulesetFunction({ input, errorOnInvalidInput: true, options: null }, () => [
      { message: "ran" },
    ])
    const plain = createRulesetFunction(
      { input: { type: "string" }, errorOnInvalidInput: true, options: null },
      () => [],
    )
    await settled()
    expect(skipping(1, null, context)).toBeUndefined()
    expect(skipping("s", null, context)).toEqual([{ message: "ran" }])
    expect(reporting(1, null, context)).toEqual([{ message: "must be a string" }])
    expect(plain(1, null, context)).toEqual([{ message: "invalid input" }])
  })

  it("reports options whose schema errors carry no known keyword with Ajv's message", async () => {
    const fn = createRulesetFunction(
      { input: null, options: { type: "object", minProperties: 2, errorMessage: "two please" } },
      () => [],
    )
    await settled()
    expect(outcome(() => fn.validator?.({ a: 1 }))).toEqual([
      { message: "two please", code: "invalid-function-options", path: ["functionOptions"] },
    ])
  })

  it("remembers only option objects, and reports a schema that does not compile once loaded", async () => {
    const text = createRulesetFunction({ input: null, options: { type: "string" } }, () => [])
    text.validator?.("a")
    // a fresh validator, whose Ajv fallback is not loaded yet: such schemas are compiled at the first check
    vi.resetModules()
    const fresh = await import("./create-function.ts")
    const missing = fresh.createRulesetFunction(
      {
        input: { type: "string", errorMessage: 1 },
        errorOnInvalidInput: true,
        options: { type: "object", errorMessage: 1 },
      },
      () => [],
    )
    await fresh.settled()
    expect(outcome(() => missing.validator?.({}))).toEqual([
      {
        message: '"<unknown>" function must be valid'.replace(
          '"<unknown>" function',
          '"functionOptions" of "<unknown>" function',
        ),
        code: "invalid-function-options",
        path: ["functionOptions"],
      },
    ])
    expect(missing(1, {}, context)).toEqual([{ message: "invalid input" }])
  })

  it("throws what Ajv's compile throws", () => {
    expect(() => createRulesetFunction({ input: null, options: { type: "nope" } }, () => [])).toThrow()
  })
})
