/* oxlint-disable unicorn/no-thenable -- declarative rules name their checks `then` */
// Units of the declarative superset (design chapter 16 §16.4.6): compact patterns, merged path trees, place
// assertions and the tree form of a rule on hand-made node views (the end-to-end runs are `loader/test/superset`).

import type {
  NativeReport,
  NativeRuleContext,
  NodeView,
  ParentView,
  PathTree,
  Report,
  RuleContext,
  Visitor,
} from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { run } from "../assert-support.ts"
import { compileCheck } from "../../../src/rules/assert/compile.ts"
import { redoclyRule, redoclySource } from "../../../src/rules/assert/redocly/rule.ts"
import { matchPattern, mergeTrees, parsePattern, patternTree } from "../../../src/rules/assert/patterns.ts"
import { declarativeRule } from "../../../src/rules/assert/rule.ts"
import { definedFailures, isCountOptions } from "../../../src/rules/assert/structure.ts"
import { AssertionDefinitionError, type RunState } from "../../../src/rules/assert/types.ts"
import { modelNode } from "../../../src/rules/assert/view.ts"

const P = '#{{print("property")}}'
const V = '#{{print("value")}}'
const a: Visitor = () => undefined
const b: Visitor = () => undefined
const c: Visitor = () => undefined

const keysOf = (tree: PathTree | undefined): string[] => Object.keys(tree ?? {}).filter((key) => key.startsWith("/"))

describe("compact patterns", () => {
  it("parses names, wildcards, prefixes, alternatives and escapes", () => {
    expect(parsePattern("")).toEqual([])
    expect(parsePattern("/")).toEqual([])
    expect(parsePattern("a/*/**/x-*/{b,c*}/d~1e~0")).toEqual([
      { kind: "names", names: [{ name: "a", prefix: false }] },
      { kind: "any" },
      { kind: "deep" },
      { kind: "names", names: [{ name: "x-", prefix: true }] },
      {
        kind: "names",
        names: [
          { name: "b", prefix: false },
          { name: "c", prefix: true },
        ],
      },
      { kind: "names", names: [{ name: "d/e~", prefix: false }] },
    ])
    expect(() => parsePattern("/a*b", ["p"])).toThrow(AssertionDefinitionError)
    // `~2` is a literal `*`; braces inside a name are literal, only a wholly braced segment is an alternation
    expect(parsePattern("/~1pets~1{id}/a~2/{x~2*}/{")).toEqual([
      { kind: "names", names: [{ name: "/pets/{id}", prefix: false }] },
      { kind: "names", names: [{ name: "a*", prefix: false }] },
      { kind: "names", names: [{ name: "x*", prefix: true }] },
      { kind: "names", names: [{ name: "{", prefix: false }] },
    ])
  })

  it("expands names to escaped path-tree keys", () => {
    const tree = patternTree(parsePattern("/~1pets~1{id}/a~2/x~0*"), {})
    expect(keysOf(tree)).toEqual(["/~1pets~1{id}"])
    expect(keysOf(tree["/~1pets~1{id}"])).toEqual(["/a~2"])
    expect(keysOf(tree["/~1pets~1{id}"]?.["/a~2"])).toEqual(["/x~0*"])
  })

  it("matches data in document order, ** with zero or more segments, each place once", () => {
    const data = { a: { x: 1, b: { x: 2, c: [{ x: 3 }] } }, x: 0 }
    expect(matchPattern(data, parsePattern("/**/x")).map((m) => m.value)).toEqual([0, 1, 2, 3])
    expect(matchPattern(data, parsePattern("/**/**/x")).map((m) => m.value)).toEqual([0, 1, 2, 3])
    expect(matchPattern(data, parsePattern("/a/b/c/0/x"))).toEqual([{ path: ["a", "b", "c", 0, "x"], value: 3 }])
    expect(matchPattern(data, parsePattern("/{a,y*}/*")).map((m) => m.path)).toEqual([
      ["a", "x"],
      ["a", "b"],
    ])
    expect(matchPattern("text", parsePattern("/*"))).toEqual([])
  })

  it("builds path trees whose children keep every position (json-crawl picks one child per tree)", () => {
    const merged = mergeTrees([
      patternTree(parsePattern("/p/x-a"), { visit: a }),
      patternTree(parsePattern("/p/x-*"), { visit: b }),
      patternTree(parsePattern("/p/*"), { visit: c }),
      patternTree(parsePattern("/p/x-ab*"), { visit: c }),
    ])
    const p = merged["/p"]
    expect(keysOf(p).sort()).toEqual(["/*", "/x-*", "/x-a", "/x-ab*"])
    expect(p?.["/x-a"]?.visit).not.toBe(a)
    expect(p?.["/*"]?.visit).toBe(c)
    expect(keysOf(patternTree(parsePattern("/**"), { visit: a }))).toEqual(["/**"])
    const prefixes = mergeTrees([{ "/x-ab*": { visit: a }, "/x-*": { visit: b } }, { "/x-abc": { visit: c } }])
    expect(keysOf(prefixes).sort()).toEqual(["/x-*", "/x-ab*", "/x-abc"])
    const reversed = mergeTrees([{ "/x-*": { visit: b }, "/x-ab*": { visit: a } }, { "/x-abc": { visit: c } }])
    expect(keysOf(reversed["/x-abc"])).toEqual([])
    // one tree with a key and a wildcard keeps them apart
    expect(mergeTrees([{ "/x": { visit: a }, "/*": { visit: b } }])["/x"]?.visit).toBe(a)
  })
})

