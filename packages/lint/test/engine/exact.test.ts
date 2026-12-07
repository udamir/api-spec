// Exact-pointer suppressions (design 13 F8): an entry suppresses results of its rules at exactly its source and path.

import type { ExactSuppression, NativeRule } from "../../src/core/index.ts"
import { oas3 } from "../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { brief, memoryBundle, memoryDocument, nativeRule, ruleset } from "./memory.ts"
import { lint } from "../../src/engine/lint.ts"
import type { LintStats } from "../../src/engine/types.ts"

const SOURCE = "/api/openapi.json"
const OPERATION = ["paths", "/pets", "get"]

const data = {
  openapi: "3.0.3",
  info: { title: "t", version: "1" },
  paths: { "/pets": { get: { responses: {} } } },
  components: { schemas: { Gone: { $ref: "#/nothing" } } },
}

const summary: NativeRule = nativeRule("summary", ["oas:Operation"], {
  code: "operation-summary",
  canonical: "operation-summary-defined",
  aliases: ["OPERATION_SUMMARY"],
  locations: { missingMember: "member" },
  check: (_node, context) => {
    context.report({ message: "no summary", path: ["summary"] })
    context.report({ message: "below", path: ["responses", "x"] })
  },
})

const failing: NativeRule = nativeRule("failing", ["oas:Info"], {
  check: () => {
    throw new Error("boom")
  },
})

const plain: NativeRule = nativeRule("plain", ["oas:Info"], {
  check: (_node, context) => context.report({ message: "plain" }),
})

const stats = (): LintStats => ({ visited: 0, replayed: 0, calls: 0, memoHits: 0, resolved: false })

const run = async (suppressions: readonly ExactSuppression[] | undefined, counters = stats()) => {
  const options = suppressions === undefined ? { stats: counters } : { stats: counters, suppressions }
  const results = await lint(
    await memoryBundle(memoryDocument(SOURCE, data)),
    ruleset([summary, failing], { formats: [oas3] }),
    options,
  )
  return brief(results).map((line) => line.split(" ").slice(0, 3).join(" "))
}

const ALL = [
  "rule-error 0 info",
  "operation-summary 1 paths//pets/get/summary",
  "invalid-ref 0 components/schemas/Gone/$ref",
  "operation-summary 1 paths//pets/get/responses/x",
]

describe("exact suppressions", () => {
  it("suppress nothing without entries, and do not count", async () => {
    const counters = stats()
    expect(await run(undefined, counters)).toEqual(ALL)
    expect(await run([])).toEqual(ALL)
    expect(counters.suppressed).toBeUndefined()
  })

  it("suppress a rule's result at exactly the path, by name, result code, canonical id or alias", async () => {
    for (const name of ["summary", "operation-summary", "operation-summary-defined", "OPERATION_SUMMARY"]) {
      const counters = stats()
      const entry = { source: SOURCE, path: [...OPERATION, "summary"], rules: [name] }
      expect(await run([entry], counters)).toEqual(ALL.filter((line) => !line.endsWith("/summary")))
      expect(counters.suppressed).toBe(1)
    }
  })

  it("do not suppress below the path, in another source, for another rule or without a source", async () => {
    const counters = stats()
    const entries: ExactSuppression[] = [
      { source: SOURCE, path: OPERATION, rules: ["summary"] },
      { source: "/api/other.json", path: [...OPERATION, "summary"], rules: ["summary"] },
      { source: SOURCE, path: [...OPERATION, "summary"], rules: ["other"] },
      { path: [...OPERATION, "summary"], rules: [] },
    ]
    expect(await run(entries, counters)).toEqual(ALL)
    expect(counters.suppressed).toBe(0)
  })

  it("suppress in every source with `anySource` (vacuum's ignore files), with or without exact entries", async () => {
    const summaryPath = [...OPERATION, "summary"]
    const anywhere: ExactSuppression = { anySource: true, path: summaryPath, rules: ["summary"] }
    const filtered = ALL.filter((line) => !line.endsWith("/summary"))
    expect(await run([anywhere])).toEqual(filtered)
    expect(await run([anywhere, { source: SOURCE, path: summaryPath, rules: ["other"] }])).toEqual(filtered)
  })

  it("suppress every rule without rule names, but rule errors only by `rule-error`; diagnostics by code", async () => {
    const entries: ExactSuppression[] = [
      { source: SOURCE, path: [...OPERATION, "summary"], rules: [] },
      { source: SOURCE, path: [...OPERATION, "summary"], rules: ["x"] },
      { source: SOURCE, path: ["info"], rules: [] },
      { source: SOURCE, path: ["components", "schemas", "Gone", "$ref"], rules: ["invalid-ref"] },
    ]
    expect(await run(entries)).toEqual(["rule-error 0 info", "operation-summary 1 paths//pets/get/responses/x"])
    expect(await run([{ source: SOURCE, path: ["info"], rules: ["rule-error"] }])).toEqual(
      ALL.filter((line) => !line.startsWith("rule-error")),
    )
  })

  it("list the entries that suppressed a result, each once, in the order of first use", async () => {
    const counters = stats()
    const summaryEntry = { source: SOURCE, path: [...OPERATION, "summary"], rules: ["summary"] }
    const byCode = { source: SOURCE, path: [...OPERATION, "summary"], rules: ["operation-summary"] }
    const unused = { source: SOURCE, path: OPERATION, rules: ["summary"] }
    const ref = { source: SOURCE, path: ["components", "schemas", "Gone", "$ref"], rules: ["invalid-ref"] }
    await run([unused, summaryEntry, byCode, ref], counters)
    expect(counters.usedSuppressions).toEqual([ref, summaryEntry, byCode])
    expect(counters.suppressed).toBe(2)
    const none = stats()
    await run(undefined, none)
    expect(none.usedSuppressions).toBeUndefined()
  })

  it("name rules without a result code, canonical id or aliases by their name", async () => {
    const lintPlain = async (rules: string[]) =>
      brief(
        await lint(await memoryBundle(memoryDocument(SOURCE, data)), ruleset([plain], { formats: [oas3] }), {
          suppressions: [{ source: SOURCE, path: ["info"], rules }],
        }),
      ).filter((line) => line.startsWith("plain"))
    expect(await lintPlain(["plain"])).toEqual([])
    expect(await lintPlain(["other"])).toEqual([`plain 1 info plain @${SOURCE}`])
  })
})
