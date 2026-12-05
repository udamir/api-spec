// Contract tests of the frozen rule API (design chapter 16 §16.4.8, stage TF): the semantics `@aspec/lint/rule`
// promises, pinned through the library's `lint` (the result pipeline included). A failing test here is a breaking
// change: it needs a major version, or the change is wrong. Rules are written with `defineRule` only.

import { describe, expect, it } from "vite-plus/test"
import { defineRule, type NativeRule, type NodeView, type RuleDefinition, type Ruleset } from "@aspec/lint-core"
import { lint, type Result } from "@aspec/lint-library"
import { clearKinds, defineKinds, registerKinds } from "@aspec/lint-kinds"
import { oas3, oas3_1 } from "@aspec/lint-model"

const DOCUMENT = {
  openapi: "3.1.0",
  info: { title: "Pets", version: "1" },
  paths: {
    "/pets": {
      get: {
        operationId: "listPets",
        parameters: [{ $ref: "#/components/parameters/limit" }],
        responses: {
          "200": {
            description: "ok",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } },
          },
        },
      },
      post: {
        operationId: "createPet",
        requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } } },
        responses: { "201": { description: "created" } },
      },
    },
  },
  components: {
    parameters: { limit: { name: "limit", in: "query", schema: { type: "integer" } } },
    schemas: { Pet: { type: "object", properties: { name: { type: "string" } } } },
  },
}

const SEVERITIES = { error: 0, warn: 1, info: 2, hint: 3 } as const

// The library runs a definition as a native rule's tree port, with the rule's severity and option defaults as a
// configuration that does not set them (what the configuration loader does for rule modules).
const asNative = (tree: RuleDefinition): NativeRule => ({
  type: "native",
  name: tree.id,
  description: null,
  message: null,
  severity: SEVERITIES[tree.severity],
  recommended: true,
  formats: null,
  documentationUrl: null,
  on: [],
  needs: "raw",
  options: tree.options?.defaults ?? {},
  families: null,
  ...(tree.locations === undefined ? {} : { locations: tree.locations }),
  tree,
})

const run = async (...definitions: RuleDefinition[]): Promise<Result[]> => {
  const ruleset: Ruleset = {
    rules: Object.fromEntries(definitions.map((definition) => [definition.id, asNative(definition)])),
    formats: [oas3, oas3_1],
    parserOptions: { duplicateKeys: 0, incompatibleValues: 1 },
    locationOverrides: [],
  }
  return lint({ text: JSON.stringify(DOCUMENT, null, 2), source: "/api/pets.json" }, { ruleset, discover: false })
}

const where = (node: NodeView): string => `${node.path.join("/")} @ ${node.writtenPath.join("/")}`

describe("the node view", () => {
  it("has the members of §16.4.3 at a kind node", async () => {
    const seen: unknown[] = []
    await run(
      defineRule({
        id: "view",
        severity: "warn",
        kinds: ["oas:Operation"],
        visit(node) {
          seen.push({
            kind: node.kind,
            operation: node.labels.includes("Operation"),
            family: node.family,
            version: node.version,
            key: node.key,
            container: Object.keys(node.container as object),
            name: node.prop("name"),
            path: node.path,
            writtenPath: node.writtenPath,
            followed: node.followed,
            ref: node.ref(),
            parent: node.parent()?.kind,
          })
        },
      }),
    )
    expect(seen).toEqual([
      {
        kind: "oas:Operation",
        operation: true,
        family: "openapi",
        version: "oas3_1",
        key: "get",
        container: ["get", "post"],
        name: "listPets",
        path: ["paths", "/pets", "get"],
        writtenPath: ["paths", "/pets", "get"],
        followed: false,
        ref: undefined,
        parent: "oas:PathItem",
      },
      expect.objectContaining({ key: "post", name: "createPet", path: ["paths", "/pets", "post"] }),
    ])
  })

  it("hands out fresh path arrays on every read", async () => {
    const same: boolean[] = []
    await run(
      defineRule({
        id: "fresh",
        severity: "warn",
        kinds: ["oas:Operation"],
        visit: (node) => void same.push(node.path === node.path, node.writtenPath === node.writtenPath),
      }),
    )
    expect(same).toEqual([false, false, false, false])
  })

  it("visits a kind target through a `$ref` at its written path, with the site's scope", async () => {
    const seen: string[] = []
    await run(
      defineRule({
        id: "followed",
        severity: "warn",
        kinds: ["oas:Schema"],
        once: false,
        when: (node) => node.writtenPath.join("/") === "components/schemas/Pet",
        visit: (node) => void seen.push(`${where(node)} ${String(node.scope)} followed=${String(node.followed)}`),
      }),
    )
    expect(seen).toEqual([
      "components/schemas/Pet @ components/schemas/Pet response followed=true",
      "components/schemas/Pet @ components/schemas/Pet request followed=true",
      "components/schemas/Pet @ components/schemas/Pet null followed=false",
    ])
  })

  it('gives path rules with follow: "resolved" the resolved path and the written one', async () => {
    const seen: string[] = []
    const visit = (node: NodeView): void => void seen.push(where(node))
    await run(
      defineRule({
        id: "resolved",
        severity: "warn",
        follow: "resolved",
        paths: { openapi: { "/paths": { "/*": { "/*": { "/parameters": { "/*": { visit } } } } } } },
      }),
    )
    expect(seen).toEqual(["paths//pets/get/parameters/0 @ components/parameters/limit"])
  })

  it('keeps path rules on the written document by default (follow: "written")', async () => {
    const seen: string[] = []
    await run(
      defineRule({
        id: "written",
        severity: "warn",
        paths: {
          openapi: {
            "/paths": { "/*": { "/*": { "/parameters": { "/*": { visit: (node) => void seen.push(where(node)) } } } } },
          },
        },
      }),
    )
    expect(seen).toEqual(["paths//pets/get/parameters/0 @ paths//pets/get/parameters/0"])
  })
})

