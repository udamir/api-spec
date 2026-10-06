/**
 * Resolved endpoints with derived values masked, and per-endpoint classification (EMD §13.2 steps 3 and 4).
 *
 * Classification uses track M's `src/entity/classify.ts` (normalized views, v1.8 classifier per position).
 */
import { canonicalJson, codePointCompare } from '../util/canon.ts';
import { bundleTree } from '../bundle/bundle.ts';
import { endpointsOfDoc } from '../entity/resolve.ts';
import { normalizeRoute } from '../compare/model.ts';
import { classifyEntityChange } from '../entity/classify.ts';
import type { Change, ChangeClass } from '../compare/types.ts';
import type { Tree } from '../layout/tree.ts';
import { stripRevDeep, SUPERSEDE_KEYS } from './rev.ts';

export interface MaskedEndpoint { key: string; operationId?: string; value: unknown; digest: string }

const docs = new WeakMap<Tree, Promise<Record<string, unknown>>>();
const eps = new WeakMap<Tree, Promise<Map<string, MaskedEndpoint>>>();

/** Render bundle of a tree (`allOf` merged, check skipped), cached per tree. Throws when blocked. */
export function renderDoc(tree: Tree): Promise<Record<string, unknown>> {
  let p = docs.get(tree);
  if (!p) {
    p = bundleTree(tree, { allof: 'merge', skipCheck: true }).then((r) => {
      if (!r.doc) throw new Error(`bundle blocked: ${r.findings.map((f) => f.rule).join(', ')}`);
      return r.doc;
    });
    docs.set(tree, p);
  }
  return p;
}

/** Resolved endpoints without derived values: `x-aspec-rev` blocks and supersede links are never API changes. */
export function maskedEndpoints(tree: Tree): Promise<Map<string, MaskedEndpoint>> {
  let p = eps.get(tree);
  if (!p) {
    p = renderDoc(tree).then((doc) => {
      const out = new Map<string, MaskedEndpoint>();
      for (const [k, e] of endpointsOfDoc(doc)) {
        const value = stripRevDeep(e.value) as Record<string, unknown>;
        for (const k of SUPERSEDE_KEYS) delete value[k];
        out.set(k, { key: k, ...(e.operationId ? { operationId: e.operationId } : {}), value, digest: canonicalJson(value) });
      }
      return out;
    });
    eps.set(tree, p);
  }
  return p;
}

export interface EndpointDiff { changed: string[]; added: string[]; removed: string[] }

export async function diffEndpoints(before: Tree, after: Tree): Promise<EndpointDiff> {
  const a = await maskedEndpoints(before);
  const b = await maskedEndpoints(after);
  const changed: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  for (const [k, e] of b) { const x = a.get(k); if (!x) added.push(k); else if (x.digest !== e.digest) changed.push(k); }
  for (const k of a.keys()) if (!b.has(k)) removed.push(k);
  return { changed: changed.sort(codePointCompare), added: added.sort(codePointCompare), removed: removed.sort(codePointCompare) };
}

export interface EndpointClass {
  key: string;
  operationId?: string;
  class: ChangeClass | 'removed' | 'added';
  /** worst class per direction */
  request?: ChangeClass;
  response?: ChangeClass;
  parameter?: ChangeClass;
  changes: Change[];
  /** reference chains from the changed files to the operation (track M) */
  via?: string[][];
}

/**
 * Classify every endpoint that differs between two trees (per endpoint, from the normalized resolved bodies), with
 * track M's `classifyEntityChange` (E-38): views normalized (exclusions dropped), v1.8 classifier per position.
 */
export async function classifyEndpoints(before: Tree, after: Tree): Promise<Map<string, EndpointClass>> {
  const rep = await classifyEntityChange(before, after);
  const be = await maskedEndpoints(before);
  const ae = await maskedEndpoints(after);
  const byNorm = new Map(rep.endpoints.map((e) => [e.endpoint, e]));
  const added = new Set(rep.added), removed = new Set(rep.removed);
  const out = new Map<string, EndpointClass>();
  for (const k of [...new Set([...be.keys(), ...ae.keys()])].sort(codePointCompare)) {
    const b = be.get(k), a = ae.get(k);
    const n = normalizeRoute(k);
    const opId = a?.operationId ?? b?.operationId;
    if (!b || !a || added.has(n) || removed.has(n)) {
      if (!b || !a) out.set(k, { key: k, ...(opId ? { operationId: opId } : {}), class: b ? 'removed' : 'added', changes: [] });
      continue;
    }
    const e = byNorm.get(n);
    if (!e) continue;
    const ec: EndpointClass = { key: k, ...(opId ? { operationId: opId } : {}), class: e.worst, changes: e.changes, via: e.via };
    if (e.positions.request) ec.request = e.positions.request;
    if (e.positions.response) ec.response = e.positions.response;
    if (e.positions.parameter) ec.parameter = e.positions.parameter;
    out.set(k, ec);
  }
  return out;
}
