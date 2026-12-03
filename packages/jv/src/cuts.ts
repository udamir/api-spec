// References that Spectral's resolver (json-ref-resolver) leaves as `{ $ref }` in the resolved tree: local
// references whose target does not exist (broken), and references on a cycle (cut). A site is cut when a target
// that contains it lies in the same strongly connected component of the target graph as the site's own target.

import { getProp, isObjectLike, itemAt, unescapePointerToken } from "@fast-lint/core"

interface Site {
  readonly node: object
  readonly location: readonly string[]
  readonly target: string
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

/** Every local reference site (an object with a string `$ref`), in document order; siblings are not entered. */
const collectSites = (root: unknown, exists: (ref: string) => boolean, broken: Set<object>): Site[] => {
  const sites: Site[] = []
  const stack: (readonly [unknown, readonly string[]])[] = [[root, []]]
  for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
    const [value, location] = entry
    if (!isObjectLike(value)) continue
    const ref = Array.isArray(value) ? undefined : getProp(value, "$ref")
    if (typeof ref === "string") {
      if (!ref.startsWith("#")) continue
      if (exists(ref)) sites.push({ node: value, location, target: refTokens(ref).join(SEPARATOR) })
      else broken.add(value)
      continue
    }
    const keys = Object.keys(value)
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = itemAt(keys, i)
      stack.push([getProp(value, key), [...location, key]])
    }
  }
  return sites
}

/** Ids of the targets containing each site (prefixes of its location that are targets). */
const containersOf = (sites: readonly Site[], ids: ReadonlyMap<string, number>): number[][] =>
  sites.map((site) => {
    const inside: number[] = []
    for (let i = 0; i <= site.location.length; i++) {
      const id = ids.get(site.location.slice(0, i).join(SEPARATOR))
      if (id !== undefined) inside.push(id)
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
): { readonly cut: Set<object>; readonly broken: Set<object> } => {
  const broken = new Set<object>()
  const sites = collectSites(root, exists, broken)
  const ids = new Map<string, number>()
  const targets = sites.map((site) => {
    let id = ids.get(site.target)
    if (id === undefined) {
      id = ids.size
      ids.set(site.target, id)
    }
    return id
  })
  const containers = containersOf(sites, ids)
  const edgeSets: Set<number>[] = Array.from({ length: ids.size }, () => new Set<number>())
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
