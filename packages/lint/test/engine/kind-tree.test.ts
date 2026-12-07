// The kind tree of a document: its own format and version, built-in families first, else a registered provider's;
// when a provider's tree makes a document of no ruleset format recognized.

import { afterEach, describe, expect, it } from "vite-plus/test"
import { defineRule, type RuleDefinition } from "../../src/core/index.ts"
import { builtinTree, clearKinds, registerKinds, type KindsProvider } from "../../src/kinds/index.ts"
import { nativeRule } from "./memory.ts"
import { documentTree, providedFor } from "../../src/engine/kind-tree.ts"

const overlay: KindsProvider = {
  family: "overlay",
  prefix: "ovl",
  detect: (root) => typeof root === "object" && root !== null && ("overlay" in root || "openapi" in root),
  versionOf: () => "overlay1",
  tree: (version) => ({
    version,
    revision: 1,
    root: { kind: "ovl:Document", "/actions": { "/*": { kind: "ovl:Action" } } },
  }),
}

const OVERLAY = { overlay: "1.0.0" }

const visit = (): void => undefined

const tree = (definition: Partial<RuleDefinition>) =>
  nativeRule("r", [], { tree: defineRule({ id: "r", severity: "warn", ...definition }) })

afterEach(() => clearKinds())

describe("documentTree", () => {
  it("is the built-in tree of the document's own format and version", () => {
    expect(documentTree({ openapi: "3.0.3" })).toBe(builtinTree("openapi 3.0"))
    expect(documentTree({ arazzo: "1.1.0" })).toBe(builtinTree("arazzo 1.1"))
    expect(documentTree({ graphapi: "1.0" })).toBe(builtinTree("graphapi 1.0"))
    expect(documentTree(OVERLAY)).toBeUndefined()
  })

  it("asks the registered providers only for a document of no built-in tree", () => {
    registerKinds(overlay)
    expect(documentTree({ openapi: "3.1.0" })).toBe(builtinTree("openapi 3.1"))
    expect(documentTree(OVERLAY)?.id).toBe("overlay@overlay1")
  })
})

describe("providedFor", () => {
  it("needs a provider's tree and a rule written for its family", () => {
    const rules = [tree({ families: ["overlay"] })]
    expect(providedFor(OVERLAY, rules)).toBe(false)
    registerKinds(overlay)
    expect(providedFor(OVERLAY, rules)).toBe(true)
    // a document of a built-in family is never a provider's, whatever it detects
    expect(providedFor({ openapi: "3.1.0" }, rules)).toBe(false)
  })

  it("reads `families`, `paths` and prefixed kind targets (a list or a visitor map)", () => {
    registerKinds(overlay)
    expect(providedFor(OVERLAY, [tree({ paths: { overlay: { "/actions": { visit } } } })])).toBe(true)
    expect(providedFor(OVERLAY, [tree({ kinds: ["Operation", "ovl:Action"], visit })])).toBe(true)
    expect(providedFor(OVERLAY, [tree({ kinds: { "ovl:Action": visit } })])).toBe(true)
    expect(providedFor(OVERLAY, [tree({ kinds: ["Operation"], visit, families: ["openapi"] })])).toBe(false)
    expect(providedFor(OVERLAY, [tree({ paths: { openapi: { "/info": { visit } } } })])).toBe(false)
    expect(providedFor(OVERLAY, [tree({})])).toBe(false)
    expect(providedFor(OVERLAY, [nativeRule("v1", ["Operation"])])).toBe(false)
  })
})
