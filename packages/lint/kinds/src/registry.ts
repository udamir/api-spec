// Kind-tree providers (design chapter 16 §16.3.6): third-party formats register a provider (detection, version, the
// tree per version); a document of no built-in family gets the tree of the first registered provider that detects it,
// else GraphAPI's. OpenAPI, AsyncAPI, Arazzo and ProtoAPI documents are given their trees by the engine from
// Spectral-identical format detection (`builtinTree(key)`).

import { graphapiKinds } from "./catalog.ts"
import { isObject } from "./json.ts"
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
const BUILTIN_FAMILIES: ReadonlySet<string> = new Set(["openapi", "asyncapi", "arazzo", "protoapi", "graphapi"])

/** The built-in GraphAPI provider (gqlapi 0.6 documents: a `graphapi` member). */
export const graphapi: KindsProvider = {
  family: "graphapi",
  prefix: "gql",
  detect: (root) => isObject(root) && typeof root["graphapi"] === "string",
  versionOf: (root) => (isObject(root) && typeof root["graphapi"] === "string" ? "graphapi" : undefined),
  tree: (version) => (version === "graphapi" ? graphapiKinds() : undefined),
}

const providers: KindsProvider[] = []

const isName = (value: unknown): value is string => typeof value === "string" && /^[a-z][a-z0-9-]*$/i.test(value)

/** Checks a provider's shape and returns it (a typed identity for provider modules). */
export const defineKinds = (provider: KindsProvider): KindsProvider => {
  if (!isName(provider.family) || !isName(provider.prefix))
    throw new TypeError("defineKinds: family and prefix must be names (letters, digits, '-')")
  return provider
}

/** Registers a provider; its prefix and family must not be a built-in one or another provider's. */
export const registerKinds = (provider: KindsProvider): void => {
  const taken = (p: KindsProvider): boolean => p.prefix === provider.prefix || p.family === provider.family
  if (BUILTIN_PREFIXES.has(provider.prefix) || BUILTIN_FAMILIES.has(provider.family) || providers.some(taken))
    throw new Error(`registerKinds: the family "${provider.family}" or prefix "${provider.prefix}" is taken`)
  providers.push(defineKinds(provider))
}

/** Removes every registered provider (tests, hosts that reload plugins). */
export const clearKinds = (): void => {
  providers.length = 0
}

/** The kind tree of a document of no built-in family: a registered provider's, else GraphAPI's; undefined for none. */
export const kindsFor = (root: unknown): KindTree | undefined => {
  for (const provider of [...providers, graphapi]) {
    if (!provider.detect(root)) continue
    const version = provider.versionOf(root)
    return version === undefined ? undefined : provider.tree(version)
  }
  return undefined
}
