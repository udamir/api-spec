/**
 * Resolved endpoints: every operation of a tree with all component references inlined, from the render bundle
 * (`allOf` merged). The basis for "which endpoints did this change reach" (EMD §3.5, §13.2 step 3) in every track.
 */
import { canonicalJson, codePointCompare, isPlainObject } from '../util/canon.ts';
import { HTTP_METHODS } from '../oas/tables.ts';
import { bundleTree } from '../bundle/bundle.ts';
import type { Tree } from '../layout/tree.ts';

export interface ResolvedEndpoint {
  /** `GET /api/v1/core/symbols` or `webhook POST name` */
  key: string;
  operationId?: string;
  /** the operation with every `#/components/...` reference inlined (cycles left as `$ref`) */
  value: unknown;
  digest: string;
}

/** Inline `#/components/...` references of `v` within `doc`; a reference already on the stack stays a `$ref`. */
export function inlineRefs(doc: Record<string, unknown>, v: unknown, stack: string[] = []): unknown {
  if (Array.isArray(v)) return v.map((x) => inlineRefs(doc, x, stack));
  if (!isPlainObject(v)) return v;
  if (typeof v.$ref === 'string' && v.$ref.startsWith('#/')) {
    const ref = v.$ref;
    if (stack.includes(ref)) return { $ref: ref };
    let target: unknown = doc;
    for (const seg of ref.slice(2).split('/')) target = isPlainObject(target) ? target[seg.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined;
    if (target === undefined) return v;
    const siblings = Object.fromEntries(Object.entries(v).filter(([k]) => k !== '$ref'));
    const inner = inlineRefs(doc, target, [...stack, ref]);
    return Object.keys(siblings).length && isPlainObject(inner) ? { ...inner, ...(inlineRefs(doc, siblings, stack) as object) } : inner;
  }
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = inlineRefs(doc, x, stack);
  return out;
}

/** Resolved endpoints of a bundled document. */
export function endpointsOfDoc(doc: Record<string, unknown>): Map<string, ResolvedEndpoint> {
  const out = new Map<string, ResolvedEndpoint>();
  const add = (key: string, op: unknown, pathItem: Record<string, unknown>) => {
    if (!isPlainObject(op)) return;
    const withPathParams = Array.isArray(pathItem.parameters) ? { ...op, parameters: [...(pathItem.parameters as unknown[]), ...((op.parameters as unknown[]) ?? [])] } : op;
    const value = inlineRefs(doc, withPathParams);
    out.set(key, { key, ...(typeof op.operationId === 'string' ? { operationId: op.operationId } : {}), value, digest: canonicalJson(value) });
  };
  for (const [p, item] of Object.entries((doc.paths as Record<string, unknown>) ?? {})) {
    if (!isPlainObject(item)) continue;
    for (const m of HTTP_METHODS) if (item[m] !== undefined) add(`${m.toUpperCase()} ${p}`, item[m], item);
  }
  for (const [n, item] of Object.entries((doc.webhooks as Record<string, unknown>) ?? {})) {
    if (!isPlainObject(item)) continue;
    for (const m of HTTP_METHODS) if (item[m] !== undefined) add(`webhook ${m.toUpperCase()} ${n}`, item[m], item);
  }
  return out;
}

/** Resolved endpoints of a tree (render bundle, `allOf` merged). Throws when the bundle is blocked. */
export async function resolvedEndpoints(tree: Tree): Promise<Map<string, ResolvedEndpoint>> {
  const r = await bundleTree(tree, { allof: 'merge', skipCheck: true });
  if (!r.doc) throw new Error(`bundle blocked: ${r.findings.map((f) => f.rule).join(', ')}`);
  return endpointsOfDoc(r.doc);
}

/** Endpoints whose resolved operation differs between two trees, plus added and removed ones, in key order. */
export async function changedEndpoints(before: Tree, after: Tree): Promise<{ changed: string[]; added: string[]; removed: string[] }> {
  const a = await resolvedEndpoints(before);
  const b = await resolvedEndpoints(after);
  const changed: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  for (const [k, e] of b) { const x = a.get(k); if (!x) added.push(k); else if (x.digest !== e.digest) changed.push(k); }
  for (const k of a.keys()) if (!b.has(k)) removed.push(k);
  return { changed: changed.sort(codePointCompare), added: added.sort(codePointCompare), removed: removed.sort(codePointCompare) };
}
