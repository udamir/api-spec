/**
 * Normalized effective document of a tree (track M reference semantics, EMD §3.7): every operation's schemas flattened
 * (references inlined, `allOf` intersected) and filtered per position. Used by the migration gate (E-33), the per-endpoint
 * classification (E-38) and the corpus runs (E-34). Track N's bundle normalization is the product version of this step.
 *
 * Positions: request bodies and parameters are `request`; responses and response headers are `response`; data the API
 * server sends in a webhook or callback request is `response` as well (server-produced), and a callback's response is
 * `request` (EMD gap, settled in E-37 TC-09).
 */
import { clone, codePointCompare, getAt, isPlainObject, parsePointer } from '../../util/canon.ts';
import { HTTP_METHODS } from '../../oas/tables.ts';
import { bundleTree } from '../../bundle/bundle.ts';
import type { Tree } from '../../layout/tree.ts';
import { filterSchema, flatten, type MergeIssue, type NormalizeOptions, type Position } from './normalize.ts';

export interface NormalizedDocOptions extends Omit<NormalizeOptions, 'resolve'> {
  /** position filtering applies to entity-derived objects only (`x-aspec-entity` present) or to every object */
  positionScope?: 'entity' | 'all';
  /** sort `properties` keys (property order is an annotation; the entity model fixes it to the entity's order) */
  sortProperties?: boolean;
  /** remove the tree-only entity markers from the output */
  stripMarkers?: boolean;
  /** also normalize `components.schemas` (default true): discriminator mapping targets and exports compare by meaning */
  components?: boolean;
  /**
   * Reference expansions allowed per schema (default unlimited). A schema that needs more is kept as it is (references and
   * `allOf` unflattened) and listed in `kept`: both sides of a comparison keep the same schemas when their content is equal.
   */
  maxExpansions?: number;
}

export interface NormalizedDoc { doc: Record<string, unknown>; issues: MergeIssue[]; /** schemas kept unflattened (expansion budget) */ kept: number }

class OverBudget extends Error {}

const METHODS = new Set<string>(HTTP_METHODS);

function sortProps(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(sortProps);
  if (!isPlainObject(s)) return s;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'properties' && isPlainObject(v)) out[k] = Object.fromEntries(Object.keys(v).sort(codePointCompare).map((pk) => [pk, sortProps(v[pk])]));
    else out[k] = sortProps(v);
  }
  return out;
}

function stripEntityMarkers(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(stripEntityMarkers);
  if (!isPlainObject(s)) return s;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) if (k !== 'x-aspec-entity' && k !== 'x-aspec-relation' && k !== 'x-aspec-rev') out[k] = stripEntityMarkers(v);
  return out;
}

/** Position filter applied only below objects that carry the entity marker. */
function filterEntityScoped(s: unknown, position: Position, opts: NormalizeOptions): unknown {
  if (Array.isArray(s)) return s.map((x) => filterEntityScoped(x, position, opts));
  if (!isPlainObject(s)) return s;
  if ('x-aspec-entity' in s) return filterSchema(s, position, opts);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) out[k] = filterEntityScoped(v, position, opts);
  return out;
}