const count = async (once: boolean | undefined): Promise<number> => {
  let visits = 0
  await run(
    defineRule({
      id: "once",
      severity: "warn",
      kinds: ["oas:Schema"],
      ...(once === undefined ? {} : { once }),
      when: (node) => node.writtenPath.join("/") === "components/schemas/Pet",
      visit: () => void (visits += 1),
    }),
  )
  return visits
}

describe("once", () => {
  it("checks an object once over every kind and scope by default", async () => {
    expect(await count(undefined)).toBe(1)
    expect(await count(true)).toBe(1)
    expect(await count(false)).toBe(3)
  })
})

describe("order (TR-12)", () => {
  it("runs visitors in walk order, rules in rule order at a node, and finalize in rule order", async () => {
    const events: string[] = []
    const rule = (id: string): RuleDefinition =>
      defineRule({
        id,
        severity: "warn",
        kinds: ["oas:Operation"],
        create: () => undefined,
        visit: (node) => void events.push(`${id} ${String(node.key)}`),
        finalize: () => void events.push(`${id} finalize`),
      })
    await run(rule("a"), rule("b"))
    expect(events).toEqual(["a get", "b get", "a post", "b post", "a finalize", "b finalize"])
  })
})

const report = async (definition: RuleDefinition): Promise<Result[]> =>
  (await run(definition)).filter((result) => result.code === definition.id)

const keyAndSite = (locations: RuleDefinition["locations"]): RuleDefinition =>
  defineRule({
    id: "extras",
    severity: "warn",
    kinds: ["oas:Operation", "oas:Parameter"],
    once: false,
    ...(locations === undefined ? {} : { locations }),
    visit(node, ctx) {
      if (node.key === "get") ctx.report({ message: "key", path: ["operationId"], onKey: true, severity: "error" })
      if (node.followed) ctx.report({ message: "site", from: "site", related: [{ at: ["info"] }] })
    },
  })

describe("the report contract", () => {
  it("maps `path` below the visited node and `at` to an absolute path", async () => {
    const results = await report(
      defineRule({
        id: "places",
        severity: "warn",
        kinds: ["oas:Operation"],
        visit(node, ctx) {
          if (node.key === "get") ctx.report({ message: "below", path: ["responses"] })
          if (node.key === "post") ctx.report({ message: "absolute", at: ["info", "title"] })
        },
      }),
    )
    expect(results.map((result) => [result.message, result.path, result.pointer, result.severity])).toEqual([
      ["absolute", ["info", "title"], "/info/title", 1],
      ["below", ["paths", "/pets", "get", "responses"], "/paths/~1pets/get/responses", 1],
    ])
  })

  it("lets `severity` override the rule's; `onKey`, `from` and `related` need the rule's `locations`", async () => {
    const plain = await report(keyAndSite(undefined))
    expect(
      plain.map((result) => [result.message, result.severity, result.range.start, result.onKey, result.from]),
    ).toEqual([
      ["key", 0, { line: 9, character: 23 }, undefined, undefined],
      ["site", 1, { line: 49, character: 14 }, undefined, undefined],
    ])
    const located = await report(keyAndSite({ keys: true, related: true }))
    expect(
      located.map((result) => [
        result.message,
        result.range.start,
        result.onKey,
        result.from?.path,
        result.related?.length,
      ]),
    ).toEqual([
      ["key", { line: 9, character: 8 }, true, undefined, undefined],
      ["site", { line: 49, character: 14 }, undefined, ["paths", "/pets", "get", "parameters", "0"], 1],
    ])
  })

  it("fills message templates of the run's profile and keeps the rule's options and state", async () => {
    const results = await report(
      defineRule({
        id: "collector",
        severity: "info",
        kinds: ["Operation"],
        options: { defaults: { label: "operations" } },
        create: () => ({ count: 0 }),
        visit: (_node, ctx) => void (ctx.state.count += 1),
        finalize: (ctx) =>
          ctx.report({ message: ctx.message("count", { n: ctx.state.count, label: ctx.options.label }) }),
        messages: { count: { native: "{n} {label}", spectral: "spectral wording" } },
      }),
    )
    expect(results.map((result) => [result.message, result.path, result.severity])).toEqual([["2 operations", [], 2]])
  })
})

describe("the kind-tree provider contract", () => {
  const provider = defineKinds({
    family: "overlay",
    prefix: "ovl",
    detect: (root) => typeof root === "object" && root !== null && "overlay" in root,
    versionOf: () => "overlay1",
    tree: () => undefined,
  })

  it("accepts names only and returns the provider as given", () => {
    expect(defineKinds(provider)).toBe(provider)
    expect(() => defineKinds({ ...provider, prefix: "o:l" })).toThrow(TypeError)
  })

  it("rejects a built-in or taken family or prefix", () => {
    try {
      registerKinds(provider)
      expect(() => registerKinds(provider)).toThrow(/is taken/)
      expect(() => registerKinds({ ...provider, family: "other", prefix: "oas" })).toThrow(/is taken/)
      expect(() => registerKinds({ ...provider, family: "openapi", prefix: "other" })).toThrow(/is taken/)
    } finally {
      clearKinds()
    }
  })
})
