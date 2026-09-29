/**
 * Shared-change impact (HLD §5.1 `impact`, DD §6.17.6, M-72). Track D2.
 *
 * The classification of a changed component comes from the `compare` module: both bundled documents get one synthetic
 * operation that uses the component as request body and as response, so the classifier yields its request-side and
 * response-side class; each reaching operation then gets the class of the side it uses the component on.
 */
import { codePointCompare, escapePointer } from '../util/canon.ts';
import { buildModel } from '../compare/model.ts';
import { classifyChanges, worstClass } from '../compare/classify.ts';
import type { Change, ChangeClass } from '../compare/types.ts';
import type { RepoPath } from '../store/store.ts';
import type { Side } from './sides.ts';
import type { FileChange } from './ledger.ts';
import type { ImpactOperation, SharedItem } from './types.ts';

const REQUEST_LIKE = new Set(['request', 'parameter', 'callback-success', 'callback-error']);

function synthetic(doc: Record<string, unknown>, name: string): Record<string, unknown> {
  const $ref = `#/components/schemas/${escapePointer(name)}`;
  return {
    openapi: doc.openapi, info: doc.info,
    paths: { '/__review': { post: {
      requestBody: { content: { 'application/json': { schema: { $ref } } } },
      responses: { '200': { description: 'review', content: { 'application/json': { schema: { $ref } } } } },
    } } },
    components: doc.components,
  };
}

export interface ComponentClassification { request?: ChangeClass; response?: ChangeClass; overall?: ChangeClass | 'unknown'; changes: Change[] }

/** Classify the change of one component schema between two bundled documents. */
export function classifyComponent(before: Record<string, unknown> | undefined, after: Record<string, unknown> | undefined, nameBefore: string | undefined, nameAfter: string | undefined): ComponentClassification {
  const has = (d: Record<string, unknown> | undefined, n: string | undefined) => !!(d && n && ((d.components as Record<string, Record<string, unknown>> | undefined)?.schemas ?? {})[n] !== undefined);
  const hb = has(before, nameBefore), ha = has(after, nameAfter);
  if (!hb && !ha) return { overall: 'unknown', changes: [] };
  if (!hb) return { request: 'non-breaking', response: 'non-breaking', overall: 'non-breaking', changes: [] };
  if (!ha) return { request: 'breaking', response: 'breaking', overall: 'breaking', changes: [] };
  const changes = classifyChanges(buildModel(synthetic(before!, nameBefore!)), buildModel(synthetic(after!, nameAfter!)));
  const req = worstClass(changes.filter((c) => c.direction === 'request').map((c) => c.class));
  const resp = worstClass(changes.filter((c) => c.direction === 'response').map((c) => c.class));
  const overall = worstClass(changes.map((c) => c.class));
  const strip = (c: Change): Change => ({ ...c, identityPath: c.identityPath.replace(/^POST \/__review\/(requestBody\/content\/application~1json\/schema|responses\/200\/content\/application~1json\/schema)/, '') || '/' });
  return { ...(req ? { request: req } : {}), ...(resp ? { response: resp } : {}), ...(overall ? { overall } : {}), changes: changes.map(strip) };
}

/** Operations reaching a file (use classes per operation) on one side. */
export function reachingOperations(side: Side, file: RepoPath): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const k of side.reach.get(file) ?? []) {
    const i = k.lastIndexOf(':');
    const op = k.slice(0, i), uc = k.slice(i + 1);
    out.set(op, (out.get(op) ?? new Set()).add(uc));
  }
  return out;
}

function opClass(ucs: Set<string>, c: ComponentClassification): ChangeClass | 'unknown' {
  const cls: ChangeClass[] = [];
  for (const u of ucs) {
    const x = REQUEST_LIKE.has(u) ? c.request : c.response;
    if (x) cls.push(x);
  }
  return worstClass(cls) ?? (c.overall === 'unknown' ? 'unknown' : 'annotation');
}

/** Impact of one changed file: classification, reaching operations, linked copies and derived schemas. */
export function impactOf(base: Side, head: Side, ch: FileChange, changedPaths: Set<RepoPath>, id: string, entries: string[]): SharedItem {
  const bPath = ch.fromPath ?? ch.path;
  const nameB = base.tree.schemaByFile.get(bPath)?.name;
  const nameA = head.tree.schemaByFile.get(ch.path)?.name;
  let cls: ComponentClassification;
  if (ch.kind === 'security-scheme') {
    const n = head.tree.file(ch.path)?.name ?? base.tree.file(bPath)?.name ?? '';
    const cs = base.model && head.model ? classifyChanges(base.model, head.model).filter((c) => c.identityPath === `components/securitySchemes/${n}` || c.identityPath.startsWith(`components/securitySchemes/${n}/`)) : [];
    const w = worstClass(cs.map((c) => c.class));
    cls = { ...(w ? { overall: w, request: w, response: w } : { overall: base.model && head.model ? 'annotation' as ChangeClass : 'unknown' }), changes: cs };
  } else if (!base.doc && base.info.state !== 'no-tree' || !head.doc) {
    cls = { overall: 'unknown', changes: [] };
  } else {
    cls = classifyComponent(base.doc, head.doc, nameB, nameA);
  }
  const ops = new Map<string, Set<string>>();
  for (const [op, u] of reachingOperations(head, ch.path)) ops.set(op, new Set(u));
  for (const [op, u] of reachingOperations(base, bPath)) { const s = ops.get(op) ?? new Set(); for (const x of u) s.add(x); ops.set(op, s); }
  // operations whose security uses a scheme
  if (ch.kind === 'security-scheme') {
    for (const s of [head, base]) for (const e of s.graph.edges) {
      if (e.kind === 'security-requirement' && e.to === (s === head ? ch.path : bPath) && e.context.operationId) ops.set(e.context.operationId, ops.get(e.context.operationId) ?? new Set(['request']));
    }
  }
  const operations: ImpactOperation[] = [...ops.entries()].sort((a, b) => codePointCompare(a[0], b[0]))
    .map(([op, u]) => ({ operationId: op, useClasses: [...u].sort(codePointCompare), class: opClass(u, cls) }));
  const g = head.linkGraph.groups.get(ch.path) ?? base.linkGraph.groups.get(bPath);
  const copies = (g?.members ?? []).map((f) => ({ file: f, updated: changedPaths.has(f) }));
  const derived = (g?.derived ?? []).map((f) => ({ file: f, updated: changedPaths.has(f) }));
  return {
    id, file: ch.path, ...(nameA ?? nameB ? { name: (nameA ?? nameB)! } : {}), kind: ch.kind, status: ch.status,
    classification: { ...(cls.request ? { request: cls.request } : {}), ...(cls.response ? { response: cls.response } : {}), ...(cls.overall ? { overall: cls.overall } : {}) },
    changes: cls.changes.map((c) => ({ identityPath: c.identityPath, action: c.action, class: c.class, ...(c.direction ? { direction: c.direction } : {}), ...(c.rule ? { rule: c.rule } : {}) })),
    operations, copies, derived, entries,
  };
}
