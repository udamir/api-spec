// What the converted Spectral rules of the tree route read (design chapter 16 §16.5.4 point 7, §16.6.2): a rule of
// the resolved tree on a dereferenced document gets the value Spectral's resolved tree has at the resolved path (the
// resolver's materialized dereference, read on first need; values by need are stage T3's `resolved-values`), so a
// function receives the identical object Spectral's runner gives it. A filter of such a rule runs on the bundle's
// object while no member it reads is a `$ref` (the followed walk's values are the bundle's), else on that value.

import { getProp, itemAt, type JsonPath, type NodeView, type Segment } from "@api-spec/lint-core"
import { filterMember, NeedsValue, type FilterProgram, type FilterScope } from "@api-spec/lint-query"
import { dirtyObjects, isRefNode, type RefSite } from "./tree/followed.ts"

/** The run's resolved tree, and whether resolved rules follow references (a dereferenced document). */
export interface ValuesInput {
  readonly resolvedTree: () => unknown
  /** The walked data (the bundle). */
  readonly data: unknown
  /** Its `$ref` sites, when the host knows them (else they are scanned). */
  readonly sites?: () => Iterable<RefSite>
  /** The document is dereferenced and has references: resolved rules see Spectral's resolved tree. */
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

/** The automaton's pre-checks: a filter that holds only for objects, or only at one key. */
const skips = (program: FilterProgram, node: NodeView): boolean =>
  (program.objectOnly && (typeof node.value !== "object" || node.value === null)) ||
  (program.keyEq !== undefined && node.key !== program.keyEq)

/** The filter outcomes kept for one node. */
interface FilterOutcomes {
  value: unknown
  key: Segment | undefined
  tree: string
  count: number
  readonly programs: FilterProgram[]
  readonly outcomes: boolean[]
}

const canonical = new Map<string, FilterProgram>()

/**
 * One program per filter source (the first compiled), so that the outcomes kept for a node are found by identity; the
 * certified filters read `@` and `@property` only, so programs of one source agree. Bounded like the other caches.
 */
export const canonicalFilter = (program: FilterProgram): FilterProgram => {
  let found = canonical.get(program.source)
  if (found === undefined) {
    if (canonical.size > 4096) canonical.clear()
    canonical.set(program.source, (found = program))
  }
  return found
}

/** The values of one run's converted rules. */
export class SpectralValues {
  readonly #input: ValuesInput
  readonly #plain = new Scope()
  readonly #resolving = new ResolvingScope()
  /** The objects the dereference copies (single-file bundles; the others are shared with the bundle). */
  #dirty: ReadonlySet<object> | undefined = undefined
  /** The last path looked up and the resolved values along it (the walk's paths share long prefixes). */
  readonly #path: Segment[] = []
  readonly #values: unknown[] = []
  /** The node whose filter outcomes are kept, and the outcomes (the first `count` of each list). */
  readonly #at: FilterOutcomes = {
    value: undefined,
    key: undefined,
    tree: "",
    count: 0,
    programs: [],
    outcomes: [],
  }

  constructor(input: ValuesInput) {
    this.#input = input
  }

  /** The value a function receives at a match: the resolved tree's at the path for a resolved rule. */
  valueAt(node: NodeView, path: JsonPath, tree: "resolved" | "unresolved"): unknown {
    if (tree === "unresolved" || !this.#input.dereferenced) return node.value
    return this.#shared(node.value) ? node.value : this.#resolvedAt(path)
  }

  /**
   * True when the resolved tree holds the bundle's own value at this place: a primitive, or an object the dereference
   * does not copy (no `$ref` below it) in a bundle of one file.
   */
  #shared(value: unknown): boolean {
    if (typeof value !== "object" || value === null) return true
    if (this.#input.bundled) return false
    this.#dirty ??= dirtyObjects(this.#input.data, this.#input.sites)
    return !this.#dirty.has(value)
  }

  /** The resolved tree's value at a path (the followed walk meets the resolved tree's nodes: every segment is there). */
  #resolvedAt(path: JsonPath): unknown {
    const last = this.#path
    const values = this.#values
    if (values.length === 0) values.push(this.#input.resolvedTree())
    let common = 0
    while (common < path.length && common < last.length && last[common] === path[common]) common++
    last.length = common
    values.length = common + 1
    for (let i = common; i < path.length; i++) {
      const segment = itemAt(path, i)
      last.push(segment)
      values.push(getProp(values[i], segment))
    }
    return values[path.length]
  }

  /**
   * A filter at the matched node (the last step of a `given`). The outcome is kept for the node (its value, key and
   * tree) by the filter (one program per source, `canonicalFilter`), where it does not depend on the node's place:
   * rules that share a filter, as the automaton's trie shares its edge, evaluate it once per node.
   */
  filter(program: FilterProgram, node: NodeView, tree: "resolved" | "unresolved"): boolean {
    if (skips(program, node)) return false
    const at = this.#outcomesAt(node, tree)
    for (let i = 0; i < at.count; i++) if (at.programs[i] === program) return at.outcomes[i] === true
    const outcome = this.#evaluate(program, node, tree)
    if (outcome === undefined) return this.#onResolved(program, node)
    at.programs[at.count] = program
    at.outcomes[at.count++] = outcome
    return outcome
  }

  /** The outcomes kept for the node; a node other than the last one starts over. */
  #outcomesAt(node: NodeView, tree: "resolved" | "unresolved"): FilterOutcomes {
    const at = this.#at
    if (at.value !== node.value || at.key !== node.key || at.tree !== tree) {
      at.value = node.value
      at.key = node.key
      at.tree = tree
      at.count = 0
    }
    return at
  }

  /** The filter on the walked value; undefined where it reads a `$ref` (it then runs on the resolved tree's value). */
  #evaluate(program: FilterProgram, node: NodeView, tree: "resolved" | "unresolved"): boolean | undefined {
    // a filter is the last step of a `given`: it never runs at the root
    /* v8 ignore next */
    const key = node.key ?? null
    if (tree === "unresolved" || !this.#input.dereferenced) return this.#run(program.run, this.#plain, node.value, key)
    if (this.#input.bundled || unresolved(node.value)) return undefined
    try {
      return this.#run(program.resolving(), this.#resolving, node.value, key)
    } catch (error) {
      /* v8 ignore next -- the resolving variant lets only NeedsValue through */
      if (!(error instanceof NeedsValue)) throw error
      return undefined
    }
  }

  /** The filter on the resolved tree's value at the node's path (not kept: it depends on the place). */
  #onResolved(program: FilterProgram, node: NodeView): boolean {
    /* v8 ignore next -- a filter never runs at the root */
    const key = node.key ?? null
    return this.#run(program.run, this.#plain, this.#resolvedAt(node.path), key)
  }

  #run(run: (scope: FilterScope) => boolean, scope: Scope, value: unknown, key: Segment | null): boolean {
    scope.value = value
    scope.key = key
    return run(scope)
  }
}
