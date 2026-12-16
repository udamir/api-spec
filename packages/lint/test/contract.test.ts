// Contract tests of the frozen rule API (design chapter 16 §16.4.8, stage TF): the semantics `@api-spec/lint/rule` and
// `@api-spec/lint/kinds` promise, pinned through the library's `lint` (the result pipeline included). A failing test here
// is a breaking change: it needs a major version, or the change is wrong. Rules are written with `defineRule` only.

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { defineRule, type NativeRule, type NodeView, type RuleDefinition, type Ruleset } from "../src/core/index.ts"
import { asLoaded, lint, type Result } from "../src/linter/index.ts"
import { clearKinds, defineKinds, registerKinds, type KindTree } from "../src/kinds/index.ts"
import { oas3 } from "../src/model/index.ts"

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

// The ruleset declares only the major format `oas3`: the kind tree and `node.version` come from the document.
const run = async (...definitions: (RuleDefinition | { readonly document: object })[]): Promise<Result[]> => {
  const rules = definitions.filter((definition): definition is RuleDefinition => "id" in definition)
  const document = definitions.find((definition) => "document" in definition)?.document ?? DOCUMENT
  const ruleset: Ruleset = {
    rules: Object.fromEntries(rules.map((definition) => [definition.id, asNative(definition)])),
    formats: [oas3],
    parserOptions: { duplicateKeys: 0 },
    locationOverrides: [],
  }
  return lint(
    { text: JSON.stringify(document, null, 2), source: "/api/pets.json" },
    { ruleset: asLoaded(ruleset), discover: false },
  )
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
      ["site", 1, { line: 49, character: 15 }, undefined, undefined],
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
      ["site", { line: 49, character: 15 }, undefined, ["paths", "/pets", "get", "parameters", "0"], 1],
    ])
  })

  it("fills message templates and keeps the rule's options and state", async () => {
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
        messages: { count: "{n} {label}" },
      }),
    )
    expect(results.map((result) => [result.message, result.path, result.severity])).toEqual([["2 operations", [], 2]])
  })
})

const overlayTree: KindTree = {
  version: "overlay1",
  revision: 1,
  root: {
    kind: "ovl:Document",
    labels: ["Api"],
    props: { name: "infoTitle" },
    "/actions": { kind: "", "/*": { kind: "ovl:Action", labels: ["Operation"], props: { name: "member" } } },
  },
}

const isOverlay = (root: unknown): root is { readonly overlay: string } =>
  typeof root === "object" && root !== null && typeof (root as { overlay?: unknown }).overlay === "string"

const overlay = defineKinds({
  family: "overlay",
  prefix: "ovl",
  detect: isOverlay,
  versionOf: (root) => (isOverlay(root) && root.overlay.startsWith("1.") ? "overlay1" : undefined),
  tree: (version) => (version === "overlay1" ? overlayTree : undefined),
})

// A third party's rule module: a kind rule on the provider's kinds and a path rule for its family, each reporting what
// the node view gives (written without imports: `defineRule` returns the definition as given).
const RULE_MODULE = `export default [
  {
    id: "overlay-actions",
    severity: "warn",
    kinds: ["ovl:Action"],
    visit(node, ctx) {
      ctx.report({ message: [node.family, node.version, node.kind, node.labels.join(","), node.prop("name"), node.parent()?.kind].join(" ") })
    },
  },
  {
    id: "overlay-targets",
    severity: "error",
    families: ["overlay"],
    versions: ["overlay1"],
    paths: { overlay: { "/actions": { "/*": { "/target": { visit: (node, ctx) => ctx.report({ message: "target " + node.value }) } } } } },
  },
  { id: "openapi-only", severity: "warn", families: ["openapi"], kinds: ["Operation"], visit: (node, ctx) => ctx.report({ message: "openapi" }) },
]
`

const OVERLAY = {
  overlay: "1.0.0",
  info: { title: "Pets overlay", version: "1" },
  actions: [
    { target: "$.info", name: "retitle", update: { title: "Pets" } },
    { target: "$.paths", name: "drop", remove: true },
  ],
}

const lintOverlay = async (config: string): Promise<string[]> => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-kinds-")))
  try {
    writeFileSync(join(dir, "rules.mjs"), RULE_MODULE)
    writeFileSync(join(dir, "aspec-lint.yaml"), config)
    const results = await lint(
      { text: JSON.stringify(OVERLAY, null, 2), source: join(dir, "overlay.json") },
      { ruleset: join(dir, "aspec-lint.yaml"), discover: false },
    )
    return results.map((result) => `${result.code} ${result.severity} ${result.pointer} ${result.message}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const MODULE_RULES = `rules:
  overlay-actions: { module: ./rules.mjs }
  overlay-targets: { module: ./rules.mjs }
  openapi-only: { module: ./rules.mjs }
`

describe("the kind-tree provider contract", () => {
  it("accepts names only and returns the provider as given", () => {
    expect(defineKinds(overlay)).toBe(overlay)
    expect(() => defineKinds({ ...overlay, prefix: "o:l" })).toThrow(TypeError)
  })

  it("rejects a built-in or taken family or prefix", () => {
    try {
      registerKinds(overlay)
      expect(() => registerKinds(overlay)).toThrow(/is taken/)
      expect(() => registerKinds({ ...overlay, family: "other", prefix: "oas" })).toThrow(/is taken/)
      expect(() => registerKinds({ ...overlay, family: "openapi", prefix: "other" })).toThrow(/is taken/)
    } finally {
      clearKinds()
    }
  })

  it("walks a document a registered provider detects with its tree: kind, path, family and version rules run", async () => {
    try {
      registerKinds(overlay)
      expect(await lintOverlay(MODULE_RULES)).toEqual([
        "overlay-actions 1 /actions/0 overlay overlay1 ovl:Action Operation retitle ovl:Document",
        "overlay-targets 0 /actions/0/target target $.info",
        "overlay-actions 1 /actions/1 overlay overlay1 ovl:Action Operation drop ovl:Document",
        "overlay-targets 0 /actions/1/target target $.paths",
      ])
    } finally {
      clearKinds()
    }
  })

  it("keeps `unrecognized-format` for a ruleset with no rule for the family, and without the provider", async () => {
    const declarative = "rules:\n  ids: { on: Operation, formats: [openapi], then: { property: name, truthy: true } }\n"
    try {
      registerKinds(overlay)
      expect(await lintOverlay(declarative)).toEqual([
        expect.stringMatching(/^unrecognized-format 1 {2}The document's format is none the rules apply to/),
      ])
    } finally {
      clearKinds()
    }
    expect(await lintOverlay(MODULE_RULES)).toEqual([
      expect.stringMatching(/^unrecognized-format 1 {2}The document's format is none the rules apply to/),
    ])
  })
})

const versionsOf = async (openapi: string): Promise<unknown[]> => {
  const versions: unknown[] = []
  await run(
    defineRule({
      id: "version",
      severity: "warn",
      kinds: ["oas:Document"],
      visit: (node) => void versions.push(node.version),
    }),
    { document: { ...DOCUMENT, openapi } },
  )
  return versions
}

describe("node.version", () => {
  it("is the document's version for a ruleset that declares only the major format (`oas3`)", async () => {
    expect(await versionsOf("3.0.3")).toEqual(["oas3_0"])
    expect(await versionsOf("3.1.0")).toEqual(["oas3_1"])
    expect(await versionsOf("3.2.0")).toEqual(["oas3_2"])
  })
})
