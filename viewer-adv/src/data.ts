// The data the ASpec export writes (viewer/scripts/export.ts): index.json lists the git branches (and extra revisions),
// <id>.json is the render bundle of a version (OpenAPI 3.1, allOf merged), <id>.sources.json maps it back to the tree.

export interface Version {
  id: string
  label: string
  kind: 'branch' | 'rev' | 'dir'
  ref: string
  commit?: string
  date?: string
  subject?: string
  author?: string
  isDefault?: boolean
  /** commits on this branch the default branch has not, and the other way round */
  ahead?: number
  behind?: number
  operations?: number
  title?: string
  apiVersion?: string
}

export interface DataIndex {
  name: string
  generatedFrom: string
  defaultBranch?: string
  versions: Version[]
}

export interface Sources {
  /** "METHOD path" (the viewer's entry id of an operation) → the tree file that defines the operation */
  operations: Record<string, string>
  /** JSON pointer in the bundle → tree file, listed where the file changes (aspec's bundle origin index) */
  origins: Record<string, string>
}

const DATA = new URLSearchParams(location.search).get('data') ?? 'data'

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`)
  return (await r.json()) as T
}

export const loadIndex = (): Promise<DataIndex> => getJson<DataIndex>(`${DATA}/index.json`)

const sources = new Map<string, Promise<Sources>>()
export function loadSources(v: Version): Promise<Sources> {
  let p = sources.get(v.id)
  if (!p) {
    p = getJson<Sources>(`${DATA}/${encodeURIComponent(v.id)}.sources.json`).catch(() => ({ operations: {}, origins: {} }))
    sources.set(v.id, p)
  }
  return p
}

/** the tree file a bundle node comes from: the nearest ancestor listed in the origin index */
export function originFile(s: Sources, pointer: string): string | undefined {
  let p = pointer.replace(/^#/, '')
  for (;;) {
    const f = s.origins[p]
    if (f) return f
    if (!p) return undefined
    p = p.slice(0, p.lastIndexOf('/'))
  }
}

export const defaultVersion = (ix: DataIndex): Version | undefined => ix.versions.find((v) => v.isDefault) ?? ix.versions[0]

/** what a version is compared with unless the reader picks another: the default branch; for the default branch, the most recently updated other one */
export function defaultBase(ix: DataIndex, cur: Version): Version | undefined {
  const def = defaultVersion(ix)
  if (def && def.id !== cur.id) return def
  return [...ix.versions].filter((v) => v.id !== cur.id).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))[0]
}

/** "2 ahead, 1 behind main" */
export function divergence(v: Version, ix: DataIndex): string {
  if (v.isDefault) return 'default branch'
  if (v.ahead === undefined || !ix.defaultBranch) return v.kind === 'rev' ? 'revision' : ''
  if (!v.ahead && !v.behind) return `same as ${ix.defaultBranch}`
  return [v.ahead ? `${v.ahead} ahead` : '', v.behind ? `${v.behind} behind` : ''].filter(Boolean).join(', ') + ` ${ix.defaultBranch}`
}

// ---------------------------------------------------------------- the document handed to api-doc-viewer ----
// The host loads the bundle itself and passes it as `{ document }`: api-doc-viewer then fetches nothing named in the content,
// and the host can add what the viewer has no option for, as data it already draws.

export const SOURCE_EXT = 'x-aspec-source'

export interface PrepareOptions {
  /** tags whose name matches are dropped from the grouping (RR-NV-07: cBridge ticket tags, `^[A-Z]+-\d+$`) */
  hideTags?: RegExp
  /** add `x-aspec-source` to every node the source map lists (default true) */
  sources?: boolean
}

const bundles = new Map<string, Promise<unknown>>()
/** a version's bundle, prepared: every node the source map lists carries `x-aspec-source` (drawn by the viewer as an extension line) */
export function loadDocument(v: Version, o: PrepareOptions): Promise<unknown> {
  const k = `${v.id}|${o.hideTags?.source ?? ''}|${o.sources !== false}`
  let p = bundles.get(k)
  if (!p) {
    p = Promise.all([getJson<Record<string, any>>(`${DATA}/${encodeURIComponent(v.id)}.json`), loadSources(v)]).then(([doc, src]) => prepare(doc, src, o))
    p.catch(() => bundles.delete(k))
    bundles.set(k, p)
  }
  return p
}

const unescape = (s: string) => s.replace(/~1/g, '/').replace(/~0/g, '~')
function at(doc: unknown, pointer: string): unknown {
  let n: any = doc
  for (const seg of pointer.split('/').slice(1)) {
    if (n == null || typeof n !== 'object') return undefined
    n = n[unescape(seg)]
  }
  return n
}
const isNode = (n: unknown): n is Record<string, unknown> => !!n && typeof n === 'object' && !Array.isArray(n) && !('$ref' in n)

// The origin index lists a node where its file changes, and for a property merged from a shared type often only its keywords
// (`…/firstName/maxLength` → `api/shared/types/FirstLastName.yaml`). A node listed itself gets its file; a node whose keywords
// are listed gets the file most of them come from, when it differs from the file of the node around it.
function annotate(doc: Record<string, any>, src: Sources): void {
  const own = new Map<string, string>()
  const byKeywords = new Map<string, Map<string, number>>()
  for (const [ptr, file] of Object.entries(src.origins)) {
    if (!ptr) continue
    if (isNode(at(doc, ptr))) { own.set(ptr, file); continue }
    const parent = ptr.slice(0, ptr.lastIndexOf('/'))
    const counts = byKeywords.get(parent) ?? new Map<string, number>()
    counts.set(file, (counts.get(file) ?? 0) + 1)
    byKeywords.set(parent, counts)
  }
  for (const [ptr, file] of own) (at(doc, ptr) as Record<string, unknown>)[SOURCE_EXT] = file
  for (const [ptr, counts] of byKeywords) {
    if (own.has(ptr)) continue
    const n = at(doc, ptr)
    if (!isNode(n)) continue
    const file = [...counts].sort((a, b) => b[1] - a[1])[0]![0]
    if (file !== originFile(src, ptr.slice(0, ptr.lastIndexOf('/')))) n[SOURCE_EXT] = file
  }
}

function prepare(doc: Record<string, any>, src: Sources, o: PrepareOptions): Record<string, any> {
  // the tree file of every node where it changes (operations, schemas, a property merged from another file); the root is the index
  if (o.sources !== false) annotate(doc, src)
  if (o.sources !== false) for (const [id, file] of Object.entries(src.operations)) {
    const [method = '', ...rest] = id.split(' ')
    const op = doc.paths?.[rest.join(' ')]?.[method.toLowerCase()]
    if (isNode(op)) op[SOURCE_EXT] = file
  }
  if (o.hideTags) {
    const re = o.hideTags
    if (Array.isArray(doc.tags)) doc.tags = doc.tags.filter((t: any) => !re.test(String(t?.name)))
    for (const item of Object.values<any>(doc.paths ?? {}))
      for (const op of Object.values<any>(item ?? {}))
        if (Array.isArray(op?.tags)) op.tags = op.tags.filter((t: unknown) => !re.test(String(t)))
  }
  return doc
}
