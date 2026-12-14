// Reproduces the behaviour of Spectral's resolver (json-ref-resolver): the references it leaves as `{ $ref }` in the
// resolved tree: local references whose target does not exist (broken), and references on a cycle (cut). A site is cut
// when a target that contains it lies in the same strongly connected component of the target graph as the site's own
// target.

import { getProp, isObjectLike, itemAt, unescapePointerToken } from "./base.ts"

interface Site {
  readonly node: object
  readonly location: readonly string[]
  readonly ref: string
}

const SEPARATOR = "\u0000"

/** Ajv's `unescapeFragment`: `%`-escapes decoded first, then `~1` and `~0`. */
const decodeToken = (token: string): string => unescapePointerToken(percentDecode(token))

const percentDecode = (token: string): string => {
  if (!token.includes("%")) return token
  try {
    return decodeURIComponent(token)
  } catch {
    return token
  }
}

/** The tokens of a local `#/...` reference. */
export const refTokens = (ref: string): string[] => {
  const body = ref.slice(1)
  return body === "" ? [] : body.split("/").slice(1).map(decodeToken)
}

/** A position of the walk: its value, and the key that leads to it from its parent position (the root has none). */
interface Link {
  readonly value: object
  readonly parent: Link | null
  readonly key: string
}

/** The location of a position, from the parent links (built for reference sites only, so the walk stays linear). */
const locationOf = (link: Link): string[] => {
  const location: string[] = []
  for (let at: Link | null = link; at?.parent != null; at = at.parent) location.push(at.key)
  return location.toReversed()
}

/** How the walk reads the document's values (an overlay's view, or the values themselves). */
type View = (value: unknown) => unknown

/**
 * Every local reference site (an object with a string `$ref`), in document order; siblings are not entered. Only
 * objects and arrays get a link: the other values cannot hold a site.
 */
const collectSites = (root: unknown, exists: (ref: string) => boolean, broken: Set<object>, view: View): Site[] => {
  const sites: Site[] = []
  const top = view(root)
  if (!isObjectLike(top)) return sites
  const stack: Link[] = [{ value: top, parent: null, key: "" }]
  for (let link = stack.pop(); link !== undefined; link = stack.pop()) {
    const value = link.value
    const ref = Array.isArray(value) ? undefined : getProp(value, "$ref")
    if (typeof ref === "string") {
      if (!ref.startsWith("#")) continue
      if (exists(ref)) sites.push({ node: value, location: locationOf(link), ref })
      else broken.add(value)
      continue
    }
    const keys = Object.keys(value)
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = itemAt(keys, i)
      const child = view(getProp(value, key))
      if (isObjectLike(child)) stack.push({ value: child, parent: link, key })
    }
  }
  return sites
}

/** The target locations as a trie: a node's id is the target at its location (-1 for none). */
interface Trie {
  id: number
  readonly children: Map<string, Trie>
}

const trieNode = (): Trie => ({ id: -1, children: new Map() })

const insert = (trie: Trie, tokens: readonly string[], id: number): void => {
  let node = trie
  for (const token of tokens) {
    let child = node.children.get(token)
    if (child === undefined) {
      child = trieNode()
      node.children.set(token, child)
    }
    node = child
  }
  node.id = id
}

/** The target ids of the sites (one vertex per target location, numbered in site order) and the targets' trie. */
const targetIds = (
  sites: readonly Site[],
): { readonly targets: number[]; readonly count: number; readonly trie: Trie } => {
  const ids = new Map<string, number>()
  const byRef = new Map<string, number>()
  const trie = trieNode()
  const targets = sites.map((site) => {
    let id = byRef.get(site.ref)
    if (id === undefined) {
      const tokens = refTokens(site.ref)
      const key = tokens.join(SEPARATOR)
      id = ids.get(key)
      if (id === undefined) {
        id = ids.size
        ids.set(key, id)
        insert(trie, tokens, id)
      }
      byRef.set(site.ref, id)
    }
    return id
  })
  return { targets, count: ids.size, trie }
}

