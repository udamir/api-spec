// Tag lists: where a Tag object is written, the document's root tag list and a tag's name.

import { getProp, getString, type ModelNode, type NativeRuleContext } from "@aspec/lint-core"
import { followLocal, versionOf, type SpecVersion } from "./support.ts"

/** The node holding a node's list (the reference site's holder for a node reached through a `$ref`). */
export const ownerOf = (node: ModelNode): ModelNode | undefined => {
  const parent = node.parent()
  return parent?.kind.endsWith(":Reference") === true ? parent.parent() : parent
}

/** A tag's name for comparison (lower-cased with `ignoreCase`); undefined without a string name. */
export const tagName = (tag: unknown, ignoreCase: boolean): string | undefined => {
  const name = getString(tag, "name")
  return name === undefined || !ignoreCase ? name : name.toLowerCase()
}

/**
 * The root tag list held by an object of `kind` in a document of `version`, with each `$ref` item resolved against
 * `root`: OpenAPI's and AsyncAPI 2's `tags` of the document, AsyncAPI 3's `info.tags`. Undefined for other objects and
 * for a list that is not an array.
 */
export const rootTagsOf = (
  kind: string,
  version: SpecVersion,
  value: unknown,
  root: unknown,
): { tags: unknown[] } | undefined => {
  const async3 = version === "async3"
  const holds = kind === "asyncapi:Info" ? async3 : kind.endsWith(":Document") && !async3
  const tags = holds ? getProp(value, "tags") : undefined
  return Array.isArray(tags) ? { tags: tags.map((tag: unknown) => followLocal(root, tag).value) } : undefined
}

/** The root tag list held by a node (`rootTagsOf` of the node in its document). */
export const rootTags = (node: ModelNode, context: NativeRuleContext): { tags: unknown[] } | undefined =>
  rootTagsOf(node.kind, versionOf(node), node.value, context.root)
