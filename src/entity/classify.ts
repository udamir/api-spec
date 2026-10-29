/**
 * Per-endpoint classification of entity and view changes (EMD §3.5, §4, §10.2; E-38). An entity edit changes every
 * endpoint whose normalized body it reaches; this module computes, for two trees, which endpoints changed, how each change
 * classifies per position (request, response, parameter) with the v1.8 classifier (`src/compare/classify.ts`), the
 * reference chain from each changed model file to each operation, and the endpoints that an edited file reaches without an
 * effective change (with the view that absorbed it, e.g. a tightening or an exclusion).
 */
import { codePointCompare, deepEqual } from '../util/canon.ts';
import { buildModel } from '../compare/model.ts';
import { classifyChanges, worstClass } from '../compare/classify.ts';
import type { Change, ChangeClass } from '../compare/types.ts';
import { buildGraph, type RefGraph } from '../graph/graph.ts';
import type { Tree } from '../layout/tree.ts';
import type { RepoPath } from '../store/store.ts';
import { entityIndex, type EntityIndex } from './model.ts';
import { normalizeDoc, type NormalizedDocOptions } from './semantics/bundle.ts';
import { bundleTree } from '../bundle/bundle.ts';

export type Position = 'request' | 'response' | 'parameter' | 'none';

export interface EndpointImpact {
  /** model route key, `GET /api/v1/core/symbols/{}` */
  endpoint: string;
  operationId?: string;
  operationFile?: RepoPath;
  changes: Change[];
  /** worst class per position */
  positions: Partial<Record<Position, ChangeClass>>;
  worst: ChangeClass;
  /** reference chains from each changed file to the operation file (changed file first) */
  via: RepoPath[][];
}

export interface Absorbed {
  endpoint: string;
  operationId?: string;
  /** the changed file reached the endpoint but its normalized body is unchanged */
  chain: RepoPath[];
  /** why: `tightened <field> in <view>`, `excluded <field> in <view>`, or `no effective change` */
  reason: string;
}

export interface EntityChangeReport {
  /** files whose value differs (added, removed, changed), code-point order */
  changedFiles: RepoPath[];
  /** fields whose entity definition changed, per entity */
  changedFields: Record<string, string[]>;
  endpoints: EndpointImpact[];
  absorbed: Absorbed[];
  added: string[];
  removed: string[];
}

export interface ClassifyOptions extends NormalizedDocOptions {}

const DEFAULT_OPTS: ClassifyOptions = { exclusions: 'drop', positions: 'drop', stripMarkers: true };

/** Normalized effective model of a tree for classification. */
export async function normalizedModel(tree: Tree, opts: ClassifyOptions = DEFAULT_OPTS) {
  const r = await bundleTree(tree, { allof: 'keep', skipCheck: true, views: 'off' });
  if (!r.doc) throw new Error(`bundle blocked: ${r.findings.map((f) => f.rule).join(', ')}`);
  const n = normalizeDoc(r.doc, opts);
  return { model: buildModel(n.doc), doc: n.doc, issues: n.issues };
}

function changedFiles(before: Tree, after: Tree): RepoPath[] {
  const out: RepoPath[] = [];
  const keys = new Set([...before.files.keys(), ...after.files.keys()]);
  for (const k of keys) {
    const a = before.files.get(k), b = after.files.get(k);
    if (!a || !b) { out.push(k); continue; }
    if (!deepEqual(a.value, b.value)) out.push(k);
  }
  return out.sort(codePointCompare);
}

/** Reverse reference chains (shortest, then code point) from a file to every operation file that reaches it. */
export function chainsToOperations(tree: Tree, g: RefGraph, from: RepoPath): Map<RepoPath, RepoPath[]> {
  const prev = new Map<RepoPath, RepoPath | undefined>([[from, undefined]]);
  let frontier = [from];
  const out = new Map<RepoPath, RepoPath[]>();
  while (frontier.length) {
    const next: RepoPath[] = [];
    for (const f of frontier.sort(codePointCompare)) {
      if (tree.file(f)?.kind === 'operation') {
        const chain: RepoPath[] = [];
        for (let c: RepoPath | undefined = f; c !== undefined; c = prev.get(c)) chain.push(c);
        out.set(f, chain.reverse());
      }
      for (const e of g.inbound.get(f) ?? []) {
        if (e.kind !== 'schema-ref' && e.kind !== 'discriminator-mapping') continue;
        if (prev.has(e.from)) continue;
        prev.set(e.from, f);
        next.push(e.from);
      }
    }
    frontier = next;
  }
  return out;
}

