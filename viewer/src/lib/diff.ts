import { aggregateDiffsWithRollup, apiDiff, COMPARE_MODE_OPERATION, type Diff, type DiffType } from '@netcracker/qubership-apihub-api-diff'
import type { LoadedVersion } from './data'
import { compareOps, NORMALIZE_OPTIONS, singleOperationDoc, type Json, type OperationRef } from './openapi'

export const diffsMetaKey = Symbol('diffMeta')
export const aggregatedDiffsMetaKey = Symbol('aggregatedDiffsMetaKey')
export const DIFF_META_KEYS = { diffsMetaKey, aggregatedDiffsMetaKey }

/** apihub severity order, most severe first */
export const SEVERITIES: DiffType[] = ['breaking', 'risky', 'deprecated', 'non-breaking', 'annotation', 'unclassified']
export const SEVERITY_LABEL: Record<string, string> = {
  breaking: 'Breaking',
  risky: 'Risky',
  deprecated: 'Deprecated',
  'non-breaking': 'Non-breaking',
  annotation: 'Annotation',
  unclassified: 'Unclassified',
}

export type Counts = Partial<Record<DiffType, number>>
export type ChangeStatus = 'added' | 'removed' | 'changed'

export interface OpChange {
  /** key of the operation in the target version, or in the base for a removed one */
  key: string
  status: ChangeStatus
  op: OperationRef
  before?: OperationRef
  after?: OperationRef
  diffs: Diff[]
  counts: Counts
  /** most severe change type */
  severity: DiffType
  /** merged operation (apiDiff `merged`) carrying diff meta under `diffsMetaKey`, for changed operations */
  merged?: Json
}

export interface Comparison {
  base: LoadedVersion
  target: LoadedVersion
  changes: OpChange[]
  byKey: Map<string, OpChange>
  totals: Counts
  unchanged: number
  /** matched operations whose reference closure is identical, so api-diff did not run */
  skipped: number
  /** milliseconds spent comparing */
  elapsed: number
}

const top = (c: Counts): DiffType => SEVERITIES.find((s) => (c[s] ?? 0) > 0) ?? 'unclassified'

function countDiffs(diffs: Diff[]): Counts {
  const c: Counts = {}
  for (const d of diffs) c[d.type] = (c[d.type] ?? 0) + 1
  return c
}

function compareOperation(base: LoadedVersion, target: LoadedVersion, before: OperationRef, after: OperationRef) {
  const result = apiDiff(singleOperationDoc(base.doc, before.path, before.method), singleOperationDoc(target.doc, after.path, after.method), {
    ...NORMALIZE_OPTIONS,
    beforeSource: base.doc,
    afterSource: target.doc,
    mode: COMPARE_MODE_OPERATION,
    metaKey: diffsMetaKey,
  })
  const mergedDoc = result.merged as Json
  const paths = mergedDoc?.paths ?? {}
  const merged = (paths[after.path] ?? paths[Object.keys(paths)[0] ?? ''])?.[after.method] as Json | undefined
  if (merged) aggregateDiffsWithRollup(merged, diffsMetaKey, aggregatedDiffsMetaKey)
  return { diffs: result.diffs, merged }
}

/**
 * Everything an operation's rendering depends on, as text: the path item parameters, the operation and every
 * component reachable from them through local `$ref`s, plus the security setup. Equal signatures mean api-diff would
 * find nothing, so the (expensive) diff is skipped: typically most of a version's operations.
 */
function closureSignature(doc: Json, path: string, method: string): string {
  const item = doc.paths?.[path] ?? {}
  const parts = [path, JSON.stringify(item.parameters ?? null), JSON.stringify(item[method] ?? null), JSON.stringify(doc.security ?? null), JSON.stringify(doc.components?.securitySchemes ?? null)]
  const seen = new Set<string>()
  const resolve = (ref: string): unknown => ref.slice(2).split('/').reduce<any>((v, s) => v?.[s.replace(/~1/g, '/').replace(/~0/g, '~')], doc)
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) { v.forEach(visit); return }
    if (!v || typeof v !== 'object') return
    const ref = (v as Json).$ref
    if (typeof ref === 'string' && ref.startsWith('#/') && !seen.has(ref)) {
      seen.add(ref)
      const target = resolve(ref)
      parts.push(`${ref}=${JSON.stringify(target ?? null)}`)
      visit(target)
    }
    for (const x of Object.values(v)) visit(x)
  }
  visit(item.parameters)
  visit(item[method])
  return parts.join('\n')
}

