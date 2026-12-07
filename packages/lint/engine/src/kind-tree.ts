// The kind tree of a document (design chapter 16 §16.3.6): from the document's own format and version, never from the
// formats a ruleset declares (so `node.version` and the walked positions are the document's), a built-in tree first
// (built-in families always win, GraphAPI included), else the tree of the registered provider that detects it.

import type { NativeRule } from "@api-spec/lint-core"
import { builtinTree, registeredTree, type EngineTree } from "@api-spec/lint-kinds"
import { documentTreeKey } from "@api-spec/lint-model"

/** The kind tree of a document: built-in by its own detected format, else a registered provider's; undefined: none. */
export const documentTree = (data: unknown): EngineTree | undefined =>
  builtinTree(documentTreeKey(data)) ?? registeredTree(data)

type Kinds = NonNullable<NonNullable<NativeRule["tree"]>["kinds"]>

const isList = (kinds: Kinds): kinds is readonly string[] => Array.isArray(kinds)

/** The kind names a tree rule targets (a list, or the keys of a visitor map). */
const targetsOf = (kinds: Kinds | undefined): readonly string[] => {
  if (kinds === undefined) return []
  return isList(kinds) ? kinds : Object.keys(kinds)
}

/** True when a native rule is a tree rule written for the tree's family: `families`, `paths` or a prefixed kind. */
const writtenFor = (rule: NativeRule, tree: EngineTree): boolean => {
  const definition = rule.tree
  if (definition === undefined) return false
  if (definition.families?.includes(tree.family) === true || definition.paths?.[tree.family] !== undefined) return true
  return targetsOf(definition.kinds).some((kind) => kind.startsWith(`${tree.prefix}:`))
}

/**
 * True when a registered provider's tree covers a document no format of the ruleset recognizes and some rule of the
 * run is written for the provider's family: the document is then recognized (no `unrecognized-format`). A ruleset with
 * no such rule (built-in presets, Spectral rulesets) keeps the diagnostic, as Spectral reports it.
 */
export const providedFor = (data: unknown, rules: readonly NativeRule[]): boolean => {
  const tree = builtinTree(documentTreeKey(data)) === undefined ? registeredTree(data) : undefined
  return tree !== undefined && rules.some((rule) => writtenFor(rule, tree))
}
