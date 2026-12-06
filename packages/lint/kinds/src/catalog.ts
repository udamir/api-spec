// The kind trees as `EngineTree`s: the built-in ones by tree key (emitted from the builders), the GraphAPI one, and the
// kinds map of a tree (every kind and the labels it can carry), built once per tree.

import { BUILTIN_TREES, builtRule, type BuiltinTree } from "./builders.ts"
import { emitKinds, picksOf } from "./emit.ts"
import { graphapiTree } from "./graphapi.ts"
import type { TreeNode, EngineTree } from "./internal-types.ts"

/** Revision of the built-in trees' content (part of program and result cache keys). */
export const BUILTIN_REVISION = 1

const DYNAMIC: readonly (readonly [keyof NonNullable<TreeNode["dynamicLabels"]>, readonly string[]])[] = [
  ["enumLike", ["Enum"]],
  ["ioByScope", ["Input", "Output"]],
  ["tagService", ["Service"]],
]

const addLabels = (kinds: Map<string, string[]>, kind: string, labels: readonly string[]): void => {
  let list = kinds.get(kind)
  if (list === undefined) kinds.set(kind, (list = []))
  for (const label of labels) if (!list.includes(label)) list.push(label)
}

const labelsOf = (node: TreeNode): readonly string[] => {
  const labels = [...(node.labels ?? [])]
  for (const [flag, added] of DYNAMIC) if (node.dynamicLabels?.[flag] === true) labels.push(...added)
  return labels
}

/** The positions below a position: path keys, the array variant, the base and the picks of `select`. */
const nextOf = (node: TreeNode): TreeNode[] => {
  const next: TreeNode[] = []
  for (const key of Object.keys(node)) {
    const child = key.startsWith("/") ? node[`/${key.slice(1)}`] : undefined
    if (child !== undefined) next.push(child)
  }
  if (node.onArray !== undefined) next.push(node.onArray)
  if (node.base !== undefined) next.push(node.base)
  next.push(...picksOf(node))
  return next
}

/** Every kind of a tree with the labels it can carry; a position that follows references adds its reference kind. */
export const kindsOf = (root: TreeNode, prefix: string): ReadonlyMap<string, readonly string[]> => {
  const kinds = new Map<string, string[]>()
  const seen = new Set<TreeNode>([root])
  const stack = [root]
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    const kind = node.kind ?? ""
    if (kind !== "") addLabels(kinds, kind, labelsOf(node))
    if (kind !== "" && node.deref !== false) addLabels(kinds, `${prefix}:Reference`, node.refLabels ?? [])
    for (const next of nextOf(node)) {
      if (seen.has(next)) continue
      seen.add(next)
      stack.push(next)
    }
  }
  return kinds
}

const trees = new Map<BuiltinTree, EngineTree>()

const toTree = (entry: BuiltinTree): EngineTree => {
  const root = emitKinds(builtRule(entry))
  const { id, family, version, prefix } = entry
  return { id, family, version, prefix, root, kinds: kindsOf(root, prefix), revision: BUILTIN_REVISION }
}

/** The built-in kind tree of a tree key (`openapi 3.1`, `asyncapi 2.6`, `protoapi 0`), built once per process. */
export const builtinTree = (key: string): EngineTree | undefined => {
  if (key === GRAPHAPI_KEY) return graphapiKinds()
  const entry = BUILTIN_TREES.get(key)
  if (entry === undefined) return undefined
  let tree = trees.get(entry)
  if (tree === undefined) trees.set(entry, (tree = toTree(entry)))
  return tree
}

/** The tree key of GraphAPI documents (`graphapi 1.0`): the hand-written tree. */
const GRAPHAPI_KEY = "graphapi 1.0"

let graphapi: EngineTree | undefined

/** The GraphAPI kind tree (gqlapi 0.6 documents). */
export const graphapiKinds = (): EngineTree => {
  if (graphapi === undefined) {
    const root = graphapiTree()
    graphapi = {
      id: "graphapi@1.0",
      family: "graphapi",
      version: "graphapi",
      prefix: "gql",
      root,
      kinds: kindsOf(root, "gql"),
      revision: BUILTIN_REVISION,
    }
  }
  return graphapi
}