/** Ids of the targets containing each site (prefixes of its location that are targets). */
const containersOf = (sites: readonly Site[], trie: Trie): number[][] =>
  sites.map((site) => {
    const inside: number[] = []
    let node: Trie | undefined = trie
    if (node.id >= 0) inside.push(node.id)
    for (const segment of site.location) {
      node = node.children.get(segment)
      if (node === undefined) break
      if (node.id >= 0) inside.push(node.id)
    }
    return inside
  })

/** Tarjan's strongly connected components, iterative; returns the component of every vertex. */
export const components = (edges: readonly (readonly number[])[]): Int32Array => {
  const n = edges.length
  const index = new Int32Array(n).fill(-1)
  const low = new Int32Array(n)
  const comp = new Int32Array(n).fill(-1)
  const onStack = new Uint8Array(n)
  const stack: number[] = []
  const counters = { index: 0, comp: 0 }
  for (let start = 0; start < n; start++) {
    if (index[start] !== -1) continue
    strongConnect(start, { edges, index, low, comp, onStack, stack, counters })
  }
  return comp
}

interface Tarjan {
  readonly edges: readonly (readonly number[])[]
  readonly index: Int32Array
  readonly low: Int32Array
  readonly comp: Int32Array
  readonly onStack: Uint8Array
  readonly stack: number[]
  readonly counters: { index: number; comp: number }
}

const enter = (t: Tarjan, v: number, work: [number, number][]): void => {
  t.index[v] = t.counters.index
  t.low[v] = t.counters.index++
  t.stack.push(v)
  t.onStack[v] = 1
  work.push([v, 0])
}

const closeComponent = (t: Tarjan, v: number): void => {
  let w = -1
  while (w !== v) {
    w = itemAt(t.stack, t.stack.length - 1)
    t.stack.pop()
    t.onStack[w] = 0
    t.comp[w] = t.counters.comp
  }
  t.counters.comp++
}

const lowOf = (t: Tarjan, v: number): number => itemAt(t.low, v)

const strongConnect = (start: number, t: Tarjan): void => {
  const work: [number, number][] = []
  enter(t, start, work)
  while (work.length > 0) {
    const top = itemAt(work, work.length - 1)
    const [v, next] = top
    const succ = itemAt(t.edges, v)
    if (next < succ.length) {
      top[1]++
      const w = itemAt(succ, next)
      if (t.index[w] === -1) enter(t, w, work)
      else if (t.onStack[w] === 1) t.low[v] = Math.min(lowOf(t, v), itemAt(t.index, w))
      continue
    }
    work.pop()
    if (work.length > 0) {
      const parent = itemAt(work, work.length - 1)[0]
      t.low[parent] = Math.min(lowOf(t, parent), lowOf(t, v))
    }
    if (t.low[v] === t.index[v]) closeComponent(t, v)
  }
}

/** The cut and broken reference sites of a document. */
export const findCuts = (
  root: unknown,
  exists: (ref: string) => boolean,
  view: View = (value) => value,
): { readonly cut: Set<object>; readonly broken: Set<object> } => {
  const broken = new Set<object>()
  const sites = collectSites(root, exists, broken, view)
  const { targets, count, trie } = targetIds(sites)
  const containers = containersOf(sites, trie)
  const edgeSets: Set<number>[] = Array.from({ length: count }, () => new Set<number>())
  sites.forEach((_, i) => {
    for (const c of itemAt(containers, i)) itemAt(edgeSets, c).add(itemAt(targets, i))
  })
  const comp = components(edgeSets.map((set) => [...set]))
  const cut = new Set<object>()
  sites.forEach((site, i) => {
    const target = itemAt(targets, i)
    if (itemAt(containers, i).some((c) => c === target || comp[c] === comp[target])) cut.add(site.node)
  })
  return { cut, broken }
}
