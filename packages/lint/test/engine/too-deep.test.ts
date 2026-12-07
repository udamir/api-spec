// Documents nested deeper than the stack allows: a stage that stops at the stack limit gives `document-too-deep`, the
// other stages' results stay, and the run does not reject.

import { spawnSync } from "node:child_process"
import { oas3 } from "../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import {
  always,
  brief,
  fn,
  memoryBundle,
  memoryDocument,
  nativeRule,
  ruleset,
  spectralRule,
  thenClause,
} from "./memory.ts"
import { lint } from "../../src/engine/lint.ts"
import { appendAll, overflowed, tooDeep, untilOverflow } from "../../src/engine/too-deep.ts"

const SOURCE = "/api/openapi.json"

describe("document-too-deep", () => {
  it("reports a walk that overflows the stack and keeps the other stages' results, in plain Node", () => {
    // the query automaton of the fallback route recurses (the tree route's walk does not: its rules reach any depth)
    // vitest's module wrappers can turn V8's overflow into a TypeError (validator, prepared.test.ts): run in Node
    const memory = JSON.stringify(new URL("./memory.ts", import.meta.url).href)
    const script = `import { oas3 } from ${JSON.stringify(new URL("../../src/model/index.ts", import.meta.url).href)}
import { always, brief, fn, memoryBundle, memoryDocument, nativeRule, ruleset, spectralRule, thenClause } from ${memory}
import { lint } from ${JSON.stringify(new URL("../../src/engine/lint.ts", import.meta.url).href)}
let deep = { leaf: true }
for (let i = 0; i < 200000; i++) deep = { x: deep }
const bundled = await memoryBundle(memoryDocument("${SOURCE}", { openapi: "3.0.0", info: { title: "t" }, deep }))
const walk = spectralRule("walk", "$..leaf", [thenClause(always)], { resolved: false })
const native = nativeRule("crawl", ["oas:Info"], { check: (_node, context) => context.report({ message: "native ran" }) })
console.log(JSON.stringify(brief(await lint(bundled, ruleset([walk, native], { formats: [oas3] }), { engine: "fallback" }))))`
    const child = spawnSync(process.execPath, ["--conditions=source", "--input-type=module", "-e", script], {
      encoding: "utf8",
    })
    expect(child.stderr).toBe("")
    expect(JSON.parse(child.stdout)).toEqual([
      `document-too-deep 0  Document is nested too deeply: the Spectral rules stopped at the stack limit @${SOURCE}`,
      `crawl 1 info native ran @${SOURCE}`,
    ])
  })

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
    const walk = spectralRule("walk", "$..leaf", [thenClause(always)], { resolved: false })
    const title = fn("title", () => [{ message: "m", path: ["info", "title"] }])
    const info = spectralRule("info", "$.info", [thenClause(title)], { resolved: false, message: "{{value}}" })
    const crawl = nativeRule("crawl", ["oas:Info"], { check: (_node, context) => context.report({ message: "ran" }) })
    const stage = (name: string): string =>
      `document-too-deep 0  Document is nested too deeply: ${name} stopped at the stack limit @${SOURCE}`
    expect(await run({ openapi: "3.0.0", info: {}, a: { leaf: 1 } }, ["a", "leaf"], [walk, crawl], oas)).toEqual([
      stage("the Spectral rules"),
      `crawl 1 info ran @${SOURCE}`,
    ])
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
    expect(tooDeep(memoryDocument(null, {}), "spectral")).not.toHaveProperty("source")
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
