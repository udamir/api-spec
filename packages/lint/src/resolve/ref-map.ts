// json-ref-resolver's `graph.nodes[root].refMap` for the entry document, which custom rule functions read through
// `documentInventory.graph.nodes` (IBM's `computeRefsAtPaths`): for each `$ref` the inline dereference replaced, the
// pointer of the reference node → the pointer of its target, in the order json-ref-resolver records them; external
// references first, mapped to their target's graph node.

import { hasOwn, isObjectLike, itemAt, pathToPointer, type JsonPath } from "../core/index.ts"
import { DepGraph } from "./dep-graph.ts"
import { syncCrawl, type CrawlContext } from "json-crawl"
import { isRef, refOf } from "./walk.ts"

const DONE = { done: true }

/** `@stoplight/json`'s `decodePointer`: percent-decoding (each escape alone when the whole fails), then `~1`, `~0`. */
const decodeToken = (token: string): string => {
  let text: string
  try {
    text = decodeURIComponent(token)
  } catch {
    text = token.replace(/%[0-9a-f]+/gi, (escape) => {
      try {
        return decodeURIComponent(escape)
      } catch {
        return escape
      }
    })
  }
  return text.replaceAll("~1", "/").replaceAll("~0", "~")
}

/** A pointer `@stoplight/json`'s `pointerToPath` accepts: `#`, or `#/` followed by tokens. */
const isPointer = (pointer: string): boolean => pointer === "#" || pointer.startsWith("#/")

/** `@stoplight/json`'s `pointerToPath` for a pointer `isPointer` accepts. */
const pointerPath = (pointer: string): string[] => (pointer === "#" ? [] : pointer.slice(2).split("/").map(decodeToken))

/** `@stoplight/json`'s `startsWith` for paths: segments that parse as integers compare as integers. */
const startsWithPath = (path: readonly string[], prefix: readonly string[]): boolean =>
  prefix.length <= path.length &&
  prefix.every((segment, i) => {
    const [a, b] = [Number.parseInt(itemAt(path, i)), Number.parseInt(segment)]
    return Number.isNaN(a) && Number.isNaN(b) ? itemAt(path, i) === segment : a === b
  })

/** json-ref-resolver's `addToJSONPointer`: `~` and `/` escaped, nothing else. */
const addToPointer = (pointer: string, key: string): string =>
  `${pointer}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`

/** What the crawl of the entry collects. */
export interface Crawl {
  /** Reference node pointer → target pointer, for local references. */
  readonly pointers: DepGraph
  /** Prefixes of reference nodes that diverge from their target → the target (json-ref-resolver's stems). */
  readonly stems: DepGraph
  /** Paths of the external references, in crawl order. */
  readonly external: JsonPath[]
}

/** True when the target is an ancestor of the reference node (json-ref-resolver skips those references). */
const referencesParent = (target: readonly string[], path: readonly string[]): boolean =>
  target.length > 0 && target.every((segment, i) => path[i] === segment)

/** json-ref-resolver's stems: each prefix of the node's path past the common part, raw (unescaped) segments. */
const addStems = (
  crawl: Crawl,
  path: readonly string[],
  pointer: string,
  target: { pointer: string; path: string[] },
) => {
  let stem = "#"
  let tail = ""
  path.forEach((part, i) => {
    if (part === target.path[i]) stem += `/${part}`
    else {
      tail += `/${part}`
      const dep = `${stem}${tail}`
      if (dep !== pointer && dep !== target.pointer) crawl.stems.addDependency(dep, target.pointer)
    }
  })
}

/** `ResolveCrawler#_resolveRef` for one reference at `path` (pointer `pointer`). */
const addReference = (crawl: Crawl, ref: string, path: string[], pointer: string): void => {
  if (!ref.startsWith("#")) {
    crawl.external.push([...path])
    return
  }
  if (!isPointer(ref)) return
  const target = { pointer: ref, path: pointerPath(ref) }
  if (referencesParent(target.path, path)) return
  crawl.stems.addNode(target.pointer)
  addStems(crawl, path, pointer, target)
  crawl.pointers.addDependency(pointer, target.pointer)
}

/**
 * Nesting at which the reference scan stops with a `RangeError`, as the recursive scan it replaces stopped at the stack
 * limit (D-126): host data with a cycle (`lintDocument`) would otherwise be crawled without end.
 */
export const SCAN_DEPTH_LIMIT = 10_000

/**
 * `ResolveCrawler#computeGraph`: own members in `for…in` order; a reference node is not entered. On json-crawl with one
 * reused context (D-12): the path and the pointer are built at reference nodes only.
 */
export const crawlReferences = (crawl: Crawl, data: unknown): void => {
  syncCrawl(
    data,
    (ctx: CrawlContext<{}>) => {
      const value = ctx.value
      if (!isRef(value)) {
        // `depth` is always set with `reuseContext`
        if (Number(ctx.depth) > SCAN_DEPTH_LIMIT) throw new RangeError("The reference scan exceeded its nesting limit")
        return undefined
      }
      // json-ref-resolver's paths are `Object.keys` strings, array indexes included
      const path = ctx.path.map(String)
      let pointer = "#"
      for (const key of path) pointer = addToPointer(pointer, key)
      addReference(crawl, refOf(value), path, pointer)
      return DONE
    },
    { reuseContext: true },
  )
}

/** One write of the inline dereference: the reference node at `path` is replaced by the node at `target`. */
interface Write {
  readonly path: readonly string[]
  readonly target: readonly string[]
}

