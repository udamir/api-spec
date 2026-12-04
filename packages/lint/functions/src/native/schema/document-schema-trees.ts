// The type tree of each version `document-schema` checks (Redocly CLI 2.87.0 `oas-types.ts`, `detect-spec.ts`, MIT,
// see NOTICE), linked once per version and profile on first use.

import { isPlainObject } from "@fast-lint/core"
import { AsyncApi2Types } from "./document-schema-async2.ts"
import { AsyncApi3Types } from "./document-schema-async3.ts"
import { Oas2Types } from "./document-schema-oas2.ts"
import { Oas3Types } from "./document-schema-oas3.ts"
import { Oas3_1Types } from "./document-schema-oas3-1.ts"
import { Oas3_2Types } from "./document-schema-oas3-2.ts"
import { normalizeTypes, type NodeType, type NormalizedNodeType, type TypeTree } from "./document-schema-types.ts"

export type TreeVersion = "oas2" | "oas3_0" | "oas3_1" | "oas3_2" | "async2" | "async3"

const TREES: Readonly<Record<TreeVersion, TypeTree>> = {
  oas2: Oas2Types,
  oas3_0: Oas3Types,
  oas3_1: Oas3_1Types,
  oas3_2: Oas3_2Types,
  async2: AsyncApi2Types,
  async3: AsyncApi3Types,
}

const startsWith = (value: unknown, prefix: string): boolean => typeof value === "string" && value.startsWith(prefix)

/** Redocly's `detectSpec` for the versions with a tree; undefined for other documents (Redocly lints none of them). */
export const versionOf = (root: unknown): TreeVersion | undefined => {
  if (!isPlainObject(root)) return undefined
  const { openapi, swagger, asyncapi } = root
  if (openapi !== undefined) {
    if (startsWith(openapi, "3.0.")) return "oas3_0"
    if (startsWith(openapi, "3.1.")) return "oas3_1"
    return startsWith(openapi, "3.2.") ? "oas3_2" : undefined
  }
  if (swagger !== undefined) return swagger === "2.0" ? "oas2" : undefined
  if (startsWith(asyncapi, "2.")) return "async2"
  return startsWith(asyncapi, "3.") ? "async3" : undefined
}

/** OpenAPI 3.0's root without Redocly's `x-webhooks` (the native profile does not lint it, D-57). */
const nativeTree = (tree: TypeTree): TypeTree => {
  const root = tree["Root"]
  if (root === undefined || !Object.hasOwn(root.properties, "x-webhooks")) return tree
  const { "x-webhooks": _webhooks, ...properties } = root.properties
  const native: NodeType = { ...root, properties }
  return { ...tree, Root: native }
}

const linked = new Map<string, Readonly<Record<string, NormalizedNodeType>>>()

/** The linked tree of a version: Redocly's, or the native one. */
export const treeOf = (version: TreeVersion, redocly: boolean): { readonly Root: NormalizedNodeType } => {
  const key = `${version}:${String(redocly)}`
  let types = linked.get(key)
  if (types === undefined) {
    types = normalizeTypes(redocly ? TREES[version] : nativeTree(TREES[version]))
    linked.set(key, types)
  }
  const root = types["Root"]
  /* v8 ignore next -- every tree has a root */
  if (root === undefined) throw new Error(`no Root type for ${version}`)
  return { Root: root }
}
