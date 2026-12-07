// What runs where: kind targets (a visitor, or a visitor per kind), labels (static, enum, scope, tag services), `once`,
// `when`, path trees (exact, prefix, `/*`, `/**`, indexes, `kinds` filters) and `$ref` sites with `ref` visitors.

import { describe, expect, it } from "vite-plus/test"
import { defineRule, toPointer, type NodeView, type RuleDefinition } from "../../../src/core/index.ts"
import { builtinTree } from "../../../src/kinds/index.ts"
import { runRules } from "../tree.ts"

const doc = {
  openapi: "3.1.0",
  info: { title: "t", version: "1" },
  tags: [{ name: "pets" }],
  paths: {
    "/pets": {
      get: {
        operationId: "list",
        parameters: [{ name: "limit", in: "query", schema: { $ref: "#/components/schemas/Limit" } }],
        responses: {
          200: { description: "ok", content: { "a/b": { schema: { $ref: "#/components/schemas/Limit" } } } },
        },
      },
    },
    "x-hidden": { get: {} },
  },
  components: {
    schemas: { Limit: { type: "integer", enum: [1, 2] }, Unused: { type: "string" }, Bad: { $ref: "#/nowhere" } },
  },
}

/** Lines `<rule> <kind> <pointer> <scope>` of every visit of the rules. */
const visits = (
  rules: (log: string[]) => readonly RuleDefinition[],
  data: unknown = doc,
  tagServices = false,
): string[] => {
  const log: string[] = []
  runRules(rules(log), data, { tagServices })
  return log
}

const record =
  (log: string[], name: string) =>
  (node: NodeView): void =>
    void log.push(`${name} ${node.kind || "-"} ${toPointer(node.path)} ${node.scope ?? "-"}`)

const labels = (tagServices: boolean): string[] =>
  visits(
    (l) => [
      defineRule({ id: "e", severity: "warn", kinds: ["Enum"], once: false, visit: record(l, "enum") }),
      defineRule({ id: "s", severity: "warn", kinds: ["Service"], visit: record(l, "service") }),
      defineRule({ id: "i", severity: "warn", kinds: ["Input"], visit: record(l, "input") }),
    ],
    doc,
    tagServices,
  )

describe("kind targets", () => {
  it("run a rule once per node, on its kinds and labels, kind visitors before label visitors", () => {
    const log = visits((l) => [
      defineRule({ id: "a", severity: "warn", kinds: ["Operation", "oas:Operation"], visit: record(l, "a") }),
      defineRule({ id: "b", severity: "warn", kinds: { "oas:Document": record(l, "b-doc"), Api: record(l, "b-api") } }),
    ])
    expect(log).toEqual(["b-doc oas:Document  -", "b-api oas:Document  -", "a oas:Operation /paths/~1pets/get -"])
  })

  it("visit a value once over its kinds and scopes with `once` (the default), every visit without it", () => {
    const once = visits((l) => [
      defineRule({ id: "o", severity: "warn", kinds: ["oas:Schema"], visit: record(l, "o") }),
    ])
    expect(once).toEqual([
      "o oas:Schema /components/schemas/Limit request",
      "o oas:Schema /components/schemas/Unused -",
    ])
    const every = visits((l) => [
      defineRule({ id: "e", severity: "warn", kinds: ["oas:Schema"], once: false, visit: record(l, "e") }),
    ])
    expect(every).toEqual([
      "e oas:Schema /components/schemas/Limit request",
      "e oas:Schema /components/schemas/Limit response",
      "e oas:Schema /components/schemas/Limit -",
      "e oas:Schema /components/schemas/Unused -",
    ])
  })

  it("label nodes by value and scope: Enum, Input/Output, Service with tags as services", () => {
    expect(labels(false).filter((line) => line.startsWith("service"))).toEqual([])
    expect(labels(true)).toContain("service oas:Tag /tags/0 -")
    expect(labels(false)).toContain("enum oas:Schema /components/schemas/Limit response")
    expect(labels(false)).toContain("input oas:Parameter /paths/~1pets/get/parameters/0 request")
  })

  it("filter with `when` and skip rules of other families and versions", () => {
    const log = visits((l) => [
      defineRule({
        id: "w",
        severity: "warn",
        kinds: ["oas:Schema"],
        once: false,
        when: (node) => node.scope === "response",
        visit: record(l, "w"),
      }),
      defineRule({ id: "f", severity: "warn", families: ["asyncapi"], kinds: ["Api"], visit: record(l, "f") }),
      defineRule({ id: "v", severity: "warn", versions: ["oas3_0"], kinds: ["Api"], visit: record(l, "v") }),
      defineRule({
        id: "k",
        severity: "warn",
        families: ["openapi"],
        versions: ["oas3_1"],
        kinds: ["Api"],
        visit: record(l, "k"),
      }),
      defineRule({ id: "n", severity: "warn", kinds: ["Api"] }),
    ])
    expect(log).toEqual(["k oas:Document  -", "w oas:Schema /components/schemas/Limit response"])
  })
})

