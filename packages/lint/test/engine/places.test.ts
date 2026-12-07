// Location conventions beyond Spectral's (design 13 F1, F2, F4–F7): missing members kept in result paths, key ranges,
// the `$ref` as written, the bundle in the native context, related locations, unresolved references per site.

import { range, type JsonPath, type LintResult, type NativeRule, type ParsedDocument } from "../../src/core/index.ts"
import { oas3 } from "../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { memoryBundle, memoryDocument, nativeRule, ruleset, spectralRule, thenClause, truthy } from "./memory.ts"
import { lintDocument } from "../../src/engine/embed.ts"
import { lint } from "../../src/engine/lint.ts"
import type { LintOptions } from "../../src/engine/types.ts"

const ROOT = "/api"
const SOURCE = `${ROOT}/openapi.json`
const PET = `${ROOT}/pet.json`

/** Keys of members at depth d are at `d:1-2`; the root has none. */
const keyed = (document: ParsedDocument): ParsedDocument => ({
  ...document,
  locateKey: (path: JsonPath) =>
    path.length === 0 ? undefined : { source: document.source, range: range(path.length, 1, path.length, 2) },
})

const entryData = () => ({
  openapi: "3.1.0",
  info: { title: "t", version: "1" },
  paths: {
    "/pets": {
      get: {
        responses: { "200": { description: "ok", content: { "x/y": { schema: { $ref: "pet.json" } } } } },
      },
    },
  },
  components: { schemas: { Local: { $ref: "#/components/schemas/Nothing" } } },
})

const FILES = { [PET]: { type: "object", properties: { tag: { type: "string" }, gone: { $ref: "gone.json" } } } }

const run = async (rules: NativeRule[], options: LintOptions = {}, data: unknown = entryData()) =>
  lint(await memoryBundle(keyed(memoryDocument(SOURCE, data)), FILES), ruleset(rules, { formats: [oas3] }), options)

const summary = (extra: Partial<NativeRule> = {}) =>
  nativeRule("summary", ["oas:Operation"], {
    check: (_node, context) => context.report({ message: "no summary", path: ["summary"], onKey: true }),
    ...extra,
  })

const short = (result: LintResult) => ({
  path: result.path.join("/"),
  range: `${result.range.start.line}:${result.range.start.character}-${result.range.end.character}`,
  ...(result.onKey === undefined ? {} : { onKey: result.onKey }),
})

const OPERATION = "paths//pets/get"

describe("missing members (F1) and key ranges (F2)", () => {
  it("keeps Spectral's conventions by default", async () => {
    const results = await run([summary()])
    expect(results.filter((r) => r.code === "summary").map(short)).toEqual([{ path: OPERATION, range: "3:0-3" }])
  })

  it("keeps the member and reports on the key when the rule says so", async () => {
    const rule = summary({ locations: { missingMember: "member", keys: true } })
    const results = await run([rule])
    expect(results.filter((r) => r.code === "summary").map(short)).toEqual([
      { path: `${OPERATION}/summary`, range: "3:1-2", onKey: true },
    ])
  })

  it("takes the run's conventions for rules without their own", async () => {
    const results = await run([summary()], { locations: { missingMember: "member" } })
    expect(results.filter((r) => r.code === "summary").map(short)).toEqual([
      { path: `${OPERATION}/summary`, range: "3:0-3" },
    ])
  })
})

const spectral = (resolved: boolean) =>
  spectralRule(`summary-${resolved}`, "$.paths[*].get", [thenClause(truthy, { field: "summary" })], {
    resolved,
    locations: { missingMember: "member" },
  })