/**
 * Operation-by-operation comparison, the way the apihub portal builds its changes view: operations are matched by
 * method and path template (parameter names erased), each matched pair is diffed with api-diff on a one-operation
 * document whose references resolve against the full version. Runs in slices so the page stays responsive.
 */
export async function compareVersions(base: LoadedVersion, target: LoadedVersion, onProgress?: (done: number, total: number) => void): Promise<Comparison> {
  const beforeByRoute = new Map(base.operations.map((o) => [o.routeKey, o]))
  const afterByRoute = new Map(target.operations.map((o) => [o.routeKey, o]))
  const pairs = target.operations.filter((o) => beforeByRoute.has(o.routeKey))
  const changes: OpChange[] = []
  for (const after of target.operations) {
    if (!beforeByRoute.has(after.routeKey)) changes.push({ key: after.key, status: 'added', op: after, after, diffs: [], counts: { 'non-breaking': 1 }, severity: 'non-breaking' })
  }
  for (const before of base.operations) {
    if (!afterByRoute.has(before.routeKey)) changes.push({ key: before.key, status: 'removed', op: before, before, diffs: [], counts: { breaking: 1 }, severity: 'breaking' })
  }
  let unchanged = 0
  let skipped = 0
  let elapsed = 0
  const SLICE_MS = 40
  let sliceStart = performance.now()
  for (const [i, after] of pairs.entries()) {
    const before = beforeByRoute.get(after.routeKey)!
    const t0 = performance.now()
    if (closureSignature(base.doc, before.path, before.method) === closureSignature(target.doc, after.path, after.method)) {
      unchanged++
      skipped++
      elapsed += performance.now() - t0
      continue
    }
    try {
      const { diffs, merged } = compareOperation(base, target, before, after)
      if (diffs.length) {
        const counts = countDiffs(diffs)
        changes.push({ key: after.key, status: 'changed', op: after, before, after, diffs, counts, severity: top(counts), merged })
      } else unchanged++
    } catch (e) {
      console.warn(`[aspec-viewer] compare ${after.key} failed`, e)
      changes.push({ key: after.key, status: 'changed', op: after, before, after, diffs: [], counts: { unclassified: 1 }, severity: 'unclassified' })
    }
    elapsed += performance.now() - t0
    if (performance.now() - sliceStart > SLICE_MS) {
      onProgress?.(i + 1, pairs.length)
      await new Promise((r) => setTimeout(r, 0))
      sliceStart = performance.now()
    }
  }
  onProgress?.(pairs.length, pairs.length)
  changes.sort((a, b) => compareOps(a.op, b.op))
  const totals: Counts = {}
  for (const c of changes) for (const [k, v] of Object.entries(c.counts)) totals[k as DiffType] = (totals[k as DiffType] ?? 0) + (v ?? 0)
  return { base, target, changes, byKey: new Map(changes.map((c) => [c.key, c])), totals, unchanged, skipped, elapsed }
}

const comparisons = new Map<string, Promise<Comparison>>()
export function getComparison(base: LoadedVersion, target: LoadedVersion, onProgress?: (done: number, total: number) => void): Promise<Comparison> {
  const k = `${base.info.id}..${target.info.id}`
  let p = comparisons.get(k)
  if (!p) comparisons.set(k, (p = compareVersions(base, target, onProgress)))
  return p
}

/** Human-readable location of a diff inside its operation ("responses › 200 › content › … › total"). */
export function diffLocation(d: Diff): string {
  const paths = ('afterDeclarationPaths' in d && d.afterDeclarationPaths.length ? d.afterDeclarationPaths : 'beforeDeclarationPaths' in d ? d.beforeDeclarationPaths : []) as PropertyKey[][]
  const p = paths[0]
  if (!p) return ''
  const segs = p.map(String)
  // drop "paths, <path>, <method>" and component prefixes
  const i = segs[0] === 'paths' ? 3 : segs[0] === 'components' ? 0 : 0
  return segs.slice(i).join(' › ')
}
