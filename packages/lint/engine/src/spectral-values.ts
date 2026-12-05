// What the converted Spectral rules of the tree route read (design chapter 16 §16.5.4 point 7, §16.6.2): a rule of
// the resolved tree on a dereferenced document gets the value Spectral's resolved tree has at the resolved path (the
// resolver's materialized dereference, read on first need; values by need are stage T3's `resolved-values`), so a
// function receives the identical object Spectral's runner gives it. A filter of such a rule runs on the bundle's
// object while no member it reads is a `$ref` (the followed walk's values are the bundle's), else on that value.

import { getProp, type JsonPath, type NodeView, type Segment } from "@aspec/lint-core"
import { filterMember, NeedsValue, type FilterProgram, type FilterScope } from "@aspec/lint-query"
import { isRefNode } from "./tree/followed.ts"

/** The run's resolved tree, and whether resolved rules follow references (a dereferenced document). */
export interface ValuesInput {
  readonly resolvedTree: () => unknown
  /** The document is dereferenced: resolved rules see Spectral's resolved tree. */
  readonly dereferenced: boolean
  /** The walked data is a bundle with content of other files: filters always read the resolved tree. */
  readonly bundled: boolean
}

const NEEDS_VALUE = new NeedsValue("a $ref")

const refItems = new WeakMap<readonly unknown[], boolean>()

/** True when an array holds a `$ref` object (once per array: filters read the same arrays at every place). */
const hasRefItems = (array: readonly unknown[]): boolean => {
  let found = refItems.get(array)
  if (found === undefined) refItems.set(array, (found = array.some((item: unknown) => isRefNode(item))))
  return found
}

/** A member that is a `$ref`, or an array holding one, reads differently on the resolved tree. */
const unresolved = (value: unknown): boolean => isRefNode(value) || (Array.isArray(value) && hasRefItems(value))

/** The scope of one filter evaluation (reused): certified filters read `@` and `@property` only. */
/* v8 ignore start -- certified filters never read their position (`@parent`, `@path`) or the root */
class Scope implements FilterScope {
  value: unknown = undefined
  key: Segment | null = null
  root: unknown = undefined

  ancestor(): unknown {
    return undefined
  }

  ancestorKey(): undefined {
    return undefined
  }

  path(): JsonPath {
    return []
  }
}
/* v8 ignore stop */

/** A scope whose member reads stop at a `$ref`: the filter then runs on the resolved tree's value. */
class ResolvingScope extends Scope {
  read(object: unknown, key: unknown): unknown {
    const value = filterMember(object, key)
    if (unresolved(value)) throw NEEDS_VALUE
    return value
  }
}

/** The values of one run's converted rules. */
export class SpectralValues {
  readonly #input: ValuesInput
  readonly #plain = new Scope()
  readonly #resolving = new ResolvingScope()

  constructor(input: ValuesInput) {
    this.#input = input
  }

  /** The value a function receives at a match: the resolved tree's at the path for a resolved rule. */
  valueAt(node: NodeView, path: JsonPath, tree: "resolved" | "unresolved"): unknown {
    return tree === "resolved" && this.#input.dereferenced ? this.#resolvedAt(path) : node.value
  }

  #resolvedAt(path: JsonPath): unknown {
    let value = this.#input.resolvedTree()
    // the followed walk meets the resolved tree's nodes: every segment is a member there
    for (const segment of path) value = getProp(value, segment)
    return value
  }

  /** A filter at the matched node (the last step of a `given`). */
  filter(program: FilterProgram, node: NodeView, tree: "resolved" | "unresolved"): boolean {
    // a filter is the last step of a `given`: it never runs at the root
    /* v8 ignore next */
    const key = node.key ?? null
    if (tree === "unresolved" || !this.#input.dereferenced) return this.#run(program.run, this.#plain, node.value, key)
    if (!this.#input.bundled && !unresolved(node.value))
      try {
        return this.#run(program.resolving(), this.#resolving, node.value, key)
      } catch (error) {
        /* v8 ignore next -- the resolving variant lets only NeedsValue through */
        if (!(error instanceof NeedsValue)) throw error
      }
    return this.#run(program.run, this.#plain, this.#resolvedAt(node.path), key)
  }

  #run(run: (scope: FilterScope) => boolean, scope: Scope, value: unknown, key: Segment | null): boolean {
    scope.value = value
    scope.key = key
    return run(scope)
  }
}
