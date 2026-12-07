// The built-in kind trees by tree key (family and version, as `@api-spec/lint-model`'s `treeKey` names them): which
// builder makes each, its id and its catalog version. Trees are built once per process, on first use; a key that names
// a later minor (`openapi 3`, `asyncapi 2`, `arazzo 1`) shares the tree of the newest known one.

import type { KindRule } from "./rules.ts"
import { arazzoTree } from "./tree-arazzo.ts"
import { asyncapi2Tree, asyncapi3Tree } from "./tree-asyncapi.ts"
import { openapi2Tree, openapi3Tree } from "./tree-openapi.ts"
import { protoapiTree } from "./tree-protoapi.ts"

/** One built-in tree: its id, catalog version and builder. */
export interface BuiltinTree {
  readonly id: string
  readonly family: string
  readonly version: string
  readonly prefix: string
  readonly build: () => KindRule
}

const tree = (id: string, version: string, prefix: string, build: () => KindRule): BuiltinTree => ({
  id,
  family: id.slice(0, id.indexOf("@")),
  version,
  prefix,
  build,
})

const OAS2 = tree("openapi@2.0", "oas2", "oas", openapi2Tree)
const OAS3_0 = tree("openapi@3.0", "oas3_0", "oas", () => openapi3Tree("3.0"))
const OAS3_1 = tree("openapi@3.1", "oas3_1", "oas", () => openapi3Tree("3.1"))
const OAS3_2 = tree("openapi@3.2", "oas3_2", "oas", () => openapi3Tree("3.2"))
const async2 = (minor: number): BuiltinTree =>
  tree(`asyncapi@2.${minor}`, "async2", "asyncapi", () => asyncapi2Tree(minor))
const ASYNC2_6 = async2(6)
const ASYNC3 = tree("asyncapi@3.0", "async3", "asyncapi", asyncapi3Tree)
const ARAZZO1_0 = tree("arazzo@1.0", "arazzo1", "arazzo", () => arazzoTree(0))
const ARAZZO1_1 = tree("arazzo@1.1", "arazzo1", "arazzo", () => arazzoTree(1))
const PROTOAPI = tree("protoapi@0", "protoapi", "proto", protoapiTree)

/** The built-in trees by tree key. */
export const BUILTIN_TREES: ReadonlyMap<string, BuiltinTree> = new Map<string, BuiltinTree>([
  ["openapi 2.0", OAS2],
  ["openapi 3.0", OAS3_0],
  ["openapi 3.1", OAS3_1],
  ["openapi 3.2", OAS3_2],
  ["openapi 3", OAS3_2],
  ...[0, 1, 2, 3, 4, 5].map((minor): [string, BuiltinTree] => [`asyncapi 2.${minor}`, async2(minor)]),
  ["asyncapi 2.6", ASYNC2_6],
  ["asyncapi 2", ASYNC2_6],
  ["asyncapi 3.0", ASYNC3],
  ["asyncapi 3.1", ASYNC3],
  ["asyncapi 3", ASYNC3],
  ["arazzo 1.0", ARAZZO1_0],
  ["arazzo 1.1", ARAZZO1_1],
  ["arazzo 1", ARAZZO1_1],
  ["protoapi 0", PROTOAPI],
])

const built = new Map<BuiltinTree, KindRule>()

/** The kind-tree builder output of a built-in tree (built once per process). */
export const builtRule = (entry: BuiltinTree): KindRule => {
  let rule = built.get(entry)
  if (rule === undefined) built.set(entry, (rule = entry.build()))
  return rule
}

/** The builder output of a tree key, or undefined when the family has none (JSON Schema, unknown). */
export const kindRuleFor = (key: string): KindRule | undefined => {
  const entry = BUILTIN_TREES.get(key)
  return entry === undefined ? undefined : builtRule(entry)
}