describe("$ref sites", () => {
  it("visit the site with the reference kind, then the target, and run `ref` visitors with the reference", () => {
    const log: string[] = []
    runRules(
      [
        defineRule({ id: "r", severity: "warn", kinds: ["oas:Reference"], once: false, visit: record(log, "site") }),
        defineRule({
          id: "x",
          severity: "warn",
          kinds: ["oas:Schema"],
          ref: (node) => {
            const ref = node.ref()
            log.push(`ref ${ref?.written} ${ref?.targetKind ?? "-"} ${toPointer(ref?.targetPath ?? [])}`)
          },
        }),
      ],
      doc,
      {
        writtenRef: (path) =>
          path.includes("parameters") ? { source: "/api/openapi.yaml", path, ref: "./limit.yaml" } : undefined,
      },
    )
    expect(log).toEqual([
      "site oas:Reference /paths/~1pets/get/parameters/0/schema request",
      "ref ./limit.yaml oas:Schema /components/schemas/Limit",
      "site oas:Reference /paths/~1pets/get/responses/200/content/a~1b/schema response",
      "ref #/components/schemas/Limit oas:Schema /components/schemas/Limit",
      "site oas:Reference /components/schemas/Bad -",
      "ref #/nowhere - ",
    ])
  })

  it("has no reference at other nodes", () => {
    const refs: unknown[] = []
    runRules(
      [defineRule({ id: "n", severity: "warn", kinds: ["Api"], visit: (node) => void refs.push(node.ref()) })],
      doc,
    )
    expect(refs).toEqual([undefined])
  })

  it("names the `$ref` bundling inlined at a kind node, not at path positions", () => {
    const refs: unknown[] = []
    const inlined = { openapi: "3.1.0", info: { title: "t", version: "1" }, paths: { "/a": { get: {} } } }
    runRules(
      [
        defineRule({ id: "p", severity: "warn", kinds: ["oas:PathItem"], visit: (node) => void refs.push(node.ref()) }),
        defineRule({
          id: "q",
          severity: "warn",
          paths: { openapi: { "/info": { "/title": { visit: (node) => void refs.push(node.ref()) } } } },
        }),
      ],
      inlined,
      {
        writtenRef: (path) =>
          path[0] === "paths" ? { source: null, path, ref: "./a.yaml" } : { source: "/a.yaml", path, ref: "x.yaml" },
      },
    )
    expect(refs).toEqual([
      undefined,
      {
        written: "./a.yaml",
        source: undefined,
        inlined: true,
        targetKind: "oas:PathItem",
        targetPath: ["paths", "/a"],
      },
    ])
  })
})