function entityFieldChanges(before: EntityIndex, after: EntityIndex): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const name of [...new Set([...before.entities.keys(), ...after.entities.keys()])].sort(codePointCompare)) {
    const a = before.entities.get(name)?.fields ?? {}, b = after.entities.get(name)?.fields ?? {};
    const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => !deepEqual(a[f], b[f])).sort(codePointCompare);
    if (fields.length) out[name] = fields;
  }
  return out;
}

/** Why an endpoint reached by an entity change did not change: the first view on the chain that tightens or excludes a changed field. */
function absorbReason(idx: EntityIndex, chain: RepoPath[], fields: string[]): string {
  for (const f of chain) {
    const v = idx.viewByFile.get(f);
    if (!v) continue;
    for (const field of fields) {
      if (v.excluded.includes(field)) return `excluded ${field} in ${v.name}`;
      if (field in v.tightened) return `tightened ${field} in ${v.name}`;
    }
    if (v.closed) return `closed view ${v.name}`;
  }
  return 'no effective change';
}

/** Classify the change from `before` to `after` per endpoint and position (E-38). */
export async function classifyEntityChange(before: Tree, after: Tree, opts: ClassifyOptions = DEFAULT_OPTS): Promise<EntityChangeReport> {
  const mb = await normalizedModel(before, opts);
  const ma = await normalizedModel(after, opts);
  const changes = classifyChanges(mb.model, ma.model);
  const files = changedFiles(before, after);
  const ib = entityIndex(before), ia = entityIndex(after);
  const fields = entityFieldChanges(ib, ia);
  // chains from every changed file present in `after` (removed files: from `before`)
  const ga = buildGraph(after), gb = buildGraph(before);
  const chains = new Map<RepoPath, RepoPath[][]>(); // operation file -> chains
  for (const f of files) {
    const inAfter = after.files.has(f);
    const m = chainsToOperations(inAfter ? after : before, inAfter ? ga : gb, f);
    for (const [op, chain] of m) chains.set(op, [...(chains.get(op) ?? []), chain]);
  }
  const opFile = (t: Tree, opId: string | undefined) => (opId ? t.operations.get(opId)?.file : undefined);
  const byEndpoint = new Map<string, Change[]>();
  const added: string[] = [], removed: string[] = [];
  for (const c of changes) {
    if (!c.operation) continue;
    if (c.rule === 'operation') { (c.action === 'add' ? added : removed).push(c.operation); continue; }
    byEndpoint.set(c.operation, [...(byEndpoint.get(c.operation) ?? []), c]);
  }
  const endpoints: EndpointImpact[] = [];
  for (const [ep, cs] of [...byEndpoint].sort((x, y) => codePointCompare(x[0], y[0]))) {
    const operationId = ma.model.operationIds.get(ep) ?? mb.model.operationIds.get(ep);
    const of = opFile(after, operationId) ?? opFile(before, operationId);
    const positions: Partial<Record<Position, ChangeClass>> = {};
    for (const c of cs) {
      const p = (c.direction ?? 'none') as Position;
      positions[p] = worstClass([...(positions[p] ? [positions[p]!] : []), c.class])!;
    }
    endpoints.push({ endpoint: ep, ...(operationId ? { operationId } : {}), ...(of ? { operationFile: of } : {}), changes: cs, positions, worst: worstClass(cs.map((c) => c.class))!, via: of ? chains.get(of) ?? [] : [] });
  }
  // reached but unchanged
  const absorbed: Absorbed[] = [];
  const changedOps = new Set(endpoints.map((e) => e.operationFile));
  const allFields = Object.values(fields).flat();
  for (const [ep, opId] of [...ma.model.operationIds].sort((x, y) => codePointCompare(x[0], y[0]))) {
    const of = opFile(after, opId);
    if (!of || changedOps.has(of) || added.includes(ep)) continue;
    const cs = chains.get(of);
    if (!cs?.length) continue;
    const chain = cs[0]!;
    if (chain.length === 1) continue; // the operation file itself changed only in ways that are not classified
    absorbed.push({ endpoint: ep, operationId: opId, chain, reason: absorbReason(ia, chain, allFields) });
  }
  return { changedFiles: files, changedFields: fields, endpoints, absorbed, added: added.sort(codePointCompare), removed: removed.sort(codePointCompare) };
}

/** Compact per-endpoint summary `{ endpoint: { position: class } }` for reports and tests. */
export function summary(r: EntityChangeReport): Record<string, Partial<Record<Position, ChangeClass>>> {
  return Object.fromEntries(r.endpoints.map((e) => [e.endpoint, e.positions]));
}