describe("missing members and key ranges in every tree", () => {
  it("keeps the member of Spectral rules on the unresolved and the resolved tree", async () => {
    const bundled = await memoryBundle(memoryDocument(SOURCE, entryData()), FILES)
    const results = await lint(bundled, ruleset([spectral(true), spectral(false)], { formats: [oas3] }))
    expect(results.filter((r) => r.code.startsWith("summary")).map((r) => `${r.code} ${r.path.join("/")}`)).toEqual([
      `summary-false ${OPERATION}/summary`,
      `summary-true ${OPERATION}/summary`,
    ])
  })

  it("keeps the member of a resolved path Spectral does not associate (source-less entry)", async () => {
    const data = { openapi: "3.1.0", info: { title: "t", version: "1" }, paths: { "/p": { $ref: "#/x" } }, x: {} }
    const through = spectralRule("through", "$.paths[*]", [thenClause(truthy, { field: "missing" })], {
      locations: { missingMember: "member" },
    })
    const bundled = await memoryBundle(memoryDocument(null, data))
    const results = await lint(bundled, ruleset([through], { formats: [oas3] }))
    expect(results.filter((r) => r.code === "through").map((r) => [r.path.join("/"), r.source])).toEqual([
      ["paths//p/missing", undefined],
    ])
  })

  it("falls back to the node's range where a document has no key", async () => {
    const atRoot = nativeRule("root", ["oas:Operation"], {
      locations: { keys: true },
      check: (_node, context) => {
        const root = context.nodes("oas:Info")[0]?.parent()
        if (root !== undefined) context.report({ message: "root", path: [], at: root, onKey: true })
        context.report({ message: "member", path: ["summary"], onKey: true })
      },
    })
    const results = await run([atRoot])
    expect(results.filter((r) => r.code === "root").map(short)).toEqual([
      { path: "", range: "0:0-0", onKey: true },
      { path: OPERATION, range: "3:1-2", onKey: true },
    ])
    const plain = await lint(
      await memoryBundle(memoryDocument(SOURCE, entryData()), FILES),
      ruleset([atRoot], { formats: [oas3] }),
    )
    expect(plain.filter((r) => r.code === "root").map(short)).toEqual([
      { path: "", range: "0:0-0", onKey: true },
      { path: OPERATION, range: "3:0-3", onKey: true },
    ])
  })
})

describe("the native context (F4, F5)", () => {
  it("gives the bundle, the `$ref` as written and the reference a node was reached through", async () => {
    const seen: unknown[] = []
    const rule = nativeRule("refs", ["oas:Schema"], {
      check: (node, context) => {
        const site = context.referencedFrom?.(node)
        if (site === undefined) return
        seen.push([node.pointer(), site.pointer(), context.writtenRef?.(site), context.writtenRef?.(site.path)])
        seen.push(context.root === context.document.data)
      },
    })
    await run([rule])
    expect(seen).toEqual([
      [
        "/components/schemas/pet",
        "/paths/~1pets/get/responses/200/content/x~1y/schema",
        {
          source: SOURCE,
          path: ["paths", "/pets", "get", "responses", "200", "content", "x/y", "schema"],
          ref: "pet.json",
        },
        {
          source: SOURCE,
          path: ["paths", "/pets", "get", "responses", "200", "content", "x/y", "schema"],
          ref: "pet.json",
        },
      ],
      false,
    ])
  })
})

const fromRule = (extra: Partial<NativeRule> = {}) =>
  nativeRule("from", ["oas:Schema"], {
    check: (node, context) => {
      const site = context.referencedFrom?.(node)
      if (site === undefined) return
      context.report({
        message: "reached",
        path: ["type"],
        from: { at: site },
        related: [
          { path: ["properties", "tag"], onKey: true, message: "tag" },
          { location: { source: SOURCE, path: ["info", "title", "x"] }, onKey: true },
          { location: { source: "/elsewhere.json", path: ["a"] }, onKey: true },
        ],
      })
    },
    ...extra,
  })

