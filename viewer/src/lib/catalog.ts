import { compareOps, type OpenApiDoc, type OperationRef } from './openapi'

export interface TagNode {
  /** last segment of a `/`-nested tag name ("Symbols" of "LPs/Symbols") */
  name: string
  fullName: string
  description?: string
  operations: OperationRef[]
  children: TagNode[]
  /** operations in this node and below */
  total: number
}

export const OTHER_TAGS = 'Other tags'

/**
 * Endpoint catalog: every operation under each of its tags, tags in the order the root `tags` list declares them
 * (undeclared ones folded into "Other tags" at the end), `/`-separated tag names nested (cBridge report, rendering finding 8).
 */
export function buildTagTree(doc: OpenApiDoc, ops: OperationRef[]): TagNode[] {
  const declared = new Map((doc.tags ?? []).map((t, i) => [t.name, { i, description: t.description }]))
  // tags the root list does not declare (cBridge: ticket IDs, "CP") are folded into one group at the end
  const place = (tag: string) => (declared.size && !declared.has(tag) && !declared.has(tag.split('/')[0]!) ? `${OTHER_TAGS}/${tag.replace(/\//g, '∕')}` : tag)
  const nodes = new Map<string, TagNode>()
  const roots: TagNode[] = []
  const node = (fullName: string): TagNode => {
    let n = nodes.get(fullName)
    if (n) return n
    const slash = fullName.lastIndexOf('/')
    n = { name: slash < 0 ? fullName : fullName.slice(slash + 1), fullName, description: declared.get(fullName)?.description, operations: [], children: [], total: 0 }
    nodes.set(fullName, n)
    if (slash > 0) node(fullName.slice(0, slash)).children.push(n)
    else roots.push(n)
    return n
  }
  for (const t of doc.tags ?? []) node(t.name)
  for (const op of ops) for (const t of op.tags) node(place(t)).operations.push(op)
  if (nodes.has(OTHER_TAGS)) nodes.get(OTHER_TAGS)!.description = 'Tags used by operations but not declared in the root tags list'

  const rank = (n: TagNode) => declared.get(n.fullName)?.i ?? Number.MAX_SAFE_INTEGER
  const finish = (list: TagNode[]): TagNode[] => {
    list.sort((a, b) => rank(a) - rank(b) || (a.fullName < b.fullName ? -1 : 1))
    for (const n of list) {
      n.operations.sort(compareOps)
      n.children = finish(n.children)
      n.total = n.operations.length + n.children.reduce((s, c) => s + c.total, 0)
    }
    return list.filter((n) => n.total > 0)
  }
  return finish(roots)
}

export function matchesQuery(op: OperationRef, q: string): boolean {
  if (!q) return true
  const hay = `${op.method} ${op.path} ${op.summary ?? ''} ${op.operationId ?? ''} ${op.tags.join(' ')}`.toLowerCase()
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w))
}

/**
 * Endpoint catalog by path: the segments every path shares (`/api/v1`) are dropped and operations are grouped by the
 * next literal segment, then by the one after it when a group is large.
 */
export function buildPathTree(ops: OperationRef[]): TagNode[] {
  const split = (p: string) => p.split('/').filter(Boolean)
  const all = ops.map((o) => split(o.path))
  let common = 0
  while (all.length && all.every((s) => s.length > common + 1 && s[common] === all[0]![common] && !s[common]!.startsWith('{'))) common++
  const prefix = all.length ? `/${all[0]!.slice(0, common).join('/')}` : ''
  const groups = new Map<string, OperationRef[]>()
  for (const op of ops) {
    const segs = split(op.path).slice(common)
    const g = `${prefix === '/' ? '' : prefix}/${segs[0] ?? ''}`
    groups.set(g, [...(groups.get(g) ?? []), op])
  }
  const nodes: TagNode[] = []
  for (const [g, list] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1))) {
    list.sort(compareOps)
    const sub = new Map<string, OperationRef[]>()
    for (const op of list) {
      const s = split(op.path).slice(common + 1)[0]
      const k = s && !s.startsWith('{') && list.length > 8 ? `${g}/${s}` : g
      sub.set(k, [...(sub.get(k) ?? []), op])
    }
    const children: TagNode[] = [...sub].filter(([k]) => k !== g).map(([k, l]) => ({ name: k.slice(g.length), fullName: k, operations: l, children: [], total: l.length }))
    const own = sub.get(g) ?? []
    nodes.push({ name: g, fullName: g, operations: own, children, total: list.length })
  }
  return nodes
}
