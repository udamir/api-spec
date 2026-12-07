// The stem graph of the cut-mode dereference (api-ref-bundler 1.1.0 `emit-cut.ts`, MIT): for a local `$ref` site at
// location `L` with target `T`, every container of the site below the common prefix of `L` and `T` depends on `T`. A
// site is circular, and the dereference keeps it as written, when its location lies under a pointer reachable from
// its target. Built once per document from every `$ref` site, on the first question.

import { itemAt } from "../../core/index.ts"

/** The length of the common prefix of two token lists. */
const commonPrefix = (a: readonly string[], b: readonly string[]): number => {
  let common = 0
  while (common < a.length && common < b.length && a[common] === b[common]) common++
  return common
}

/** One frame of the iterative Tarjan: a node and the index of its next edge. */
interface Work {
  readonly node: number
  edge: number
}

/** Strongly connected components of a graph given as adjacency lists: the component of each node, and cyclic ones. */
class Components {
  readonly comp: Int32Array
  readonly cyclic: Uint8Array
  readonly #edges: readonly (readonly number[])[]
  readonly #index: Int32Array
  readonly #low: Int32Array
  readonly #onStack: Uint8Array
  readonly #stack: number[] = []
  readonly #sizes: number[] = []
  #next = 0

  constructor(edges: readonly (readonly number[])[]) {
    const n = edges.length
    this.#edges = edges
    this.#index = new Int32Array(n).fill(-1)
    this.#low = new Int32Array(n)
    this.#onStack = new Uint8Array(n)
    this.comp = new Int32Array(n).fill(-1)
    for (let s = 0; s < n; s++) if (this.#index[s] === -1) this.#visit(s)
    this.cyclic = new Uint8Array(this.#sizes.length)
    // a node has no edge to itself (`addSite` skips the target's own key), so only components of two or more cycle
    this.#sizes.forEach((size, c) => {
      if (size > 1) this.cyclic[c] = 1
    })
  }

  #push(v: number, work: Work[]): void {
    this.#index[v] = this.#next
    this.#low[v] = this.#next++
    this.#stack.push(v)
    this.#onStack[v] = 1
    work.push({ node: v, edge: 0 })
  }

  #visit(s: number): void {
    const work: Work[] = []
    this.#push(s, work)
    for (let top = work.at(-1); top !== undefined; top = work.at(-1)) {
      const v = top.node
      const list = itemAt(this.#edges, v)
      if (top.edge < list.length) {
        const w = itemAt(list, top.edge++)
        if (itemAt(this.#index, w) === -1) this.#push(w, work)
        else if (this.#onStack[w] === 1) this.#low[v] = Math.min(itemAt(this.#low, v), itemAt(this.#index, w))
        continue
      }
      work.pop()
      const parent = work.at(-1)
      if (parent !== undefined) this.#low[parent.node] = Math.min(itemAt(this.#low, parent.node), itemAt(this.#low, v))
      if (itemAt(this.#low, v) === itemAt(this.#index, v)) this.#pop(v)
    }
  }

  #pop(v: number): void {
    const c = this.#sizes.length
    let size = 0
    for (let w = this.#stack.pop(); w !== undefined; w = this.#stack.pop()) {
      this.#onStack[w] = 0
      this.comp[w] = c
      size++
      if (w === v) break
    }
    this.#sizes.push(size)
  }
}

/** Adds the nodes of a list not reached yet to the reached set and the work list. */
const addNew = (list: readonly number[], reached: Set<number>, todo: number[]): void => {
  for (const w of list)
    if (!reached.has(w)) {
      reached.add(w)
      todo.push(w)
    }
}

export class StemGraph {
  /** The pointers met so far as a trie (a node per prefix): its node ids are the graph's. */
  readonly #trie = new Map<number, Map<string, number>>()
  readonly #edges: number[][] = []
  /** The nodes some edge leads to (only they, and nodes on a cycle, can be reached from another node). */
  readonly #targets = new Set<number>()
  #components: Components | undefined = undefined
  readonly #reach = new Map<number, Set<number>>()

  /** The node of the prefix `parent` + `token`, created on first use (`parent` -1: the root). */
  #node(parent: number, token: string): number {
    let children = this.#trie.get(parent)
    if (children === undefined) this.#trie.set(parent, (children = new Map<string, number>()))
    let id = children.get(token)
    if (id === undefined) {
      id = this.#edges.length
      children.set(token, id)
      this.#edges.push([])
    }
    return id
  }

  /** The node of a pointer, if met (-1 for the empty pointer). */
  #find(tokens: readonly string[]): number | undefined {
    let id = -1
    for (const token of tokens) {
      const next = this.#trie.get(id)?.get(token)
      if (next === undefined) return undefined
      id = next
    }
    return id
  }

  /** A local site at `location` whose `$ref` points at `target` (neither empty nor a prefix of the location). */
  addSite(location: readonly string[], target: readonly string[]): void {
    const common = commonPrefix(location, target)
    let t = -1
    for (const token of target) t = this.#node(t, token)
    let prefix = -1
    for (let k = 1; k < location.length; k++) {
      prefix = this.#node(prefix, itemAt(location, k - 1))
      if (k > common && prefix !== t) {
        itemAt(this.#edges, prefix).push(t)
        this.#targets.add(t)
      }
    }
  }

  /** Nodes reachable from `from` (excluding `from` unless on a cycle). */
  #reachFrom(from: number): Set<number> {
    let set = this.#reach.get(from)
    if (set !== undefined) return set
    const reached = new Set<number>()
    const todo: number[] = []
    addNew(itemAt(this.#edges, from), reached, todo)
    for (let v = todo.pop(); v !== undefined; v = todo.pop()) addNew(itemAt(this.#edges, v), reached, todo)
    set = reached
    this.#reach.set(from, set)
    return set
  }

  /** The site at `location` is circular for `target`: some prefix of the location is reachable from the target. */
  isCircular(location: readonly string[], target: readonly string[]): boolean {
    const t = this.#find(target)
    // a target with no `$ref` site below it reaches nothing (most targets: schemas without references)
    if (t === undefined || t < 0 || itemAt(this.#edges, t).length === 0) return false
    const components = (this.#components ??= new Components(this.#edges))
    const common = commonPrefix(location, target)
    let c = -1
    for (let k = 1; k <= location.length; k++) {
      const next = this.#trie.get(c)?.get(itemAt(location, k - 1))
      // below a prefix no pointer passes through, no longer prefix is a node either
      if (next === undefined) return false
      c = next
      if (this.#reaches(components, t, c, k > common && k < location.length)) return true
    }
    return false
  }

  /**
   * True when `c` is reachable from the target `t`. A container strictly below the common prefix has an edge to the
   * target (added for this very site), so there reachability is "same cyclic component"; elsewhere it walks.
   */
  #reaches(components: Components, t: number, c: number, below: boolean): boolean {
    // a node no edge leads to is reached from nowhere (most prefixes: `components`, the sites themselves), so the
    // nodes reachable from a target are listed only when needed: a chain of n targets stays O(n), not O(n²)
    if (!below) return this.#targets.has(c) && this.#reachFrom(t).has(c)
    const { comp, cyclic } = components
    const ct = itemAt(comp, t)
    return comp[c] === ct && cyclic[ct] === 1
  }
}