describe("path targets", () => {
  it("match exact keys, prefixes, `/*`, `/**` and indexes, merged over rules, in rule order", () => {
    const log: string[] = []
    const at = (name: string) => ({ visit: record(log, name) })
    runRules(
      [
        defineRule({
          id: "p",
          severity: "warn",
          paths: {
            openapi: {
              "/paths": { "/x-*": at("prefix"), "/*": { "/get": at("get") } },
              "/tags": { "/0": at("index"), "/*": { "/name": at("tag-name") } },
            },
          },
        }),
        defineRule({
          id: "d",
          severity: "warn",
          paths: { openapi: { "/components": { "/**": { "/type": at("type") } } } },
        }),
        defineRule({ id: "s", severity: "warn", paths: { asyncapi: { "/channels": at("never") } } }),
      ],
      doc,
    )
    expect(log).toEqual([
      "index oas:Tag /tags/0 -",
      "get oas:Operation /paths/~1pets/get -",
      "prefix - /paths/x-hidden -",
      "type - /components/schemas/Limit/type -",
      "type - /components/schemas/Unused/type -",
    ])
  })

  it("see `$ref` objects as written, values at kind positions, arrays at kind positions, filtered by `kinds`", () => {
    const log: string[] = []
    const schema = { "/schema": { visit: record(log, "schema"), "/$ref": { visit: record(log, "$ref") } } }
    runRules(
      [
        defineRule({
          id: "w",
          severity: "warn",
          paths: {
            openapi: {
              "/paths": { "/*": { "/get": { "/parameters": { "/*": schema, visit: record(log, "list") } } } },
              "/components": {
                "/schemas": {
                  "/*": { kinds: ["Type"], when: (node) => node.key !== "Bad", visit: record(log, "type") },
                },
              },
              "/info": {
                "/title": { visit: record(log, "title") },
                "/version": { kinds: ["Api"], visit: record(log, "no") },
              },
            },
          },
        }),
      ],
      doc,
    )
    expect(log).toEqual([
      "title - /info/title -",
      "list - /paths/~1pets/get/parameters -",
      "schema oas:Reference /paths/~1pets/get/parameters/0/schema request",
      "$ref - /paths/~1pets/get/parameters/0/schema/$ref request",
      "type oas:Schema /components/schemas/Limit -",
      "type oas:Schema /components/schemas/Unused -",
    ])
  })

  it("continue below positions that are no kind node and through `select` values that are none", () => {
    const log: string[] = []
    const asyncapi = {
      asyncapi: "2.6.0",
      info: { title: "a", version: "1" },
      channels: {
        c: { publish: { message: { schemaFormat: "application/vnd.apache.avro;version=1.9.0", payload: { a: 1 } } } },
      },
    }
    runRules(
      [
        defineRule({
          id: "p",
          severity: "warn",
          paths: {
            asyncapi: {
              "/channels": {
                "/*": { "/publish": { "/message": { "/payload": { "/a": { visit: record(log, "a") } } } } },
              },
            },
          },
        }),
      ],
      asyncapi,
    )
    expect(log).toEqual(["a - /channels/c/publish/message/payload/a request"])
  })

  it("compile a state per (position, path positions) on first use", () => {
    const tree = builtinTree("openapi 3.1")
    expect(tree).toBeDefined()
  })
})

