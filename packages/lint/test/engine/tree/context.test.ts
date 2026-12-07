// The node view, the rule context, reports into the sink and the fail-safe of rule stages.

import { describe, expect, it } from "vite-plus/test"
import { defineRule, toPointer, type NodeView, type PathTree, type TreeRule } from "../../../src/core/index.ts"
import { builtinTree } from "../../../src/kinds/index.ts"
import { results, runRules } from "../tree.ts"
import { Sink } from "../../../src/engine/sink.ts"
import { STATE_LIMIT } from "../../../src/engine/tree/compile.ts"
import { hasDeep, programFor, runTree } from "../../../src/engine/tree/run.ts"
import { treeRule } from "../../../src/engine/tree/rules.ts"

const doc = {
  openapi: "3.1.0",
  info: { title: "Pets", version: "1", description: "the pets" },
  paths: {
    "/pets": {
      get: {
        operationId: "list",
        deprecated: true,
        responses: { 200: { description: "ok", content: { "a/b": { schema: { $ref: "#/components/schemas/Pet" } } } } },
      },
    },
  },
  components: { schemas: { Pet: { type: "object", properties: { name: { type: "string" } } } } },
}

describe("the node view", () => {
  it("shows the node, its parents through `$ref` sites, canonical properties and whether it was followed", () => {
    const seen: string[] = []
    const visit = (node: NodeView): void => {
      const parent = node.parent()
      seen.push(
        [
          node.kind,
          toPointer(node.path),
          toPointer(node.writtenPath),
          node.followed,
          node.family,
          node.version,
          String(node.prop("name")),
          String(node.parent("Operation")?.kind),
          String(node.parent("oas:Paths")?.path.length),
          String(parent?.kind),
          String(parent?.reference),
          String(parent?.parent()?.labels),
          node.key,
          typeof node.container,
        ].join(" "),
      )
    }
    runRules([defineRule({ id: "v", severity: "warn", kinds: ["Operation", "Type", "Field"], visit })], doc)
    expect(seen).toEqual([
      "oas:Operation /paths/~1pets/get /paths/~1pets/get false openapi oas3_1 list undefined 1 oas:PathItem false  get object",
      "oas:Schema /components/schemas/Pet /components/schemas/Pet true openapi oas3_1 Pet oas:Operation 1 oas:Reference true  Pet object",
      "oas:Schema /components/schemas/Pet/properties/name /components/schemas/Pet/properties/name true openapi oas3_1 name oas:Operation 1 oas:Schema false  name object",
    ])
  })

  it("answers properties only at kind nodes, and the root has no parent", () => {
    const seen: unknown[] = []
    runRules(
      [
        defineRule({
          id: "r",
          severity: "warn",
          kinds: ["Api"],
          visit: (node) => void seen.push(node.parent(), node.prop("name")),
        }),
        defineRule({
          id: "p",
          severity: "warn",
          paths: {
            openapi: {
              "/info": {
                visit: (node) => void seen.push(node.prop("name"), node.kind, node.labels),
                "/title": { visit: (node) => void seen.push(node.prop("name"), node.kind) },
              },
            },
          },
        }),
      ],
      doc,
    )
    expect(seen).toEqual([undefined, "Pets", undefined, "oas:Info", [], undefined, ""])
  })
})

describe("canonical properties", () => {
  it("read flags, types through references and the URL path of operations", () => {
    const seen: unknown[] = []
    runRules(
      [
        defineRule({
          id: "p",
          severity: "warn",
          kinds: ["oas:Parameter", "Operation"],
          visit: (node) => void seen.push(node.prop("type"), node.prop("deprecated"), node.prop("path")),
        }),
      ],
      {
        openapi: "3.1.0",
        paths: {
          "/pets": {
            get: {
              deprecated: true,
              parameters: [{ name: "id", in: "query", schema: { $ref: "#/components/schemas/Id" } }],
            },
          },
        },
        components: { schemas: { Id: { type: "integer" } } },
      },
    )
    expect(seen).toEqual([undefined, true, "/pets", "integer", false, undefined])
  })
})

