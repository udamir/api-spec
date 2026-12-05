import { afterEach, describe, expect, it } from "vite-plus/test"
import { builtinTree, graphapiKinds, kindsOf } from "./catalog.ts"
import { toCrawlRules, type CrawlChild, type CrawlRules } from "./crawl-rules.ts"
import { asciiLower, getString, isPlainObject } from "./json.ts"
import { childPosition, positionAt, settlePosition } from "./position.ts"
import { clearKinds, defineKinds, graphapi, kindsFor, registerKinds } from "./registry.ts"
import type { KindNode, KindsProvider, KindTree } from "./types.ts"

const overlayRoot: KindNode = {
  kind: "ovl:Document",
  labels: ["Api"],
  "/actions": { kind: "", "/*": { kind: "ovl:Action" } },
}
const overlayTree: KindTree = {
  id: "overlay@1.0",
  family: "overlay",
  version: "overlay1",
  prefix: "ovl",
  root: overlayRoot,
  kinds: kindsOf(overlayRoot, "ovl"),
  revision: 1,
}
const overlay: KindsProvider = {
  family: "overlay",
  prefix: "ovl",
  detect: (root) => getString(root, "overlay") !== undefined,
  versionOf: (root) => (getString(root, "overlay")?.startsWith("1.") === true ? "overlay1" : undefined),
  tree: (version) => (version === "overlay1" ? overlayTree : undefined),
}

const known = (key: string): KindTree => {
  const tree = builtinTree(key)
  if (tree === undefined) throw new Error(key)
  return tree
}

afterEach(() => clearKinds())

describe("kind-tree providers", () => {
  it("defineKinds checks the names and returns the provider", () => {
    expect(defineKinds(overlay)).toBe(overlay)
    expect(() => defineKinds({ ...overlay, prefix: "" })).toThrow(TypeError)
    expect(() => defineKinds({ ...overlay, family: "a b" })).toThrow(/family and prefix/)
  })

  it("registerKinds rejects built-in and taken families and prefixes", () => {
    expect(() => registerKinds({ ...overlay, prefix: "oas" })).toThrow(/is taken/)
    expect(() => registerKinds({ ...overlay, family: "graphapi" })).toThrow(/is taken/)
    registerKinds(overlay)
    expect(() => registerKinds({ ...overlay, family: "other" })).toThrow(/is taken/)
    expect(() => registerKinds({ ...overlay, prefix: "other" })).toThrow(/is taken/)
  })

  it("kindsFor picks a registered provider, then GraphAPI", () => {
    expect(kindsFor({ overlay: "1.0.0" })).toBeUndefined()
    registerKinds(overlay)
    expect(kindsFor({ overlay: "1.0.0" })).toBe(overlayTree)
    expect(kindsFor({ overlay: "2.0.0" })).toBeUndefined()
    expect(kindsFor({ graphapi: "1.0" })).toBe(graphapiKinds())
    expect(kindsFor({ openapi: "3.1.0" })).toBeUndefined()
    expect(graphapi.versionOf({})).toBeUndefined()
    expect(graphapi.tree("other")).toBeUndefined()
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
    const node: KindNode = { "/a*": { kind: "short" }, "/ab*": { kind: "long" }, "/*": { kind: "any" } }
    expect(childPosition(node, "abc")?.kind).toBe("long")
    expect(childPosition(node, "acd")?.kind).toBe("short")
    expect(childPosition(node, 0)?.kind).toBe("any")
  })

  it("settle on `select` and `onArray`", () => {
    const items: KindNode = { kind: "s", onArray: { kind: "" } }
    expect(settlePosition(items, [], undefined)?.kind).toBe("")
    expect(settlePosition(items, {}, undefined)).toBe(items)
    const picking: KindNode = { select: (value) => (isPlainObject(value) ? items : undefined) }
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
    const leaf: KindNode = { kind: "leaf" }
    const root: KindNode = {
      kind: "root",
      "/fixed": leaf,
      "/*": { kind: "pick", select: (value) => (isPlainObject(value) ? leaf : undefined) },
      "/**": leaf,
      "/p*": leaf,
    }
    const tree: KindTree = { ...overlayTree, root }
    const rules = toCrawlRules(tree, (position) => ({ k: position.kind ?? "" }))
    expect(resolveChild(rules["/*"], "fixed", {})).toBeUndefined()
    expect(resolveChild(rules["/*"], "pre", {})).toBeUndefined()
    expect(resolveChild(rules["/*"], "other", {})?.k).toBe("leaf")
    expect(resolveChild(rules["/*"], "other", 1)).toBeUndefined()
    expect(resolveChild(rules["/fixed"], "fixed", {})?.k).toBe("leaf")
    expect(rules["/**"]).toBeUndefined()
    const none = toCrawlRules({ ...overlayTree, root: { kind: "r", "/*": undefined } }, () => ({}))
    expect(none["/*"]).toBeUndefined()
  })
})

describe("json helpers", () => {
  it("lower-case ASCII only", () => {
    expect(asciiLower("GET Été")).toBe("get Été")
  })
})