/** Normalize every operation schema of a bundled document (`allof: keep` or `merge`). The input is not modified. */
export function normalizeDoc(input: Record<string, unknown>, o: NormalizedDocOptions = {}): NormalizedDoc {
  const doc = clone(input);
  const issues: MergeIssue[] = [];
  const resolve = (ref: string) => {
    if (!ref.startsWith('#/')) return undefined;
    try { return getAt(input, parsePointer(ref.slice(1))); } catch { return undefined; }
  };
  let spent = 0;
  let kept = 0;
  const budget = o.maxExpansions ?? Infinity;
  const counted = (ref: string) => { if (++spent > budget) throw new OverBudget(); return resolve(ref); };
  const nopts: NormalizeOptions = { resolve: counted, ...(o.exclusions ? { exclusions: o.exclusions } : {}), ...(o.positions ? { positions: o.positions } : {}) };
  /** flatten within the budget, or the schema as it is */
  const flat = (s: unknown): unknown => {
    spent = 0;
    try { return flatten(s, nopts, issues); } catch (e) { if (!(e instanceof OverBudget)) throw e; kept++; return s; }
  };
  const norm = (s: unknown, position: Position): unknown => {
    let r = flat(s);
    r = (o.positionScope ?? 'entity') === 'all' ? filterSchema(r, position, nopts) : filterEntityScoped(r, position, nopts);
    if (o.sortProperties) r = sortProps(r);
    if (o.stripMarkers) r = stripEntityMarkers(r);
    return r;
  };
  const deref = (v: unknown): unknown => (isPlainObject(v) && typeof v.$ref === 'string' ? deref(resolve(v.$ref)) ?? v : v);
  const content = (c: unknown, pos: Position) => {
    if (!isPlainObject(c)) return;
    for (const mt of Object.values(c)) if (isPlainObject(mt) && mt.schema !== undefined) mt.schema = norm(mt.schema, pos);
  };
  const param = (p: unknown, pos: Position): unknown => {
    const v = deref(p);
    if (!isPlainObject(v)) return p;
    const out = clone(v);
    if (out.schema !== undefined) out.schema = norm(out.schema, pos);
    content(out.content, pos);
    return out;
  };
  /** `server`: true when the operation's request is produced by the API server (webhooks, callbacks). */
  const operation = (op: Record<string, unknown>, server: boolean) => {
    const reqPos: Position = server ? 'response' : 'request';
    const respPos: Position = server ? 'request' : 'response';
    if (Array.isArray(op.parameters)) op.parameters = op.parameters.map((p) => param(p, reqPos));
    if (op.requestBody !== undefined) {
      const rb = clone(deref(op.requestBody));
      if (isPlainObject(rb)) { content(rb.content, reqPos); op.requestBody = rb; }
    }
    if (isPlainObject(op.responses)) {
      for (const [st, r0] of Object.entries(op.responses)) {
        const r = clone(deref(r0));
        if (!isPlainObject(r)) continue;
        content(r.content, respPos);
        if (isPlainObject(r.headers)) for (const [h, hv] of Object.entries(r.headers)) r.headers[h] = param(hv, respPos);
        op.responses[st] = r;
      }
    }
    if (isPlainObject(op.callbacks)) {
      for (const [cn, cb0] of Object.entries(op.callbacks)) {
        const cb = clone(deref(cb0));
        if (!isPlainObject(cb)) continue;
        for (const pi of Object.values(cb)) pathItem(pi, true);
        op.callbacks[cn] = cb;
      }
    }
  };
  const pathItem = (pi: unknown, server: boolean) => {
    if (!isPlainObject(pi)) return;
    if (Array.isArray(pi.parameters)) pi.parameters = pi.parameters.map((p) => param(p, server ? 'response' : 'request'));
    for (const [m, op] of Object.entries(pi)) if (METHODS.has(m) && isPlainObject(op)) operation(op, server);
  };
  for (const pi of Object.values(isPlainObject(doc.paths) ? doc.paths : {})) pathItem(pi, false);
  for (const pi of Object.values(isPlainObject(doc.webhooks) ? doc.webhooks : {})) pathItem(pi, true);
  // component schemas (discriminator mapping targets, exports): flattened and exclusions applied, no position
  const comps = isPlainObject(doc.components) && isPlainObject(doc.components.schemas) ? doc.components.schemas : undefined;
  if (comps && o.components !== false) {
    // only discriminator mapping targets need it (operations are inlined; other components compare as they are)
    const targets = new Set<string>();
    const scan = (v: unknown): void => {
      if (Array.isArray(v)) { v.forEach(scan); return; }
      if (!isPlainObject(v)) return;
      if (isPlainObject(v.discriminator) && isPlainObject(v.discriminator.mapping)) for (const m of Object.values(v.discriminator.mapping)) if (typeof m === 'string') targets.add(decodeURIComponent(m.replace(/^#\/components\/schemas\//, '')));
      for (const x of Object.values(v)) scan(x);
    };
    scan(input);
    for (const [n, v] of Object.entries(comps)) {
      if (!targets.has(n)) continue;
      let r = filterSchema(flat(v), undefined, nopts);
      if (o.sortProperties) r = sortProps(r);
      if (o.stripMarkers) r = stripEntityMarkers(r);
      comps[n] = r;
    }
  }
  return { doc, issues, kept };
}

/** Normalized document of a tree: the generator bundle (`allOf` kept, so views are intersected by `normalizeDoc`). */
export async function normalizedTreeDoc(tree: Tree, o: NormalizedDocOptions = {}): Promise<NormalizedDoc & { findings: string[] }> {
  const r = await bundleTree(tree, { allof: 'keep', skipCheck: true, views: 'off' });
  if (!r.doc) throw new Error(`bundle blocked: ${r.findings.map((f) => f.rule).join(', ')}`);
  return { ...normalizeDoc(r.doc, o), findings: r.findings.filter((f) => f.level === 'E').map((f) => f.rule) };
}
