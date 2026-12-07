// The type tree of each version `document-schema` checks (Redocly CLI 2.87.0 `oas-types.ts`, `detect-spec.ts`, MIT,
// see NOTICE), linked once per version and profile on first use.

import { isPlainObject } from "../../../core/index.ts"
import { Arazzo1Types } from "./document-schema-arazzo.ts"
import { Arazzo1_1Types } from "./document-schema-arazzo1-1.ts"
import { AsyncApi2Types } from "./document-schema-async2.ts"
import { AsyncApi3Types } from "./document-schema-async3.ts"
import { Oas2Types } from "./document-schema-oas2.ts"
import { Oas3Types } from "./document-schema-oas3.ts"
import { Oas3_1Types } from "./document-schema-oas3-1.ts"
import { Oas3_2Types } from "./document-schema-oas3-2.ts"
import { normalizeTypes, type NodeType, type NormalizedNodeType, type TypeTree } from "./document-schema-types.ts"

export type TreeVersion = "oas2" | "oas3_0" | "oas3_1" | "oas3_2" | "async2" | "async3" | "arazzo1" | "arazzo1_1"

const TREES: Readonly<Record<TreeVersion, TypeTree>> = {
  oas2: Oas2Types,
  oas3_0: Oas3Types,
  oas3_1: Oas3_1Types,
  oas3_2: Oas3_2Types,
  async2: AsyncApi2Types,
  async3: AsyncApi3Types,
  arazzo1: Arazzo1Types,
  arazzo1_1: Arazzo1_1Types,
}

const startsWith = (value: unknown, prefix: string): boolean => typeof value === "string" && value.startsWith(prefix)

const asyncVersion = (asyncapi: unknown): TreeVersion | undefined => {
  if (startsWith(asyncapi, "2.")) return "async2"
  return startsWith(asyncapi, "3.") ? "async3" : undefined
}

const arazzoVersion = (arazzo: unknown): TreeVersion | undefined => {
  if (startsWith(arazzo, "1.0.")) return "arazzo1"
  return startsWith(arazzo, "1.1.") ? "arazzo1_1" : undefined
}

/** Redocly's `detectSpec` for the versions with a tree; undefined for other documents (Redocly lints none of them). */
export const versionOf = (root: unknown): TreeVersion | undefined => {
  if (!isPlainObject(root)) return undefined
  const { openapi, swagger, asyncapi, arazzo } = root
  if (openapi !== undefined) {
    if (startsWith(openapi, "3.0.")) return "oas3_0"
    if (startsWith(openapi, "3.1.")) return "oas3_1"
    return startsWith(openapi, "3.2.") ? "oas3_2" : undefined
  }
  if (swagger !== undefined) return swagger === "2.0" ? "oas2" : undefined
  if (asyncapi !== undefined) return asyncVersion(asyncapi)
  return arazzoVersion(arazzo)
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
