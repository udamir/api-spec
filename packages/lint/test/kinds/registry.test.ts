import { afterEach, describe, expect, it } from "vite-plus/test"
import { builtinTree, kindsOf } from "../../src/kinds/catalog.ts"
import { toCrawlRules, type CrawlChild, type CrawlRules } from "../../src/kinds/crawl-rules.ts"
import type { EngineTree, TreeNode } from "../../src/kinds/internal-types.ts"
import { asciiLower, getString, isPlainObject } from "../../src/kinds/json.ts"
import { childPosition, positionAt, settlePosition } from "../../src/kinds/position.ts"
import { clearKinds, defineKinds, registeredTree, registerKinds } from "../../src/kinds/registry.ts"
import type { KindNode, KindsProvider, KindTree } from "../../src/kinds/types.ts"

const overlayRoot: KindNode = {
  kind: "ovl:Document",
  labels: ["Api"],
  props: { name: "infoTitle" },
  "/actions": { kind: "", "/*": { kind: "ovl:Action", labels: ["Operation"], props: { name: "member" } } },
}
const overlayTree: KindTree = { version: "overlay1", revision: 1, root: overlayRoot }

const trees: string[] = []
const overlay: KindsProvider = {
  family: "overlay",
  prefix: "ovl",
  detect: (root) => getString(root, "overlay") !== undefined,
  versionOf: (root) => (getString(root, "overlay")?.startsWith("1.") === true ? "overlay1" : undefined),
  tree: (version) => {
    trees.push(version)
    return version === "overlay1" ? overlayTree : undefined
  },
}

/** The overlay tree as the engine walks it (for the position and crawl-rule tests). */
const overlayEngineTree: EngineTree = {
  id: "overlay@overlay1",
  family: "overlay",
  version: "overlay1",
  prefix: "ovl",
  root: overlayRoot,
  kinds: kindsOf(overlayRoot, "ovl"),
  revision: 1,
}

const known = (key: string): EngineTree => {
  const tree = builtinTree(key)
  if (tree === undefined) throw new Error(key)
  return tree
}

afterEach(() => {
  clearKinds()
  trees.length = 0
})

describe("kind-tree providers", () => {
  it("defineKinds checks the names and the methods and returns the provider", () => {
    expect(defineKinds(overlay)).toBe(overlay)
    expect(() => defineKinds({ ...overlay, prefix: "" })).toThrow(TypeError)
    expect(() => defineKinds({ ...overlay, family: "a b" })).toThrow(/family and prefix/)
    const missing = { family: "x", prefix: "x", detect: () => true, versionOf: () => "1" }
    expect(() => defineKinds(missing as unknown as KindsProvider)).toThrow(/tree must be a function/)
  })

  it("registerKinds rejects built-in and taken families and prefixes", () => {
    expect(() => registerKinds({ ...overlay, prefix: "oas" })).toThrow(/is taken/)
    expect(() => registerKinds({ ...overlay, family: "graphapi" })).toThrow(/is taken/)
    expect(() => registerKinds({ ...overlay, family: "json-schema" })).toThrow(/is taken/)
    registerKinds(overlay)
    expect(() => registerKinds({ ...overlay, family: "other" })).toThrow(/is taken/)
    expect(() => registerKinds({ ...overlay, prefix: "other" })).toThrow(/is taken/)
  })

  it("registeredTree derives the id, family, prefix and kind index, once per provider and version", () => {
    expect(registeredTree({ overlay: "1.0.0" })).toBeUndefined()
    registerKinds(overlay)
    const tree = registeredTree({ overlay: "1.0.0" })
    expect(tree).toEqual(overlayEngineTree)
    expect(tree?.kinds).toEqual(
      new Map([
        ["ovl:Document", ["Api"]],
        ["ovl:Reference", []],
        ["ovl:Action", ["Operation"]],
      ]),
    )
    expect(registeredTree({ overlay: "1.1.0" })).toBe(tree)
    expect(registeredTree({ overlay: "2.0.0" })).toBeUndefined()
    expect(registeredTree({ openapi: "3.1.0" })).toBeUndefined()
    expect(trees).toEqual(["overlay1"])
  })

  it("asks the first provider that detects a document, in registration order", () => {
    const other: KindsProvider = {
      ...overlay,
      family: "other",
      prefix: "oth",
      versionOf: () => "x",
      tree: () => undefined,
    }
    registerKinds(other)
    registerKinds(overlay)
    expect(registeredTree({ overlay: "1.0.0" })).toBeUndefined()
    clearKinds()
    registerKinds(overlay)
    registerKinds(other)
    expect(registeredTree({ overlay: "1.0.0" })?.family).toBe("overlay")
  })

  it("rejects a tree with a kind outside the provider's prefix when the engine first asks for it", () => {
    const root: KindNode = { kind: "ovl:Document", "/a": { kind: "Action" } }
    registerKinds({ ...overlay, tree: () => ({ ...overlayTree, root }) })
    expect(() => registeredTree({ overlay: "1.0.0" })).toThrow(/the kind "Action" of the "overlay" tree "overlay1"/)
  })
})