describe("compiled visitor lists", () => {
  it("call a visitor once per node however often a rule names it", () => {
    const log: string[] = []
    const visit = record(log, "v")
    const shared = { visit }
    runRules(
      [
        defineRule({ id: "k", severity: "warn", kinds: ["oas:Operation", "oas:Operation", "Operation"], visit }),
        defineRule({ id: "p", severity: "warn", paths: { openapi: { "/info": shared, "/**": shared } } }),
        defineRule({
          id: "x",
          severity: "warn",
          locations: { keys: true },
          paths: {
            openapi: { "/paths": { "/x-*": { visit: record(log, "x") }, "/x-h*": { visit: record(log, "x-h") } } },
          },
        }),
      ],
      doc,
    )
    // `/info` is matched exactly and by `/**`: one call; the operation: once by kind, once by `/**`
    expect(log.filter((line) => line === "v oas:Info /info -")).toHaveLength(1)
    expect(log.filter((line) => line === "v oas:Operation /paths/~1pets/get -")).toHaveLength(2)
    expect(log).toContain("x-h - /paths/x-hidden -")
    expect(log).not.toContain("x - /paths/x-hidden -")
  })

  it("check `once` at primitive nodes and see values at kind positions again as written", () => {
    const log: string[] = []
    const alias = { type: "string" }
    const data = {
      openapi: "3.1.0",
      components: { schemas: { A: alias, B: { type: "array", items: [alias] } } },
      "x-b": alias,
    }
    runRules(
      [
        defineRule({ id: "e", severity: "warn", kinds: ["EnumValue"], visit: record(log, "enum") }),
        defineRule({
          id: "p",
          severity: "warn",
          paths: {
            openapi: {
              "/components": {
                "/schemas": { "/*": { visit: record(log, "schema"), "/items": { visit: record(log, "items") } } },
              },
            },
          },
        }),
      ],
      { ...data, components: { schemas: { ...data.components.schemas, C: alias, E: { enum: ["x"] } } } },
    )
    expect(log).toEqual([
      "schema oas:Schema /components/schemas/A -",
      "schema oas:Schema /components/schemas/B -",
      "items - /components/schemas/B/items -",
      "schema oas:Schema /components/schemas/C -",
      "schema oas:Schema /components/schemas/E -",
      "enum oas:EnumValue /components/schemas/E/enum/0 -",
    ])
  })

  it("check `once` against the other kinds a value was visited with", () => {
    const data = {
      openapi: "3.1.0",
      components: { schemas: { P: { name: "p", in: "query" } } },
      paths: { "/a": { get: { parameters: [{ $ref: "#/components/schemas/P" }] } } },
    }
    const log: string[] = []
    runRules([defineRule({ id: "p", severity: "warn", kinds: ["oas:Parameter"], visit: record(log, "p") })], data)
    expect(log).toEqual(["p oas:Parameter /components/schemas/P request"])
  })

  it("give a kind node far below the one above it its written path", () => {
    const root = { kind: "t:Root", "/deep": { "/x": { "/y": { kind: "t:Y", "/z": { kind: "t:Z" } } } } } as never
    const tree = { id: "t@1", family: "t", version: "t1", prefix: "t", root, kinds: new Map(), revision: 1 }
    const paths: unknown[] = []
    const rule = defineRule({
      id: "z",
      severity: "warn",
      kinds: ["t:Z"],
      visit: (node) => void paths.push(node.parent()?.path),
    })
    runRules([rule], { deep: { x: { y: { z: {} } } } }, { tree })
    expect(paths).toEqual([["deep", "x", "y"]])
  })

  it("visit a primitive `$ref` target without visitors at it", () => {
    const data = {
      openapi: "3.1.0",
      components: { schemas: { E: { enum: [{ $ref: "#/components/schemas/E/enum/1" }, "x"] } } },
    }
    const log: string[] = []
    runRules([defineRule({ id: "a", severity: "warn", kinds: ["Api"], visit: record(log, "api") })], data)
    expect(log).toEqual(["api oas:Document  -"])
  })

  it("read positions of hand-written kind trees without property sources, bases or known scopes", () => {
    const root = {
      kind: "t:Root",
      scope: "sideways",
      "/a": { kind: "t:A", pathKey: true },
      "/r": { kind: "t:R", "/b": { kind: "t:B" } },
    } as never
    const tree = { id: "t@1", family: "t", version: "t1", prefix: "t", root, kinds: new Map(), revision: 1 }
    const seen: unknown[] = []
    runRules(
      [
        defineRule({
          id: "t",
          severity: "warn",
          kinds: ["t:A", "t:Root", "t:B"],
          once: false,
          visit: (node) => void seen.push(node.kind, node.prop("name"), node.scope, node.parent("Nope")),
        }),
      ],
      { a: {}, r: { b: { $ref: "#/x" } }, x: {} },
      { tree },
    )
    expect(seen).toEqual([
      "t:Root",
      undefined,
      null,
      undefined,
      "t:A",
      undefined,
      null,
      undefined,
      "t:B",
      undefined,
      null,
      undefined,
    ])
  })
})