describe("related locations (F6)", () => {
  it("maps `from` and related places to their files when the rule keeps them", async () => {
    const rule = fromRule({ locations: { related: true, keys: true, missingMember: "member" } })
    const [result] = (await run([rule])).filter((r) => r.code === "from")
    expect(result).toMatchObject({ path: ["type"], source: PET })
    expect(result?.from).toEqual({
      source: SOURCE,
      path: ["paths", "/pets", "get", "responses", "200", "content", "x/y", "schema"],
      range: range(8, 0, 8, 8),
    })
    expect(result?.related).toEqual([
      // pet.json has no key locations: the node's range
      { source: PET, path: ["properties", "tag"], range: range(2, 0, 2, 2), onKey: true, message: "tag" },
      { source: SOURCE, path: ["info", "title", "x"], range: range(2, 1, 2, 2), onKey: true },
      { source: "/elsewhere.json", path: ["a"], range: range(0, 0, 0, 0), onKey: true },
    ])
  })

  it("drops them by default, and keeps no `onKey` without key ranges", async () => {
    const [plain] = (await run([fromRule()])).filter((r) => r.code === "from")
    expect(plain === undefined ? [] : Object.keys(plain)).not.toContain("from")
    const [related] = (await run([fromRule({ locations: { related: true } })])).filter((r) => r.code === "from")
    expect(related?.related?.[0]).toEqual({
      source: PET,
      path: ["properties", "tag"],
      range: range(2, 0, 2, 2),
      message: "tag",
    })
    expect(related?.related?.[1]?.path).toEqual(["info", "title"])
  })

  it("has no `from` for a node written below a schema with `$ref` siblings", async () => {
    const data = {
      ...entryData(),
      components: { schemas: { A: { $ref: "#/components/schemas/B", properties: { a: { type: "string" } } }, B: {} } },
    }
    const reached: string[] = []
    const rule = nativeRule("reached", ["oas:Schema"], {
      check: (node, context) => {
        if (context.referencedFrom?.(node) !== undefined) reached.push(node.pointer())
      },
    })
    await run([rule], {}, data)
    expect(reached).toEqual(["/components/schemas/pet", "/components/schemas/B"])
  })
})

describe("related locations without a source, `from` or related places", () => {
  it("keep what the report names", async () => {
    const rule = nativeRule("parts", ["oas:Info"], {
      locations: { related: true, keys: true },
      check: (_node, context) => {
        context.report({ message: "related", related: [{ path: [] }] })
        context.report({ message: "from", from: { path: ["title"] } })
        context.report({ message: "key", onKey: true })
      },
    })
    const results = await lintDocument(
      { data: entryData(), locateKey: (path) => ({ source: null, range: range(9, path.length, 9, 9) }) },
      ruleset([rule], { formats: [oas3] }),
    )
    const own = results.filter((r) => r.code === "parts").toSorted((a, b) => a.message.localeCompare(b.message))
    expect(own.map((r) => ({ message: r.message, from: r.from, related: r.related, range: r.range }))).toEqual([
      {
        message: "from",
        from: { path: ["info", "title"], range: range(0, 0, 0, 0) },
        related: undefined,
        range: range(0, 0, 0, 0),
      },
      { message: "key", from: undefined, related: undefined, range: range(9, 1, 9, 9) },
      {
        message: "related",
        from: undefined,
        related: [{ path: ["info"], range: range(0, 0, 0, 0) }],
        range: range(0, 0, 0, 0),
      },
    ])
  })
})

describe("suggestions and canonical ids", () => {
  it("keeps a report's suggestions and a catalog rule's canonical id when it differs from the code", async () => {
    const suggesting = nativeRule("suggesting", ["oas:Operation"], {
      check: (_node, context) => {
        context.report({ message: "with", suggest: ["a", "b"], documentationUrl: "https://docs/own" })
        context.report({ message: "without", suggest: [], path: ["x"] })
      },
      code: "vendor-id",
      canonical: "canonical-id",
    })
    const same = nativeRule("same", ["oas:Operation"], {
      check: (_node, context) => context.report({ message: "m" }),
      canonical: "same",
    })
    const results = await run([suggesting, same])
    const of = (message: string) => results.find((result) => result.message === message)
    expect(of("with")).toMatchObject({ code: "vendor-id", suggest: ["a", "b"], canonical: "canonical-id" })
    expect(of("without")?.suggest).toBeUndefined()
    expect(of("with")?.documentationUrl).toBe("https://docs/own")
    expect(of("m")?.canonical).toBeUndefined()
  })
})