describe("positions", () => {
  const oas = known("openapi 3.1")

  it("resolve a child exact-wins: the exact key, the longest prefix, else `/*`; items are `/*`", () => {
    const paths = oas.root["/paths"] ?? {}
    expect(childPosition(paths, "/pets")?.kind).toBe("oas:PathItem")
    expect(childPosition(paths, "x-internal")).toBeUndefined()
    expect(childPosition(oas.root, "paths")?.kind).toBe("oas:Paths")
    expect(childPosition(oas.root, "nothing")).toBeUndefined()
    const node: TreeNode = { "/a*": { kind: "short" }, "/ab*": { kind: "long" }, "/*": { kind: "any" } }
    expect(childPosition(node, "abc")?.kind).toBe("long")
    expect(childPosition(node, "acd")?.kind).toBe("short")
    expect(childPosition(node, 0)?.kind).toBe("any")
  })

  it("settle on `select` and `onArray`", () => {
    const items: TreeNode = { kind: "s", onArray: { kind: "" } }
    expect(settlePosition(items, [], undefined)?.kind).toBe("")
    expect(settlePosition(items, {}, undefined)).toBe(items)
    const picking: TreeNode = { select: (value) => (isPlainObject(value) ? items : undefined) }
    expect(settlePosition(picking, [], undefined)).toBeUndefined()
    expect(settlePosition(picking, {}, undefined)).toBe(items)
  })

  it("positionAt follows a written path through the tree", () => {
    const doc = { paths: { "/pets": { get: { responses: { 200: {} } } } }, components: { schemas: { Pet: {} } } }
    expect(positionAt(oas, doc, ["paths", "/pets", "get"])?.kind).toBe("oas:Operation")
    expect(positionAt(oas, doc, ["paths", "/pets", "get", "responses", "200"])?.kind).toBe("oas:Response")
    expect(positionAt(oas, doc, ["components", "schemas", "Pet"])?.labels).toEqual(["Type"])
    expect(positionAt(oas, doc, ["nothing", "below"])).toBeUndefined()
    expect(positionAt(oas, doc, [])).toBe(oas.root)
    const asyncapi = known("asyncapi 2.6")
    const message = { channels: { a: { publish: { message: { payload: {} } } } } }
    expect(positionAt(asyncapi, message, ["channels", "a", "publish", "message"])?.kind).toBe("asyncapi:Message")
  })
})

const resolveChild = (child: CrawlChild<{ readonly k: string }> | undefined, key: string, value: unknown) =>
  typeof child === "function" ? child({ key, path: [key], value }) : child

describe("toCrawlRules", () => {
  it("attaches tool fields per position and keeps exact-wins through `/*`", () => {
    const rules: CrawlRules<{ readonly k: string }> = toCrawlRules(known("openapi 3.1"), (position) => ({
      k: position.kind ?? "",
    }))
    expect(rules.k).toBe("oas:Document")
    const paths = resolveChild(rules["/paths"], "paths", {})
    expect(paths?.k).toBe("oas:Paths")
    const any = paths?.["/*"]
    expect(resolveChild(any, "/pets", {})?.k).toBe("oas:PathItem")
    expect(resolveChild(any, "x-ext", {})).toBeUndefined()
    const schemas = resolveChild(resolveChild(rules["/components"], "components", {})?.["/schemas"], "schemas", {})
    expect(resolveChild(schemas?.["/*"], "Pet", {})?.position.labels).toEqual(["Type"])
  })

  it("makes value-dependent positions function rules and skips keys with an exact position", () => {
    const leaf: TreeNode = { kind: "leaf" }
    const root: TreeNode = {
      kind: "root",
      "/fixed": leaf,
      "/*": { kind: "pick", select: (value) => (isPlainObject(value) ? leaf : undefined) },
      "/**": leaf,
      "/p*": leaf,
    }
    const tree: EngineTree = { ...overlayEngineTree, root }
    const rules = toCrawlRules(tree, (position) => ({ k: position.kind ?? "" }))
    expect(resolveChild(rules["/*"], "fixed", {})).toBeUndefined()
    expect(resolveChild(rules["/*"], "pre", {})).toBeUndefined()
    expect(resolveChild(rules["/*"], "other", {})?.k).toBe("leaf")
    expect(resolveChild(rules["/*"], "other", 1)).toBeUndefined()
    expect(resolveChild(rules["/fixed"], "fixed", {})?.k).toBe("leaf")
    expect(rules["/**"]).toBeUndefined()
    const none = toCrawlRules({ ...overlayEngineTree, root: { kind: "r", "/*": undefined } }, () => ({}))
    expect(none["/*"]).toBeUndefined()
  })
})

describe("json helpers", () => {
  it("lower-case ASCII only", () => {
    expect(asciiLower("GET Été")).toBe("get Été")
  })
})