describe("reports", () => {
  it("place a report at the node, below it, at an absolute path, or at the root after the walk", () => {
    const sink = runRules(
      [
        defineRule({
          id: "r",
          severity: "warn",
          kinds: ["Operation"],
          visit(_node, ctx) {
            ctx.report({ message: "here" })
            ctx.report({ message: "below", path: ["responses"] })
            ctx.report({ message: "absolute", at: ["info"] })
          },
          finalize: (ctx) => ctx.report({ message: "after", path: ["paths"] }),
        }),
      ],
      doc,
    )
    expect(results(sink)).toEqual([
      "r /paths/~1pets/get here",
      "r /paths/~1pets/get/responses below",
      "r /info absolute",
      "r /paths after",
    ])
    expect(sink.results[0]?.extras).toBeUndefined()
    expect(sink.results[0]?.rule).toMatchObject({ type: "tree", name: "r", severity: 1 })
  })

  it("carry keys, file locations, `from`, related places, suggestions, severity and documentation", () => {
    const sink = runRules(
      [
        defineRule({
          id: "x",
          severity: "error",
          kinds: ["Type"],
          visit(_node, ctx) {
            ctx.report({
              message: "all",
              onKey: true,
              location: { source: "a.yaml", path: ["x"] },
              from: "site",
              related: [{ at: ["info"], message: "see" }, { path: ["type"] }],
              suggest: ["object"],
              severity: "hint",
              documentationUrl: "https://example.com",
            })
            ctx.report({ message: "from a place", from: { at: ["paths"], onKey: true } })
            ctx.report({ message: "on the key", onKey: true })
          },
          finalize: (ctx) => ctx.report({ message: "no site after the walk", from: "site" }),
        }),
        defineRule({
          id: "y",
          severity: "warn",
          kinds: ["Api"],
          visit: (_node, ctx) => ctx.report({ message: "m", from: "site" }),
        }),
        defineRule({
          id: "z",
          severity: "warn",
          kinds: ["Field"],
          visit: (_node, ctx) => ctx.report({ message: "below the site", from: "site" }),
        }),
      ],
      doc,
    )
    const byMessage = (message: string) => sink.results.find((r) => r.message === message)
    const [all, place, apiSite, after] = ["all", "from a place", "m", "no site after the walk"].map(byMessage)
    expect(all?.extras).toEqual({
      location: { source: "a.yaml", path: ["x"] },
      onKey: true,
      from: {
        path: ["paths", "/pets", "get", "responses", "200", "content", "a/b", "schema"],
        location: undefined,
        onKey: false,
        message: undefined,
      },
      related: [
        { path: ["info"], location: undefined, onKey: false, message: "see" },
        { path: ["components", "schemas", "Pet", "type"], location: undefined, onKey: false, message: undefined },
      ],
      suggest: ["object"],
      severity: 3,
      documentationUrl: "https://example.com",
    })
    expect(place?.extras).toMatchObject({
      from: { path: ["paths"], onKey: true },
      related: [],
      suggest: [],
      severity: undefined,
    })
    expect(apiSite?.extras?.from).toBeUndefined()
    expect(byMessage("below the site")?.extras?.from?.path).toEqual(all?.extras?.from?.path)
    expect(after?.extras?.from).toBeUndefined()
  })

  it("turn a report without a message into the rule's error", () => {
    const sink = runRules(
      [
        defineRule({
          id: "m",
          severity: "warn",
          kinds: ["Api"],
          visit: (_node, ctx) => ctx.report(JSON.parse('{"path":[]}')),
        }),
      ],
      doc,
    )
    expect(results(sink)).toEqual(['m  Rule "m": report() needs a message string'])
  })
})

describe("the rule context", () => {
  it("fills messages of the run's profile, with the native one as fallback", () => {
    const messages: string[] = []
    const rule = defineRule({
      id: "t",
      severity: "warn",
      kinds: ["Api"],
      messages: { hello: { native: "Hello {name} {missing}", redocly: "Hi {name}" }, plain: { native: "Plain" } },
      visit(_node, ctx) {
        messages.push(ctx.message("hello", { name: "Pets" }), ctx.message("plain"), ctx.message("unknown"), ctx.profile)
      },
    })
    runRules([rule], doc)
    runRules([rule], doc, { profile: "redocly" })
    expect(messages).toEqual([
      "Hello Pets {missing}",
      "Plain",
      "unknown",
      "native",
      "Hi Pets",
      "Plain",
      "unknown",
      "redocly",
    ])
  })

  it("gives the options' defaults, the collector state and the Arazzo source documents", () => {
    const seen: unknown[] = []
    runRules(
      [
        defineRule({
          id: "o",
          severity: "warn",
          kinds: ["Api"],
          options: { defaults: { level: 2 } },
          create: (options) => ({ count: options.level }),
          visit: (_node, ctx) => void seen.push(ctx.options, ctx.state, ctx.sourceDocument("api.yaml")),
        }),
        defineRule({
          id: "n",
          severity: "warn",
          kinds: ["Api"],
          visit: (_node, ctx) => void seen.push(ctx.options, ctx.state),
        }),
      ],
      doc,
      { sourceDocuments: new Map([["api.yaml", { openapi: "3.1.0" }]]) },
    )
    expect(seen).toEqual([{ level: 2 }, { count: 2 }, { openapi: "3.1.0" }, {}, undefined])
    const none: unknown[] = []
    runRules(
      [
        defineRule({
          id: "s",
          severity: "warn",
          kinds: ["Api"],
          visit: (_n, ctx) => void none.push(ctx.sourceDocument("x")),
        }),
      ],
      doc,
    )
    expect(none).toEqual([undefined])
  })
})

