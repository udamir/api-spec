// Where a value at a path of the resolved tree (`resolved-values.ts`) is written in the bundle. The path is followed
// through the bundle; where a member is a `$ref` the tree replaced by its target, the walk goes on at the target (where
// it is written), as the tree builder recorded it. A target given as written (a pointer through the members of a
// `$ref` object) holds its references as written, so the walk follows no reference below it. Where a segment names
// nothing, the rest of the path is kept as a missing tail.

import { isObjectLike, type JsonPath, type Segment } from "../core/index.ts"

/** Where the tree builder took the value of a `$ref` it replaced. */
export interface Target {
  /** The target's path in the bundle. */
  readonly tokens: readonly string[]
  /** The target as written. */
  readonly node: unknown
  /** The target is given as written: its references are not followed. */
  readonly raw: boolean
}

/** What the mapping reads: the bundle and the targets of the `$ref` objects the tree replaced. */
export interface OriginInput {
  readonly root: unknown
  readonly targets: ReadonlyMap<object, Target>
}

/** The bundle path where the value at a path of the resolved tree is written (a missing tail kept). */
export const originPath = (input: OriginInput, path: JsonPath): JsonPath => {
  let node = input.root
  let tokens: Segment[] = []
  let raw = false
  const enter = (): void => {
    const target = raw || !isObjectLike(node) ? undefined : input.targets.get(node)
    if (target === undefined) return
    node = target.node
    tokens = [...target.tokens]
    raw = target.raw
  }
  enter()
  for (const [i, segment] of path.entries()) {
    if (!isObjectLike(node) || !Object.hasOwn(node, segment)) return [...tokens, ...path.slice(i)]
    node = Reflect.get(node, segment)
    tokens.push(segment)
    enter()
  }
  return tokens
}
