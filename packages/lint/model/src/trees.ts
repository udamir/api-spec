// Picks the kind tree of a document from its detected formats. Trees are built once per process and version.

import type { Format, FormatFamily } from "@aspec/lint-core"
import { familyOf, versionOf } from "./formats.ts"
import type { KindRule } from "./rules.ts"
import { arazzoTree } from "./tree-arazzo.ts"
import { asyncapi2Tree, asyncapi3Tree } from "./tree-asyncapi.ts"
import { openapi2Tree, openapi3Tree } from "./tree-openapi.ts"
import { protoapiTree } from "./tree-protoapi.ts"

const BUILDERS: Readonly<Record<string, () => KindRule>> = {
  "openapi 2.0": openapi2Tree,
  "openapi 3.0": () => openapi3Tree("3.0"),
  "openapi 3.1": () => openapi3Tree("3.1"),
  "openapi 3.2": () => openapi3Tree("3.2"),
  // a later 3.x minor uses the newest known tree
  "openapi 3": () => openapi3Tree("3.2"),
  "asyncapi 2.0": () => asyncapi2Tree(0),
  "asyncapi 2.1": () => asyncapi2Tree(1),
  "asyncapi 2.2": () => asyncapi2Tree(2),
  "asyncapi 2.3": () => asyncapi2Tree(3),
  "asyncapi 2.4": () => asyncapi2Tree(4),
  "asyncapi 2.5": () => asyncapi2Tree(5),
  "asyncapi 2.6": () => asyncapi2Tree(6),
  "asyncapi 2": () => asyncapi2Tree(6),
  "asyncapi 3.0": asyncapi3Tree,
  "asyncapi 3.1": asyncapi3Tree,
  "asyncapi 3": asyncapi3Tree,
  "arazzo 1.0": () => arazzoTree(0),
  "arazzo 1.1": () => arazzoTree(1),
  // a later 1.x minor uses the newest known tree
  "arazzo 1": () => arazzoTree(1),
  "protoapi 0": protoapiTree,
}

const cache = new Map<string, KindRule>()

/** The tree key of formats: family and version, e.g. `openapi 3.1`. */
export const treeKey = (formats: Iterable<Format>): string => {
  const list = [...formats]
  const family: FormatFamily = familyOf(list)
  return `${family} ${versionOf(list) ?? ""}`
}

/** The kind tree for a tree key, or undefined when the family has none (JSON Schema, unknown). */
export const treeFor = (key: string): KindRule | undefined => {
  const cached = cache.get(key)
  if (cached !== undefined) return cached
  const build = BUILDERS[key]
  if (build === undefined) return undefined
  const tree = build()
  cache.set(key, tree)
  return tree
}