const boom = (): never => {
  throw new Error("boom")
}

describe("the fail-safe", () => {
  it("reports the first exception of a rule's stage as its error and keeps running the others", () => {
    const sink = runRules(
      [
        defineRule({ id: "v", severity: "warn", kinds: ["Operation"], visit: boom }),
        defineRule({ id: "w", severity: "warn", kinds: ["Operation"], when: boom, visit: () => {} }),
        defineRule({ id: "c", severity: "warn", kinds: ["Api"], create: boom }),
        defineRule({ id: "f", severity: "warn", kinds: ["Api"], finalize: boom }),
        defineRule({ id: "r", severity: "warn", kinds: ["oas:Schema"], ref: () => boom() }),
        defineRule({
          id: "ok",
          severity: "warn",
          kinds: ["Operation"],
          visit: (_n, ctx) => ctx.report({ message: "fine" }),
        }),
      ],
      doc,
    )
    expect(results(sink)).toEqual([
      'c  Rule "c": Function "create" threw an exception: boom',
      'v /paths/~1pets/get Rule "v": Function "visit" threw an exception: boom',
      'w /paths/~1pets/get Rule "w": Function "when" threw an exception: boom',
      "ok /paths/~1pets/get fine",
      'r /paths/~1pets/get/responses/200/content/a~1b/schema Rule "r": Function "ref" threw an exception: boom',
      'f  Rule "f": Function "finalize" threw an exception: boom',
    ])
  })
})

describe("programs", () => {
  it("are compiled once per rule list and kind tree", () => {
    const tree = builtinTree("openapi 3.1")
    if (tree === undefined) throw new Error("tree")
    const rules: readonly TreeRule[] = [
      treeRule(defineRule({ id: "a", severity: "warn", kinds: ["Api"], visit: () => {} })),
    ]
    expect(programFor(rules, tree)).toBe(programFor(rules, tree))
    expect(programFor([...rules], tree)).not.toBe(programFor(rules, tree))
  })

  it("run `create` and `finalize` without a walk for a document of no known type", () => {
    const stages: string[] = []
    const sink = new Sink()
    const rule = treeRule(
      defineRule({
        id: "s",
        severity: "warn",
        kinds: ["Api"],
        create: () => void stages.push("create"),
        visit: () => void stages.push("visit"),
        finalize: () => void stages.push("finalize"),
      }),
    )
    runTree({ rules: [rule], tree: undefined, root: { title: "plain" }, sink, sinkTree: "model-raw" })
    expect(stages).toEqual(["create", "finalize"])
  })

  it("name the rules whose `/**` trees make too many states", () => {
    const tree = builtinTree("openapi 3.0")
    if (tree === undefined) throw new Error("tree")
    const deep = treeRule(defineRule({ id: "deep", severity: "warn", paths: { openapi: { "/**": { "/a": {} } } } }))
    const flat = treeRule(defineRule({ id: "flat", severity: "warn", paths: { openapi: { "/info": {} } } }))
    const kinds = treeRule(defineRule({ id: "kinds", severity: "warn", kinds: ["Api"], visit: () => {} }))
    const rules = [deep, flat, kinds]
    programFor(rules, tree).stateCount = STATE_LIMIT + 1
    const sink = new Sink()
    runTree({ rules, tree, root: { openapi: "3.0.3" }, sink, sinkTree: "model-raw" })
    expect(results(sink)).toEqual([`deep  Rule "deep": Its "/**" path trees make more than ${STATE_LIMIT} states`])
  })

  it("find `/**` positions in cyclic path trees", () => {
    const cyclic: { "/a"?: PathTree } = {}
    cyclic["/a"] = cyclic
    expect(hasDeep(cyclic)).toBe(false)
    expect(hasDeep(undefined)).toBe(false)
    expect(hasDeep({ "/a": { "/**": {} } })).toBe(true)
    expect(hasDeep({ visit: () => {}, "/a": {} })).toBe(false)
  })
})

describe("the entry", () => {
  it("exposes the tree engine", async () => {
    const entry = await import("../../../src/engine/tree/index.ts")
    expect(entry.runTree).toBe(runTree)
    expect(Object.keys(entry).sort()).toEqual(
      [
        "Compiler",
        "Frame",
        "Kernel",
        "STATE_LIMIT",
        "Sink",
        "TreeRun",
        "V1Host",
        "Walker",
        "adaptNative",
        "adaptNatives",
        "programFor",
        "runTree",
        "treeRule",
      ].sort(),
    )
  })
})
