// Picks the kind tree of a document from its detected formats. The trees are built by `@aspec/lint-kinds` (the one
// source of the kind trees: its builders), once per process and version.

import type { Format, FormatFamily } from "@aspec/lint-core"
import { kindRuleFor, type KindRule } from "@aspec/lint-kinds"
import { familyOf, versionOf } from "./formats.ts"

/** The tree key of formats: family and version, e.g. `openapi 3.1`. */
export const treeKey = (formats: Iterable<Format>): string => {
  const list = [...formats]
  const family: FormatFamily = familyOf(list)
  return `${family} ${versionOf(list) ?? ""}`
}

/** The kind tree for a tree key, or undefined when the family has none (JSON Schema, unknown). */
export const treeFor = (key: string): KindRule | undefined => kindRuleFor(key)