describe("place assertions on model nodes", () => {
  it("run on the model crawl (v1 rules) with definedAt after the crawl", () => {
    const data = {
      openapi: "3.1.0",
      info: { title: "T", version: "1" },
      tags: [{ name: "a" }],
      paths: {},
    }
    expect(
      run(
        {
          on: "Api",
          then: [{ field: "x-t", definedAt: "/tags/*/name" }, { count: { path: "tags/*", min: 2 } }],
        },
        {
          ...data,
          "x-t": "b",
        },
      ),
    ).toEqual([' #{{print("property")}}must have at least 2 places matching "tags/*"'])
    const rule = declarativeRule({
      name: "r",
      on: "Api",
      then: { field: "x-t", definedAt: "/tags/*/name" },
    })
    const state = rule.create?.() as RunState
    const reports: NativeReport[] = []
    const context = {
      report: (r: NativeReport) => reports.push(r),
      document: { data: { ...data, "x-t": "b" } },
    }
    const node = modelNode(view({ ...data, "x-t": "b" }, []))
    rule.check?.(node, context as unknown as NativeRuleContext, state)
    rule.finalize?.(state, context as unknown as NativeRuleContext)
    expect(reports).toEqual([{ message: '#{{print("value")}} is not defined at /tags/*/name', path: ["x-t"] }])
  })

  it("selects the node's key with key: true in the Spectral dialect only", () => {
    expect(() => compileCheck({ key: true, truthy: true })).toThrow('"key" is part of the Spectral dialect only')
    expect(() => compileCheck({ key: true, field: "a", truthy: true }, { spectral: true })).toThrow(
      '"key" and "field" exclude each other',
    )
  })

  it("rejects invalid values", () => {
    for (const check of [
      { definedAt: "" },
      { definedAt: "/a*b" },
      { count: { path: "a" } },
      { count: { path: "a", min: -1 } },
      { count: { path: "a", min: 1, other: 1 } },
      { count: { path: "/a*b", min: 1 } },
      { unique: 3 },
      { not: { unique: "Api" } },
    ])
      expect(() => compileCheck(check, { unique: true })).toThrow(AssertionDefinitionError)
  })
})

describe("declarative rules with path targets", () => {
  it("rejects rules without targets, empty paths and wrong positions", () => {
    for (const definition of [
      { then: { defined: true } },
      { paths: {} },
      { paths: { openapi: [] } },
      { paths: { openapi: { x: {} } } },
      { paths: { openapi: { "/x": 1 } } },
      { paths: { openapi: { "/x": { then: { defined: true }, other: 1 } } } },
      { kinds: "Api", paths: { openapi: { "/x": {} } } },
      { kinds: [], then: { defined: true } },
    ])
      expect(() => declarativeRule({ name: "r", ...definition })).toThrow(AssertionDefinitionError)
  })

  it("compiles to a tree rule on the tree route; follow: written keeps kind rules on v1", () => {
    const rule = declarativeRule({
      name: "r",
      paths: { openapi: { "/info": { then: { defined: true } } } },
    })
    expect(rule.route).toBe("tree")
    expect(rule.on).toEqual([])
    expect(rule.tree?.paths?.["openapi"]?.["/info"]?.visit).toBeTypeOf("function")
    expect(declarativeRule({ name: "r", kinds: "Api", follow: "written", then: { defined: true } }).route).toBe(
      undefined,
    )
  })
})

