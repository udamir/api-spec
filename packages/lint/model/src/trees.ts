// Picks the kind tree of a document from its detected formats. The trees are built by `@api-spec/lint-kinds` (the one
// source of the kind trees: its builders), once per process and version.

import type { Format, FormatFamily } from "@api-spec/lint-core"
import { kindRuleFor, type KindRule } from "@api-spec/lint-kinds"
import { ALL_FORMATS, arazzo1, arazzo1_1, detectFormats, familyOf, versionOf } from "./formats.ts"

/** The tree key of formats: family and version, e.g. `openapi 3.1`. */
export const treeKey = (formats: Iterable<Format>): string => {
  const list = [...formats]
  const family: FormatFamily = familyOf(list)
  return `${family} ${versionOf(list) ?? ""}`
}

/** Every format with a family and version: Spectral's, ProtoAPI, GraphAPI and the Arazzo formats beyond Spectral's. */
const TREE_FORMATS: readonly Format[] = [...ALL_FORMATS, arazzo1_1, arazzo1]

/**
 * The tree key of a document from its own detected format and version, whatever formats a ruleset declares: an
 * OpenAPI 3.1 document is `openapi 3.1` for a ruleset that declares only `oas3`.
 */
export const documentTreeKey = (data: unknown): string => treeKey(detectFormats(data, TREE_FORMATS))

/** The kind tree for a tree key, or undefined when the family has none (JSON Schema, unknown). */
export const treeFor = (key: string): KindRule | undefined => kindRuleFor(key)
