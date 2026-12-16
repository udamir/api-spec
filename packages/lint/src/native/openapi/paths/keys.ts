// The path templates of a document: the keys of `paths` (extension members left out), with the path each is written
// at, for the rules that compare or inspect them.

import { isPlainObject, type JsonPath, type NodeView, type RuleContext, type PathTree } from "../../../core/index.ts"

/** One path template and where it is written. */
export interface PathKey {
  readonly key: string
  readonly at: JsonPath
}

/** The templates of a `paths` object, in document order. */
export const pathKeys = (paths: unknown): PathKey[] =>
  isPlainObject(paths)
    ? Object.keys(paths)
        .filter((key) => !key.startsWith("x-"))
        .map((key) => ({ key, at: ["paths", key] }))
    : []

/** The path tree of a rule that checks every template of `paths` at once. */
export const pathsTree = <S, O extends Readonly<Record<string, unknown>>>(
  check: (keys: readonly PathKey[], ctx: RuleContext<S, O>) => void,
): PathTree<S, O> => ({
  "/paths": {
    visit(node: NodeView, ctx: RuleContext<S, O>) {
      check(pathKeys(node.value), ctx)
    },
  },
})
