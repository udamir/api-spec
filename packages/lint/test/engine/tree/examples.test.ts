// `ctx.examples`: the validation visitor of tree rules over `@api-spec/jv/examples` (design chapter 16 §16.2.5).

import { describe, expect, it } from "vite-plus/test"
import { exampleValidator, type Scope, type SiteKind } from "@api-spec/jv/examples"
import {
  defineRule,
  toPointer,
  type ExamplesOptions,
  type JsonPath,
  type NodeView,
  type RuleContext,
} from "../../../src/core/index.ts"
import { buildModel, detectFormats } from "../../../src/model/index.ts"
import { modelFixture, protoFixture, results, runRules, treeOf } from "../tree.ts"
import { RunExamples } from "../../../src/engine/tree/examples.ts"
import { schemaPositions } from "../../../src/engine/tree/run.ts"

const SITES = ["oas:MediaType", "oas:Parameter", "oas:Header", "oas:Schema"] as const

/** A copy of a document: its own root, so its own validators (`@api-spec/jv/examples` keeps one per root). */
const copy = <T>(data: T): T => structuredClone(data)

const document = (): unknown => ({
  openapi: "3.1.0",
  info: { title: "t", version: "1" },
  paths: {
    "/pets": {
      get: {
        parameters: [{ name: "limit", in: "query", schema: { type: "integer" }, example: "ten" }],
        responses: {
          200: {
            description: "ok",
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/Pet" }, example: { id: "x", extra: 1 } },
            },
          },
        },
      },
      post: {
        requestBody: {
          content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" }, example: { id: 2 } } },
        },
        responses: {},
      },
    },
  },
  components: {
    schemas: {
      Pet: { type: "object", properties: { id: { type: "integer" } }, example: { id: false } },
    },
  },
})

/** The validation visitor: every site's results as reports (the shape of the ported example rules). */
const visitor = (options: ExamplesOptions) =>
  defineRule({
    id: "examples",
    severity: "warn",
    kinds: [...SITES],
    once: false,
    visit(node: NodeView, ctx: RuleContext) {
      const examples = ctx.examples?.(options)
      const kind = SITES.find((site) => site === node.kind)
      if (examples === undefined || kind === undefined) return
      for (const r of examples.validateSite(kind, node.value, node.writtenPath, node.scope))
        ctx.report({ at: r.path, message: r.message, onKey: r.onKey })
    },
  })

/**
 * The same sites validated directly with the model's nodes as schema positions, after the crawl (the model's index is
 * complete only then: the v1 rules defer closed validations to `finalize`).
 */
const direct = (data: unknown, options: ExamplesOptions & { version: "oas3_1" }): string[] => {
  const model = buildModel(data, detectFormats(data))
  const sites: [SiteKind, unknown, JsonPath, Scope][] = []
  model.visit((node) => {
    const kind = SITES.find((site) => site === node.kind)
    if (kind !== undefined) sites.push([kind, node.value, node.path, node.scope])
  })
  const validator = exampleValidator(data, { ...options, schemas: () => model.nodes("oas:Schema") })
  return sites.flatMap((site) =>
    validator.validateSite(...site).map((r) => `examples ${toPointer(r.path)} ${r.message}`),
  )
}

describe("ctx.examples", () => {
  it.each<ExamplesOptions>([
    { semantics: "native" },
    { semantics: "native", closed: true },
    { semantics: "redocly" },
    { semantics: "spectral" },
  ])("validates sites as the model's nodes do (%j)", (options) => {
    const got = results(runRules([visitor(options)], copy(document())))
    expect(got.length).toBeGreaterThan(0)
    expect(got.toSorted()).toEqual(direct(copy(document()), { ...options, version: "oas3_1" }).toSorted())
  })

  it("is one validator per document and options, shared by the rules of a run", () => {
    const seen: unknown[] = []
    const rule = (id: string) =>
      defineRule({
        id,
        severity: "hint",
        kinds: ["oas:Document"],
        visit: (_node, ctx) => {
          seen.push(ctx.examples?.({ semantics: "native" }), ctx.examples?.({ semantics: "native", closed: true }))
        },
      })
    runRules([rule("a"), rule("b")], copy(document()))
    expect(seen[0]).toBe(seen[2])
    expect(seen[1]).toBe(seen[3])
    expect(seen[0]).not.toBe(seen[1])
  })

  it("finds nothing in a document of no example version, unless the rule names one", () => {
    const run = new RunExamples({ root: protoFixture(), version: "protoapi", schemaPositions: () => [] })
    const none = run.validator({ semantics: "native" })
    expect([
      none.itemsAt("oas:Schema", {}, [], null),
      none.validate({} as never),
      none.validateSite("oas:Schema", {}, [], null),
    ]).toEqual([[], [], []])
    expect(run.validator({ semantics: "native", version: "oas3_0" }).version).toBe("oas3_0")
  })

  it("reads the schema positions once, when a view that closes objects is built", () => {
    let calls = 0
    const data = copy(document())
    const run = new RunExamples({
      root: data,
      version: "oas3_1",
      schemaPositions: () => {
        calls++
        return []
      },
    })
    const validator = run.validator({ semantics: "redocly" })
    validator.validateSite("oas:Schema", { type: "integer", example: "x" }, ["x"], null)
    run.validator({ semantics: "native", closed: true }).validateSite("oas:Schema", { example: 1 }, ["y"], null)
    expect(calls).toBe(1)
  })
})

describe("the schema positions of a walk", () => {
  it.each(["oas2.yaml", "oas30.yaml", "oas31.yaml", "oas32.yaml", "asyncapi2.yaml", "asyncapi3.yaml"])(
    "are the model's schema nodes, in order (%s)",
    (name) => {
      const data = modelFixture(name)
      const tree = treeOf(data)
      if (tree === undefined) throw new Error(`no tree for ${name}`)
      const model = buildModel(data, detectFormats(data))
      const expected = [...model.nodes("oas:Schema"), ...model.nodes("asyncapi:Schema")]
      const got = schemaPositions(data, tree)
      expect(got.map((p) => toPointer(p.path))).toEqual(expected.map((node) => toPointer(node.path)))
      expect(got.every((p, i) => p.value === expected[i]?.value)).toBe(true)
    },
  )
})
