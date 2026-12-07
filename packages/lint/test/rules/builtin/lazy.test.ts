import type { FunctionContext, RuleFunction } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { lazyFunction } from "../../../src/rules/builtin/lazy.ts"

const context = {} as FunctionContext

const validator = (): void => {}

const named = (name: string, fn: RuleFunction, check?: (options: unknown) => void): RuleFunction => {
  Object.defineProperty(fn, "name", { value: name })
  if (check !== undefined) fn.validator = check
  return fn
}

describe("lazyFunction", () => {
  it("loads once on the first call, answers asynchronously then, synchronously after", async () => {
    let loads = 0
    const stub = named("stubbed", () => undefined, validator)
    const lazy = lazyFunction(stub, async () => {
      loads++
      return named("real", (input) => [{ message: String(input) }])
    })
    expect(lazy.name).toBe("stubbed")
    expect(lazy.validator).toBe(validator)
    const first = lazy("a", null, context)
    const second = lazy("b", null, context)
    expect(first).toBeInstanceOf(Promise)
    expect(await first).toEqual([{ message: "a" }])
    expect(await second).toEqual([{ message: "b" }])
    expect(lazy("c", null, context)).toEqual([{ message: "c" }])
    expect(loads).toBe(1)
  })

  it("retries a failed load and keeps a stub without a validator", async () => {
    let attempts = 0
    const lazy = lazyFunction(
      named("plain", () => undefined),
      async () => {
        attempts++
        if (attempts === 1) throw new Error("not yet")
        return () => [{ message: "loaded" }]
      },
    )
    expect(lazy.validator).toBeUndefined()
    await expect(lazy(null, null, context)).rejects.toThrow("not yet")
    expect(await lazy(null, null, context)).toEqual([{ message: "loaded" }])
    expect(attempts).toBe(2)
  })
})
