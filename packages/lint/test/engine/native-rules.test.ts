// Native rules of the v1 API (`NativeRule`: `on`, `when`, `check`, `create`, `finalize`) as the engine runs them: on
// the tree engine's walk through the v1 adapter (the model crawl is gone since stage T7).

import type { ModelNode, NativeRule } from "../../src/core/index.ts"
import { oas3 } from "../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { brief, memoryBundle, memoryDocument, nativeRule, ruleset } from "./memory.ts"
import { lint } from "../../src/engine/lint.ts"
import type { LintStats } from "../../src/engine/types.ts"

const SOURCE = "/api/openapi.json"

const document = {
  openapi: "3.0.3",
  info: { title: "t", version: "1" },
  paths: {
    "/pets": {
      get: { operationId: "list", responses: { "200": { $ref: "#/components/responses/Ok" } } },
      post: { operationId: "create", responses: { "200": { $ref: "#/components/responses/Ok" } } },
    },
  },
  components: { responses: { Ok: { description: "" } } },
}

/** Native rules of the v1 API on the default engine (the tree engine's walk through the v1 adapter, stage T7). */
const run = async (rules: NativeRule[], stats?: LintStats, data: unknown = document) =>
  lint(
    await memoryBundle(memoryDocument(SOURCE, data)),
    ruleset(rules, { formats: [oas3] }),
    stats === undefined ? {} : { stats },
  )

const description = (needs: "raw" | "resolved") =>
  nativeRule(`${needs}-description`, ["oas:Response"], {
    needs,
    check: (node, context) => {
      if (node.get("description") === "") context.report({ message: "empty description" })
    },
  })

describe("native rules", () => {
  it("runs each rule once per node, also when it subscribes to the format kind and the canonical kind", async () => {
    const seen: string[] = []
    const rule = nativeRule("op", ["oas:Operation", "Operation", "oas:Operation"], {
      message: "{property} {error}",
      check: (node, context) => {
        seen.push(node.pointer())
        context.report({ message: String(node.get("name")) })
      },
    })
    const stats: LintStats = { visited: 0, replayed: 0, calls: 0, memoHits: 0, resolved: false }
    const results = await run([rule], stats)
    expect(seen).toEqual(["/paths/~1pets/get", "/paths/~1pets/post"])
    expect(brief(results)).toEqual([
      `op 1 paths//pets/get "get" list @${SOURCE}`,
      `op 1 paths//pets/post "post" create @${SOURCE}`,
    ])
  })

  it("filters nodes with `when`, reports at other nodes and below them, collects and finalizes", async () => {
    const rule: NativeRule<{ count: number }> = nativeRule("collect", ["Operation"], {
      when: (node) => node.get("name") === "create",
      create: () => ({ count: 0 }),
      check: (node: ModelNode, context, state: { count: number }) => {
        state.count++
        const parent = node.parent()
        if (parent !== undefined) context.report({ message: "parent", at: parent, path: ["post"] })
        context.report({ message: "same", path: [] })
      },
      finalize: (state: { count: number }, context) => {
        context.report({ message: `checked ${state.count} of ${context.nodes("Operation").length}` })
        context.report({ message: "info", at: context.nodes("oas:Info")[0] as ModelNode })
        expect(context.options).toEqual({ level: 1 })
        expect(context.document.source).toBe(SOURCE)
      },
      options: { level: 1 },
    }) as NativeRule<{ count: number }>
    const results = await run([rule])
    expect(brief(results)).toEqual([
      `collect 1  checked 1 of 2 @${SOURCE}`,
      `collect 1 info info @${SOURCE}`,
      `collect 1 paths//pets/post parent @${SOURCE}`,
      `collect 1 paths//pets/post same @${SOURCE}`,
    ])
  })

  it("turns exceptions of create, check and finalize, and invalid reports, into rule-errors", async () => {
    const rules = [
      nativeRule("a-create", ["Api"], {
        create: () => {
          throw new Error("no state")
        },
      }),
      nativeRule("b-check", ["Operation"], {
        check: () => {
          throw new Error("bad node")
        },
      }),
      nativeRule("c-finalize", ["Api"], {
        finalize: () => {
          throw new Error("late")
        },
      }),
      nativeRule("d-report", ["Api"], {
        check: (_node, context) => context.report({ message: 42 as never }),
      }),
    ]
    expect(brief(await run(rules))).toEqual([
      `rule-error 0  Rule "a-create": create threw an exception: no state @${SOURCE}`,
      `rule-error 0  Rule "c-finalize": finalize threw an exception: late @${SOURCE}`,
      `rule-error 0  Rule "d-report": report() needs a message string @${SOURCE}`,
      `rule-error 0 paths//pets/get Rule "b-check": check threw an exception: bad node @${SOURCE}`,
    ])
  })

  it("crawls the resolved tree for rules that need it and maps results to the definitions", async () => {
    const results = await run([description("raw"), description("resolved")])
    expect(brief(results)).toEqual([
      `raw-description 1 components/responses/Ok empty description @${SOURCE}`,
      `resolved-description 1 components/responses/Ok empty description @${SOURCE}`,
    ])
  })

  it("gives a result the severity its report forces, unless an override turns the rule off", async () => {
    const forced = nativeRule("forced", ["Api"], {
      check: (_node, context) => {
        context.report({ message: "forced", severity: 0 })
        context.report({ message: "own" })
      },
    })
    expect(brief(await run([forced]))).toEqual([`forced 0  forced @${SOURCE}`, `forced 1  own @${SOURCE}`])
    const off = await lint(
      await memoryBundle(memoryDocument(SOURCE, document)),
      {
        ...ruleset([forced], { formats: [oas3] }),
        locationOverrides: [{ source: SOURCE, path: [], rules: { forced: -1 } }],
      },
      {},
    )
    expect(brief(off)).toEqual([])
  })

  it("runs rules only for their families and formats", async () => {
    const report = nativeRule("x", ["Api"], { check: (_node, context) => context.report({ message: "m" }) })
    const results = await run([
      { ...report, name: "async-only", families: ["asyncapi"] },
      { ...report, name: "openapi-only", families: ["openapi"] },
      { ...report, name: "no-format", formats: [] },
    ])
    expect(brief(results)).toEqual([`openapi-only 1  m @${SOURCE}`])
  })

  it("give the resolved tree of the bundle on its walk (values by need)", async () => {
    const seen: unknown[] = []
    const rule = nativeRule("values", ["Api"], {
      check: (_node, context) => {
        const values = context.resolvedValues?.()
        seen.push(values?.bundlePath(["paths", "/pets", "get", "responses", "200", "description"]))
      },
    })
    // a copy: the first resolved tree of this document object is the rule's, built from the reference graph's sites
    await run([rule], undefined, structuredClone(document))
    expect(seen).toEqual([["components", "responses", "Ok", "description"]])
  })
})