/** The dereference loop of `ResolveRunner#resolve`: one write per dependant that is not cut as circular. */
const localWrites = (crawl: Crawl): Write[] => {
  const writes: Write[] = []
  for (const pointer of crawl.pointers.overallOrder()) {
    const target = pointerPath(pointer)
    const stems = crawl.stems.dependenciesOf(pointer).map(pointerPath)
    for (const dependant of crawl.pointers.dependantsOf(pointer)) {
      const path = pointerPath(dependant)
      if (!stems.some((stem) => startsWithPath(path, stem))) writes.push({ path, target })
    }
  }
  return writes
}

/** What the rest of the resolver knows about the entry's external references. */
export interface ExternalRefs {
  /** The graph node of the external reference at a path, `undefined` when it was not followed. */
  node(path: JsonPath): string | undefined
  /** Whether the reference at a path was read and its target found. */
  resolved(path: JsonPath): boolean
}

/**
 * immer's view of the first `produce` of the dereference on the entry: reads and writes follow the writes made before;
 * every object a write goes through is copied, and immer freezes what the result still holds of the entry.
 */
class DraftWrites {
  private readonly root: unknown
  private readonly written = new Map<unknown, Map<string, unknown>>()
  private readonly copied = new Set<unknown>()
  /** Values written as they are, not as drafts: `get(draft, [])` is immer's `original(draft)`, the entry's root. */
  private readonly raw = new Set<unknown>()

  constructor(root: unknown) {
    this.root = root
  }

  private read(node: unknown, key: string): unknown {
    const written = this.written.get(node)
    if (written?.has(key) === true) return written.get(key)
    return isObjectLike(node) && hasOwn(node, key) ? Reflect.get(node, key) : undefined
  }

  /** The value at `path`, written values first (json-ref-resolver's `get(draft, path)`). */
  get(path: readonly string[]): unknown {
    let node = this.root
    for (const key of path) node = this.read(node, key)
    return node
  }

  /**
   * Writes `value` at a path that exists (json-ref-resolver's `set(draft, path, value)`): each object on the way is
   * copied.
   */
  set(path: readonly string[], value: unknown, raw = false): void {
    let node = this.root
    path.forEach((key, i) => {
      this.copied.add(node)
      if (i < path.length - 1) node = this.read(node, key)
      else this.written.set(node, (this.written.get(node) ?? new Map<string, unknown>()).set(key, value))
    })
    if (raw) this.raw.add(value)
  }

  /**
   * immer's finalize: the copies hold the written values and the members not written; an object of the entry the
   * result still holds, and not copied (or written as it is), is frozen with everything below it. Copied objects and
   * the objects written over stay as they are.
   */
  frozen(): Set<unknown> {
    const frozen = new Set<unknown>()
    const visited = new Set<unknown>()
    const freeze = (node: unknown): void => {
      if (!isObjectLike(node) || frozen.has(node)) return
      frozen.add(node)
      for (const key of Object.keys(node)) freeze(Reflect.get(node, key))
    }
    const visit = (node: unknown): void => {
      if (!this.copied.has(node)) return freeze(node)
      if (visited.has(node) || !isObjectLike(node)) return
      visited.add(node)
      for (const key of Object.keys(node)) {
        const child = this.read(node, key)
        if (this.raw.has(child)) freeze(child)
        else visit(child)
      }
    }
    visit(this.root)
    return frozen
  }
}

/** The entry as json-ref-resolver dereferences it for Spectral. */
export interface EntryDereference {
  /** `graph.nodes[root].refMap`: reference node pointer → target (graph node for external references). */
  readonly refMap: Record<string, string>
  /**
   * The objects of the entry that Spectral's dereference freezes (immer): what its first `produce` neither copies nor
   * writes over; every object when nothing is written. nimma applies no traversal zone below a frozen object.
   */
  readonly frozen: ReadonlySet<unknown>
}

/** The first `produce` that writes: the first external reference read, else the inline dereference. */
const firstWrites = (crawl: Crawl, writes: readonly Write[], external: ExternalRefs, data: unknown): DraftWrites => {
  const draft = new DraftWrites(data)
  const remote = crawl.external.find((path) => external.resolved(path))
  if (remote !== undefined) {
    draft.set(remote.map(String), {})
    return draft
  }
  for (const write of writes) {
    const value = draft.get(write.target)
    if (value !== undefined) draft.set(write.path, value, write.target.length === 0)
  }
  return draft
}

/** With references ignored (a resolver that finds none): nothing is written, so immer freezes the whole entry. */
export const untouchedDereference = (data: unknown): EntryDereference => ({
  refMap: {},
  frozen: new DraftWrites(data).frozen(),
})

/** json-ref-resolver's dereference of the entry: the refMap of its graph node and what immer freezes. */
export const entryDereference = (data: unknown, external: ExternalRefs): EntryDereference => {
  const crawl: Crawl = { pointers: new DepGraph(), stems: new DepGraph(), external: [] }
  crawlReferences(crawl, data)
  const refMap: Record<string, string> = {}
  for (const path of crawl.external) {
    const target = external.node(path)
    if (target !== undefined) refMap[pathToPointer(path)] = target
  }
  const writes = localWrites(crawl)
  for (const write of writes) refMap[pathToPointer(write.path)] = pathToPointer(write.target)
  return { refMap, frozen: firstWrites(crawl, writes, external, data).frozen() }
}
