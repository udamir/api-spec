import { listOperations, type OpenApiDoc, type OperationRef } from './openapi'

export interface VersionInfo {
  id: string
  label: string
  /** a git branch, a single git revision, or a working directory */
  kind: 'branch' | 'rev' | 'dir'
  ref: string
  commit?: string
  date?: string
  subject?: string
  author?: string
  /** the repository's default branch (main) */
  isDefault?: boolean
  /** commits on this branch that the default branch has not, and the other way round */
  ahead?: number
  behind?: number
  operations: number
  title?: string
  apiVersion?: string
}

export interface DataIndex {
  name: string
  generatedFrom: string
  defaultBranch?: string
  /** default branch first, then by last commit, newest first */
  versions: VersionInfo[]
}

export interface LoadedVersion {
  info: VersionInfo
  doc: OpenApiDoc
  sources: {
    /** "METHOD path" → ASpec tree file that defines the operation */
    operations: Record<string, string>
    /** JSON pointer in the bundle → ASpec tree file, listed where the file changes (aspec bundle origin index) */
    origins: Record<string, string>
  }
  operations: OperationRef[]
  byKey: Map<string, OperationRef>
}

const DATA = 'data'

let indexPromise: Promise<DataIndex> | undefined
export function loadIndex(): Promise<DataIndex> {
  indexPromise ??= fetch(`${DATA}/index.json`).then((r) => {
    if (!r.ok) throw new Error(`data/index.json: HTTP ${r.status}. Run "pnpm demo" or scripts/export.ts first.`)
    return r.json()
  })
  return indexPromise
}

const versions = new Map<string, Promise<LoadedVersion>>()
export function loadVersion(info: VersionInfo): Promise<LoadedVersion> {
  let p = versions.get(info.id)
  if (!p) {
    p = Promise.all([
      fetch(`${DATA}/${info.id}.json`).then((r) => r.json() as Promise<OpenApiDoc>),
      fetch(`${DATA}/${info.id}.sources.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([doc, sources]) => {
      const operations = listOperations(doc)
      return { info, doc, sources: { operations: sources?.operations ?? {}, origins: sources?.origins ?? {} }, operations, byKey: new Map(operations.map((o) => [o.key, o])) }
    })
    versions.set(info.id, p)
  }
  return p
}

/** Tree file a bundle node comes from: the nearest listed ancestor in the origin map. */
export function originFile(v: LoadedVersion, path: readonly PropertyKey[]): string | undefined {
  const segs = path.map((s) => String(s).replace(/~/g, '~0').replace(/\//g, '~1'))
  for (let i = segs.length; i >= 0; i--) {
    const f = v.sources.origins?.[i ? `/${segs.slice(0, i).join('/')}` : '']
    if (f) return f
  }
  return undefined
}

export function defaultVersion(index: DataIndex): VersionInfo | undefined {
  return index.versions.find((v) => v.isDefault) ?? index.versions[0]
}

/** What a version is compared with unless the user picks another: the default branch, or for the default branch the most recently updated other branch. */
export function defaultBase(index: DataIndex, current: VersionInfo): VersionInfo | undefined {
  const def = defaultVersion(index)
  return def && def.id !== current.id ? def : index.versions.find((v) => v.id !== current.id)
}

/** "2 ahead, 1 behind main" */
export function divergence(v: VersionInfo, defaultBranch?: string): string | undefined {
  if (v.isDefault) return 'default branch'
  if (v.ahead === undefined || !defaultBranch) return undefined
  if (!v.ahead && !v.behind) return `same as ${defaultBranch}`
  return [v.ahead ? `${v.ahead} ahead` : '', v.behind ? `${v.behind} behind` : ''].filter(Boolean).join(', ') + ` ${defaultBranch}`
}