/** A node view over a value at a path (a stand-in for the tree engine's view). */
const view = (value: unknown, path: (string | number)[], init: Partial<NodeView> = {}): NodeView => {
  const parent: ParentView = {
    value: {},
    key: "paths",
    kind: "oas:Paths",
    labels: [],
    reference: false,
    path: ["paths"],
    parent: () => undefined,
  }
  return {
    value,
    key: path.at(-1),
    container: undefined,
    kind: "",
    labels: [],
    family: "openapi",
    version: "oas3_1",
    scope: null,
    path,
    writtenPath: path,
    followed: false,
    parent: (kind) => (kind === undefined || kind === "oas:Paths" ? parent : undefined),
    ref: () => undefined,
    prop: () => undefined,
    ...init,
  }
}

/** Runs a tree rule's visitor and finalizer on views; the reports with their places. */
const runTree = (definition: Record<string, unknown>, visits: readonly [string, NodeView][], bundle = true) => {
  const rule = declarativeRule({ name: "r", ...definition })
  const tree = rule.tree
  const reports: Report[] = []
  const state = tree?.create?.({}) as RunState
  const root = { openapi: "3.1.0", info: {}, tags: [{ name: "a" }] }
  const ctx = {
    options: {},
    state,
    profile: "native",
    report: (report: Report) => reports.push(report),
    message: () => "",
    sourceDocument: () => undefined,
    ...(bundle
      ? {
          bundle: {
            source: "api.yaml",
            data: root,
            bundled: false,
            writtenRef: (path: readonly unknown[]) =>
              path.join("/") === "paths/x/schema" ? { source: null, path: [], ref: "#/a" } : undefined,
            unresolved: () => [],
          },
        }
      : {}),
  } as unknown as RuleContext
  for (const [family, node] of visits) {
    const at = node.path.reduce<PathTree | undefined>(
      (t, key) => t?.[`/${String(key)}`] ?? t?.["/*"],
      tree?.paths?.[family],
    )
    at?.visit?.(node, ctx)
    if (tree?.kinds !== undefined) tree.visit?.(node, ctx)
  }
  tree?.finalize?.(ctx)
  return reports.map((r) => `${String(r.path ?? r.at)} ${r.message}`)
}

describe("the tree form on node views", () => {
  it("reads kinds, scopes, formats and written references through the view", () => {
    const reports = runTree(
      {
        paths: {
          openapi: {
            "/paths/*": {
              kinds: ["oas:PathItem"],
              then: [
                { field: "schema", ref: false },
                { field: "operationId", unique: "oas:Paths" },
                { formats: ["oas3_1"], field: "summary", defined: true },
                { field: "tag", definedAt: "/tags/*/name" },
              ],
            },
          },
        },
      },
      [
        [
          "openapi",
          view({ schema: {}, operationId: "a", tag: "a" }, ["paths", "x"], {
            kind: "oas:PathItem",
          }),
        ],
        ["openapi", view({ operationId: "a", tag: "b" }, ["paths", "y"], { kind: "oas:PathItem" })],
        ["openapi", view({}, ["paths", "z"], { kind: "", labels: ["Other"] })],
      ],
    )
    expect(reports).toEqual([
      `schema ${P}must not be a reference`,
      `summary ${P}must be defined`,
      `operationId ${V} must be unique in the oas:Paths (also at #/paths/x/operationId)`,
      `summary ${P}must be defined`,
      `paths,y,tag ${V} is not defined at /tags/*/name`,
    ])
  })

  it("runs without the bundle's facts and for families the model does not know", () => {
    const reports = runTree(
      {
        kinds: "Api",
        then: [
          { field: "x", ref: true },
          { formats: ["oas3_1"], field: "y", defined: true },
        ],
        paths: { openapi: { "/none": {} } },
      },
      [["openapi", view({ x: {} }, [], { kind: "oas:Document", family: "custom", labels: ["Api"] })]],
      false,
    )
    expect(reports).toEqual([`x ${P}must be a reference`])
    const named = runTree({ kinds: "Api", then: { property: "name", defined: true }, follow: "resolved" }, [
      [
        "openapi",
        view({}, [], {
          kind: "oas:Document",
          labels: ["Api"],
          prop: (name) => (name === "name" ? "T" : undefined),
        }),
      ],
    ])
    expect(named).toEqual([])
  })
})

