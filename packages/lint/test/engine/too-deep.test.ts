// Documents nested deeper than the stack allows: a stage that stops at the stack limit gives `document-too-deep`, the
// other stages' results stay, and the run does not reject.

import { oas3 } from "../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { brief, memoryBundle, memoryDocument, nativeRule, reportAt, ruleset } from "./memory.ts"
import { lint } from "../../src/engine/lint.ts"
import { appendAll, overflowed, tooDeep, untilOverflow } from "../../src/engine/too-deep.ts"

const SOURCE = "/api/openapi.json"

const stage = (name: string): string =>
  `document-too-deep 0  Document is nested too deeply: ${name} stopped at the stack limit @${SOURCE}`

describe("document-too-deep", () => {
  it("stops each stage at a RangeError and keeps the others", async () => {
    const throwing: PropertyDescriptor = {
      enumerable: true,
      get: () => {
        throw new RangeError("deep")
      },
    }
    // the getter goes in after bundling, which reads the data first
    const run = async (
      data: Record<string, unknown>,
      [key, member]: [string, string],
      rules: Parameters<typeof ruleset>[0],
      extra = {},
    ): Promise<string[]> => {
      const bundled = await memoryBundle(memoryDocument(SOURCE, data))
      Object.defineProperty(data[key] as object, member, throwing)
      return brief(await lint(bundled, ruleset(rules, extra)))
    }
    const oas = { formats: [oas3] }
    const info = reportAt("info", [["info", "title"]], { message: "{{value}}" })
    const crawl = nativeRule("crawl", ["oas:Info"], { check: (_node, context) => context.report({ message: "ran" }) })
    expect(await run({ openapi: "3.0.0", paths: { "/a": {} } }, ["paths", "/a"], [crawl], oas)).toEqual([
      stage("the native rules"),
    ])
    expect(await run({ info: { title: "t" } }, ["info", "title"], [info])).toEqual([stage("result mapping")])
    const failing = Object.assign(
      () => {
        throw new RangeError("deep")
      },
      { displayName: "deep" },
    )
    expect(await run({ info: {} }, ["info", "x"], [crawl], { formats: [failing] })).toEqual([stage("format detection")])
  })

  it("names each stage and the source", () => {
    const entry = memoryDocument(SOURCE, {})
    expect(tooDeep(entry, "formats").message).toBe(
      "Document is nested too deeply: format detection stopped at the stack limit",
    )
    expect(tooDeep(entry, "native").message).toContain("the native rules")
    expect(tooDeep(entry, "results").message).toContain("result mapping")
    expect(tooDeep(memoryDocument(null, {}), "native")).not.toHaveProperty("source")
  })

  it("stops on RangeError only", () => {
    expect(overflowed(() => undefined)).toBe(false)
    expect(
      overflowed(() => {
        throw new RangeError("deep")
      }),
    ).toBe(true)
    expect(() =>
      overflowed(() => {
        throw new TypeError("bug")
      }),
    ).toThrow("bug")
    expect(untilOverflow(() => 1)).toBe(1)
    expect(
      untilOverflow(() => {
        throw new RangeError("deep")
      }),
    ).toBeUndefined()
    expect(() =>
      untilOverflow(() => {
        throw new TypeError("bug")
      }),
    ).toThrow("bug")
  })

  it("appends more items than a spread call can take", () => {
    const target = [0]
    appendAll(
      target,
      Array.from({ length: 300_000 }, (_, i) => i + 1),
    )
    expect(target).toHaveLength(300_001)
    expect(target.at(-1)).toBe(300_000)
  })
})
