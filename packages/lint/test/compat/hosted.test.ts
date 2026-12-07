// The converter helpers `hosted` and `spectralKernel`: a Spectral function at a match, with Spectral's lint targets,
// options, function context and message; values and paths of the resolved tree for resolved rules.

import { describe, expect, it } from "vite-plus/test"
import type { BundleFacts, FunctionContext, JsonPath, NodeView, Report, RuleContext } from "../../src/core/index.ts"
import { FunctionFailure } from "../../src/engine/index.ts"
import { hosted, spectralKernel, type HostedFunction } from "../../src/compat/hosted.ts"

const DOCUMENT = {
  openapi: "3.1.0",
  paths: { "/a": { get: { $ref: "#/components/x" } } },
  components: { x: { summary: "s", tags: [{ $ref: "#/components/t" }] }, t: { name: "t" } },
}

const facts = (data: unknown = DOCUMENT): BundleFacts => ({
  source: "/api.json",
  data,
  bundled: false,
  writtenRef: () => undefined,
  unresolved: () => [],
  range: (path) => ({ start: { line: path.length, character: 0 }, end: { line: 0, character: 0 } }),
})

const node = (value: unknown, path: JsonPath, key?: string): NodeView =>
  ({ value, key: key ?? path.at(-1), path, writtenPath: path }) as unknown as NodeView

const run = (visit: ReturnType<typeof hosted>, view: NodeView, bundle: BundleFacts | null = facts()): Report[] => {
  const reports: Report[] = []
  const ctx = {
    report: (report: Report) => reports.push(report),
    bundle: bundle ?? undefined,
  } as unknown as RuleContext
  visit(view, ctx)
  return reports
}

const ranged = (_input: unknown, _options: unknown, context: FunctionContext) =>
  context.document.getRangeForJsonPath([]) === undefined ? undefined : [{ message: "range" }]

/** A function run without the bundle's facts: the inventory knows no document. */
const unfacted = (input: unknown, _options: null, context: FunctionContext) => {
  expect(context.documentInventory.unresolved).toBeUndefined()
  return [{ message: String(input) }]
}

const visitOf = (fn: HostedFunction) => () => run(hosted(fn, {}, { name: "r" }), node("v", ["a"]))

/** The failure a hosted function gives at a lint target below the match. */
const failureOf = (fn: HostedFunction): unknown => {
  try {
    run(hosted(fn, { field: "x" }, { name: "r", resolved: false }), node({ x: 1 }, ["a"]))
  } catch (error) {
    return error
  }
  return undefined
}