describe("the Spectral dialect", () => {
  it("selects Spectral's targets, rejects canonical properties and other dialects", () => {
    const state: RunState = { root: undefined, referenced: undefined, unique: new Map() }
    const node = modelNode(view({ a: { x: 1 } }, []))
    const nested = compileCheck({ field: "a", not: { field: "x", defined: true } }, { spectral: true })
    // the check has no assertion of its own: its `not` decides (`x` is not a member of the node itself)
    expect(nested({ node, state, formats: null })).toEqual([])
    const schema = compileCheck({ field: "a", schema: { type: "object" } }, { spectral: true })
    expect(schema({ node, state, formats: null })).toEqual([])
    const rule = redoclyRule({
      id: "rule/x",
      definition: { subject: { type: "Info" }, assertions: { defined: true } },
      versions: ["oas3_1"],
    }).rule
    expect(rule === undefined ? undefined : redoclySource(rule)).toMatchObject({
      id: "rule/x",
      custom: false,
    })
    // a rule that is only its tree-rule port has no v1 kinds, so no Redocly source
    if (rule !== undefined) expect(redoclySource({ ...rule, on: undefined } as never)).toBeUndefined()
    expect(() => compileCheck({ keys: true, defined: true }, { spectral: true })).toThrow(/"keys" is not part/)
    expect(() => declarativeRule({ name: "r", dialect: "other", on: "Api", then: { defined: true } })).toThrow(
      /"dialect"/,
    )
  })
})

describe("units of the tree form", () => {
  it("model nodes of views: pointers, parents and properties", () => {
    const node = modelNode(view({}, ["paths", "a/b"], { prop: () => "p" }))
    expect(node.pointer()).toBe("#/paths/a~1b")
    expect(node.get("name")).toBe("p")
    const parent = node.parent()
    expect(parent?.pointer()).toBe("#/paths")
    expect(parent?.get("name")).toBeUndefined()
    expect(parent?.parent()).toBeUndefined()
    expect(node.parent("oas:Schema")).toBeUndefined()
  })

  it("definedAt skips objects and nulls; count needs a bound; follow is written or resolved", () => {
    const state: RunState = {
      root: undefined,
      referenced: undefined,
      unique: new Map(),
      defined: new Map(),
    }
    const check = compileCheck({ field: "t", definedAt: "/n" }, { unique: true })
    const node = modelNode(view({ t: [null, {}, "x"] }, []))
    expect(check({ node, state, formats: null })).toEqual([])
    expect(definedFailures(state, { n: "y" }).map((f) => f.path)).toEqual([["t", 2]])
    expect(definedFailures({ root: undefined, referenced: undefined, unique: new Map() }, {})).toEqual([])
    expect(isCountOptions([])).toBe(false)
    expect(() => declarativeRule({ name: "r", kinds: "Api", follow: "x", then: { defined: true } })).toThrow(
      AssertionDefinitionError,
    )
    expect(() => declarativeRule({ name: "r", paths: { swagger: { "/x": { then: { defined: true } } } } })).toThrow(
      /unknown API type/,
    )
  })

  it("runs merged positions and skips a position whose when fails", () => {
    const reports = runTree(
      {
        paths: {
          openapi: {
            "/info": { when: { field: "x", defined: true }, then: { field: "y", defined: true } },
            "/{info,tags}": { then: { field: "z", defined: true } },
          },
        },
      },
      [["openapi", view({}, ["info"])]],
    )
    expect(reports).toEqual([`z ${P}must be defined`])
  })
})
