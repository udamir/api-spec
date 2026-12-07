// Kind-tree providers (design chapter 16 §16.3.6): third-party formats register a provider (detection, version, the
// tree per version). The engine walks a document with a built-in tree when format detection gives one (built-in
// families always win, GraphAPI included); a document of no built-in tree (no known family, or JSON Schema) gets the
// tree of the first registered provider, in registration order, that detects it. The engine derives the rest of the
// tree (its id, family, prefix and the kind index) once per provider and version.

import { kindsOf } from "./catalog.ts"
import type { EngineTree } from "./internal-types.ts"
import type { KindsProvider, KindTree } from "./types.ts"

/** Kind prefixes of the built-in trees: a provider may not take one. */
const BUILTIN_PREFIXES: ReadonlySet<string> = new Set([
  "oas",
  "asyncapi",
  "arazzo",
  "proto",
  "gql",
  "schema",
  "unknown",
])
/** Families of the built-in trees and of format detection: a provider may not take one. */
const BUILTIN_FAMILIES: ReadonlySet<string> = new Set([
  "openapi",
  "asyncapi",
  "arazzo",
  "protoapi",
  "graphapi",
  "json-schema",
  "unknown",
])

const providers: KindsProvider[] = []
/** The derived trees of each provider by version (undefined: the provider has no tree of that version). */
let derived = new WeakMap<KindsProvider, Map<string, EngineTree | undefined>>()

const isName = (value: unknown): value is string => typeof value === "string" && /^[a-z][a-z0-9-]*$/i.test(value)

const METHODS = ["detect", "versionOf", "tree"] as const

/** Checks a provider's shape and returns it (a typed identity for provider modules). */
export const defineKinds = (provider: KindsProvider): KindsProvider => {
  if (!isName(provider.family) || !isName(provider.prefix))
    throw new TypeError("defineKinds: family and prefix must be names (letters, digits, '-')")
  for (const method of METHODS)
    if (typeof provider[method] !== "function") throw new TypeError(`defineKinds: ${method} must be a function`)
  return provider
}

/** Registers a provider; its prefix and family must not be a built-in one or another provider's. */
export const registerKinds = (provider: KindsProvider): void => {
  const taken = (p: KindsProvider): boolean => p.prefix === provider.prefix || p.family === provider.family
  if (BUILTIN_PREFIXES.has(provider.prefix) || BUILTIN_FAMILIES.has(provider.family) || providers.some(taken))
    throw new Error(`registerKinds: the family "${provider.family}" or prefix "${provider.prefix}" is taken`)
  providers.push(defineKinds(provider))
}

/** Removes every registered provider and the trees derived from them (tests, hosts that reload plugins). */
export const clearKinds = (): void => {
  providers.length = 0
  derived = new WeakMap()
}

/** A provider's tree with the members the engine derives; every kind must carry the provider's prefix. */
const derive = (provider: KindsProvider, tree: KindTree): EngineTree => {
  const { family, prefix } = provider
  const kinds = kindsOf(tree.root, prefix)
  for (const kind of kinds.keys())
    if (!kind.startsWith(`${prefix}:`))
      throw new Error(
        `registerKinds: the kind "${kind}" of the "${family}" tree "${tree.version}" is not "${prefix}:…"`,
      )
  const { version, revision, root } = tree
  return { id: `${family}@${version}`, family, version, prefix, root, kinds, revision }
}

/** The derived tree of a provider's version (the provider's `tree` called once per version). */
const treeOf = (provider: KindsProvider, version: string): EngineTree | undefined => {
  let trees = derived.get(provider)
  if (trees === undefined) derived.set(provider, (trees = new Map<string, EngineTree | undefined>()))
  if (trees.has(version)) return trees.get(version)
  const tree = provider.tree(version)
  const engineTree = tree === undefined ? undefined : derive(provider, tree)
  trees.set(version, engineTree)
  return engineTree
}

/**
 * The kind tree of a document of no built-in tree: the first registered provider that detects it decides (its tree of
 * the document's version, undefined for a version it does not know); undefined when none detects it.
 */
export const registeredTree = (root: unknown): EngineTree | undefined => {
  for (const provider of providers) {
    if (!provider.detect(root)) continue
    const version = provider.versionOf(root)
    return version === undefined ? undefined : treeOf(provider, version)
  }
  return undefined
}