describe("hosted", () => {
  it("calls the function on each lint target of the field with its options and Spectral's context", () => {
    const calls: unknown[] = []
    const fn = (input: unknown, options: unknown, context: FunctionContext) => {
      calls.push([input, options, context.path, context.rule, context.document.source])
      return [{ message: `bad ${String(input)}` }, { message: "elsewhere", path: ["info"] }]
    }
    const visit = hosted(
      fn,
      { field: "$..name", functionOptions: { n: 1 } },
      {
        name: "r",
        message: "{{property}}: {{error}}",
        severity: "error",
        resolved: false,
        formats: ["oas3", "nope"],
      },
    )
    const reports = run(visit, node(DOCUMENT.components, ["components"]))
    expect(calls).toEqual([
      [
        "t",
        { n: 1 },
        ["components", "t", "name"],
        {
          name: "r",
          description: null,
          message: "{{property}}: {{error}}",
          severity: 0,
          resolved: false,
          formats: [expect.any(Function)],
        },
        "/api.json",
      ],
    ])
    expect(reports).toEqual([
      { message: "{{property}}: bad t", at: ["components", "t", "name"] },
      { message: "{{property}}: elsewhere", at: ["info"] },
    ])
  })

  it("gives a resolved rule the resolved tree's value and maps its paths to where they are written", () => {
    const seen: unknown[] = []
    const fn = (input: unknown, _options: unknown, context: FunctionContext) => {
      seen.push(input, context.documentInventory.resolved === context.documentInventory.resolved)
      return [{ message: "m" }]
    }
    const reports = run(
      hosted(fn, {}, { name: "r", description: "described" }),
      node(DOCUMENT.components.x, ["paths", "/a", "get"]),
    )
    expect(seen).toEqual([{ summary: "s", tags: [{ name: "t" }] }, true])
    expect(reports).toEqual([{ message: "described", at: ["components", "x"] }])
    // a primitive is the bundle's own value
    expect(run(hosted(fn, {}, { name: "r" }), node("s", ["paths", "/a", "get", "summary"]))).toEqual([
      { message: "m", at: ["components", "x", "summary"] },
    ])
  })

  it("gives the key of a key match, and reads the entry as written without the bundle's facts", () => {
    const fn = unfacted
    expect(run(hosted(fn, { key: true }, { name: "r" }), node({}, ["paths", "/a"], "/a"), null)).toEqual([
      { message: "/a", at: ["paths", "/a"] },
    ])
    expect(run(hosted(fn, {}, { name: "r" }), node("v", ["info"]), null)).toEqual([{ message: "v", at: ["info"] }])
  })

  it("offers the document's views: ranges, source order, associated items", () => {
    const fn = (_input: unknown, _options: unknown, context: FunctionContext) => {
      const { document, documentInventory } = context
      const object = {}
      expect(document.getRangeForJsonPath(["a", "b"])?.start.line).toBe(2)
      expect(document.trapAccess(object)).toBe(object)
      expect(document.parserResult.data).toBe(DOCUMENT)
      expect(documentInventory.graph).toBeNull()
      expect(documentInventory.referencedDocuments).toEqual({})
      expect(documentInventory.findAssociatedItemForPath(["x"], true)).toEqual({
        document,
        path: ["x"],
        missingPropertyPath: ["x"],
      })
      return undefined
    }
    const bundle = facts()
    expect(run(hosted(fn, {}, { name: "r" }), node(1, ["a"]), bundle)).toEqual([])
    expect(run(hosted(fn, {}, { name: "r" }), node(2, ["b"]), bundle)).toEqual([])
    const noRange: BundleFacts = { ...facts(), root: DOCUMENT }
    delete (noRange as { range?: unknown }).range
    expect(run(hosted(ranged, {}, { name: "r" }), node(1, ["a"]), noRange)).toEqual([])
  })

  it("throws for outputs Spectral's runner rejects: promises, non-arrays, invalid results", () => {
    expect(visitOf(async () => Promise.resolve([]))).toThrow('Function "" returned a promise')
    expect(
      visitOf(function named() {
        return { message: "x" }
      }),
    ).toThrow('Function "named" failed: it returned something other than an array')
    expect(visitOf(() => [{ path: [] }])).toThrow(new FunctionFailure('Function "" failed: invalid result', ["a"]))
  })

  it("fails as Spectral's runner words it, under the function's own name, at the lint target", () => {
    const thrown = failureOf(function explode() {
      throw new Error("boom")
    })
    expect(thrown).toBeInstanceOf(FunctionFailure)
    expect(thrown).toMatchObject({ message: 'Function "explode" threw an exception: boom', path: ["a", "x"] })
    const value = failureOf(function quiet() {
      // oxlint-disable-next-line no-throw-literal -- a function may throw anything
      throw "not an error"
    })
    expect(value).toMatchObject({ message: 'Function "quiet" threw an exception', path: ["a", "x"] })
  })
})

describe("spectralKernel", () => {
  it("runs a core function under its name", () => {
    const visit = spectralKernel("truthy", { field: "description" }, { name: "r", message: "{{error}}!" })
    expect(run(visit, node({}, ["info"]))).toEqual([{ message: '#{{print("property")}}must be truthy!', at: ["info"] }])
    expect(() => spectralKernel("nope" as "truthy", {}, { name: "r" })).toThrow("not one of Spectral's core functions")
  })
})
