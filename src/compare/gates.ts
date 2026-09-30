/**
 * Equality gates (DD §6.8.3; HLD §3.2 step 10, §5.1 gate modes). Track A2.
 *
 * Modes implemented here: `preserve`, `planned`, `additive`. `resolution` and `sync` are built by other tracks on top of
 * `buildModel`, `compareModels`, `firstDifference` and `diffModels` (classify.ts).
 */
import { canonicalJson, codePointCompare, getAt, isPlainObject, parsePointer } from '../util/canon.ts';
import type { OriginIndex } from '../assemble/assemble.ts';
import { appendPointer, buildModel, normalizeRoute, pairScc, routeKey, webhookKey, type FullModel, type MNode, type SccRef } from './model.ts';
import type { DiffLoc, GateDifference, GateInput, GateMode, GateResult, PlannedChange } from './types.ts';

// ---------------------------------------------------------------------------------------------------------------------
// first difference

export interface PointerPair { before: string; after: string }

/**
 * Descend two model DAGs in parallel along children with different hashes; return the first differing source pointer on
 * each side (DD §6.8.2 step 4). For a child present on one side only, the other side reports its parent node. Inside
 * reference cycles, members are paired by definition pointer and `$cycle` leaves are equal when they target paired
 * members, so a renumbering of the canonical SCC table is not reported instead of the real change.
 */
export function firstDifference(b: MNode, a: MNode, docs: { before?: unknown; after?: unknown } = {}): PointerPair | undefined {
  if (b.hash === a.hash) return undefined;
  return fd({ n: b, p: b.src }, { n: a, p: a.src }, undefined, docs) ?? { before: b.src, after: a.src };
}

interface CycleCtx { b: SccRef; a: SccRef; map: Map<number, number> }
interface At { n: MNode; p: string }

/**
 * Pointer of a child: the path position when the document has a value there that is not a Reference (hash-consed nodes
 * keep the `src` of their first occurrence), otherwise the node's own `src` (dereferenced definition, pushed-down or
 * merged node).
 */
function childAt(doc: unknown, parent: string, key: string | number, n: MNode): At {
  if (doc === undefined) return { n, p: n.src };
  const expected = appendPointer(parent, key);
  let v: unknown;
  try { v = getAt(doc, parsePointer(expected)); } catch { v = undefined; }
  if (v === undefined || (isPlainObject(v) && typeof v.$ref === 'string')) return { n, p: n.src };
  return { n, p: expected };
}

function fd(B: At, A: At, ctx: CycleCtx | undefined, docs: { before?: unknown; after?: unknown }): PointerPair | undefined {
  const b = B.n, a = A.n;
  if (b.hash === a.hash) return undefined;
  const here = { before: B.p, after: A.p };
  if (b.scc && a.scc) {
    const c: CycleCtx = { b: b.scc, a: a.scc, map: pairScc(b.scc, a.scc) };
    const order = [b.scc.index, ...b.scc.members.map((_, i) => i).filter((i) => i !== b.scc!.index)];
    const seen = new Set<number>();
    for (const k of order) {
      const j = k === b.scc.index ? a.scc.index : c.map.get(k);
      const bm = b.scc.members[k]!;
      const own = k === b.scc.index;
      if (j === undefined) return { before: bm.src, after: A.p };
      seen.add(j);
      const am = a.scc.members[j]!;
      const r = fd({ n: bm, p: own ? B.p : bm.src }, { n: am, p: own ? A.p : am.src }, c, docs);
      if (r) return r;
    }
    const extra = a.scc.members.find((_, j) => !seen.has(j));
    return extra ? { before: B.p, after: extra.src } : undefined;
  }
  if (b.t === 'cycle' && a.t === 'cycle') return ctx && ctx.map.get(b.n) === a.n ? undefined : here;
  if (b.t !== a.t) return here;
  if (b.t === 'map' || b.t === 'omap') {
    const ae = (a as typeof b).e;
    if (b.t === 'omap') {
      // protected order: first position whose key differs
      const sameKeys = b.e.length === ae.length && new Set(b.e.map((x) => x[0])).size === new Set([...b.e, ...ae].map((x) => x[0])).size;
      if (sameKeys) {
        for (let i = 0; i < b.e.length; i++) if (b.e[i]![0] !== ae[i]![0]) return { before: appendPointer(B.p, b.e[i]![0]), after: appendPointer(A.p, ae[i]![0]) };
      }
    }
    const am = new Map(ae);
    const bm = new Map(b.e);
    for (const [k, bc] of b.e) {
      const ac = am.get(k);
      if (!ac) return { before: k === '$ref' ? appendPointer(B.p, k) : childAt(docs.before, B.p, k, bc).p, after: A.p };
      if (ac.hash === bc.hash) continue;
      const r = fd(childAt(docs.before, B.p, k, bc), childAt(docs.after, A.p, k, ac), ctx, docs);
      if (r) return r;
    }
    for (const [k, ac] of ae) if (!bm.has(k)) return { before: B.p, after: k === '$ref' ? appendPointer(A.p, k) : childAt(docs.after, A.p, k, ac).p };
    return ctx ? undefined : here;
  }
  if (b.t === 'seq' || b.t === 'set') {
    const ai = (a as typeof b).items;
    let bi = b.items, aj = ai;
    if (b.t === 'set') {
      const ah = new Set(ai.map((x) => x.hash));
      const bh = new Set(b.items.map((x) => x.hash));
      bi = b.items.filter((x) => !ah.has(x.hash));
      aj = ai.filter((x) => !bh.has(x.hash));
    }
    const at = (doc: unknown, parent: At, i: number, n: MNode): At => (b.t === 'seq' ? childAt(doc, parent.p, i, n) : { n, p: n.src });
    for (let i = 0; i < Math.max(bi.length, aj.length); i++) {
      const bc = bi[i];
      const ac = aj[i];
      if (!bc) return { before: B.p, after: at(docs.after, A, i, ac!).p };
      if (!ac) return { before: at(docs.before, B, i, bc).p, after: A.p };
      const r = fd(at(docs.before, B, i, bc), at(docs.after, A, i, ac), ctx, docs);
      if (r) return r;
    }
    return ctx ? undefined : here;
  }
  return here;
}

function locate(pointer: string, origins: OriginIndex | undefined, lineOf: ((f: string, p: string) => number | undefined) | undefined): DiffLoc {
  const o = origins?.lookup(pointer);
  if (!o) return { pointer };
  const line = lineOf?.(o.file, o.pointer);
  return { pointer, file: o.file, filePointer: o.pointer, ...(line !== undefined ? { line } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------------
// planned changes

const PLANNED_TYPES: Record<GateMode, Set<PlannedChange['type']>> = {
  preserve: new Set(),
  planned: new Set(['relocation', 'copy', 'rename', 'promotion', 'extraction', 'generated-operation-id', 'upgrade', 'removal', 'placement-migration', 'ordering', 'link-operation-ref']),
  additive: new Set(['new-operation', 'relocation', 'ordering']),
  resolution: new Set(),
  sync: new Set(['relocation', 'copy', 'rename', 'promotion', 'extraction', 'generated-operation-id', 'upgrade', 'removal', 'placement-migration', 'ordering', 'new-operation', 'link-operation-ref']),
};

function pluralKind(k: string): string {
  const m: Record<string, string> = { schema: 'schemas', parameter: 'parameters', requestBody: 'requestBodies', response: 'responses', header: 'headers', example: 'examples', link: 'links', callback: 'callbacks', pathItem: 'pathItems', securityScheme: 'securitySchemes', scheme: 'securitySchemes' };
  return m[k] ?? k;
}

/**
 * Inline `components/pathItems` references into each path as separate copies, and drop the inlined components.
 * The model resolves Path Item `$ref`s into their uses anyway (and the tree has no `components/pathItems`, HLD §2.6);
 * inlining lets a route-scoped change (generated-operation-id) apply to one route only (cBridge / TC-E05-22).
 */
function inlinePathItemRefs(d: Record<string, unknown>): void {
  const comps = isPlainObject(d.components) ? d.components : undefined;
  const items = comps && isPlainObject(comps.pathItems) ? comps.pathItems : undefined;
  if (!items) return;
  const inlined = new Set<string>();
  for (const kind of ['paths', 'webhooks'] as const) {
    const c = d[kind];
    if (!isPlainObject(c)) continue;
    for (const [p, pi] of Object.entries(c)) {
      if (!isPlainObject(pi) || typeof pi.$ref !== 'string' || !pi.$ref.startsWith('#/components/pathItems/')) continue;
      const name = decodeURIComponent(pi.$ref.slice('#/components/pathItems/'.length)).replace(/~1/g, '/').replace(/~0/g, '~');
      const target = items[name];
      if (!isPlainObject(target)) continue;
      const { $ref: _r, ...siblings } = pi;
      c[p] = { ...structuredClone(target), ...siblings };
      inlined.add(name);
    }
  }
  const rest = JSON.stringify({ ...d, components: { ...comps, pathItems: undefined } });
  for (const name of inlined) if (!rest.includes(`"#/components/pathItems/${name}"`)) delete items[name];
  if (Object.keys(items).length === 0) delete comps!.pathItems;
}

/** Document-level application for changes that are visible in the model (operationIds, scheme names). */
function applyToDoc(doc: Record<string, unknown>, planned: PlannedChange[]): Record<string, unknown> {
  const needs = planned.some((p) => p.type === 'generated-operation-id' || (p.type === 'rename' && (p.kind === 'operation' || p.kind === 'scheme')));
  if (!needs) return doc;
  const d = structuredClone(doc);
  if (planned.some((p) => p.type === 'generated-operation-id')) inlinePathItemRefs(d);
  const ops = (): { key: string; op: Record<string, unknown> }[] => {
    const out: { key: string; op: Record<string, unknown> }[] = [];
    for (const kind of ['paths', 'webhooks'] as const) {
      const c = d[kind];
      if (!isPlainObject(c)) continue;
      for (const [p, pi] of Object.entries(c)) {
        if (!isPlainObject(pi)) continue;
        for (const [m, op] of Object.entries(pi)) if (isPlainObject(op) && /^(get|put|post|delete|options|head|patch|trace)$/.test(m)) out.push({ key: kind === 'paths' ? routeKey(m, p) : webhookKey(m, p), op });
      }
    }
    return out;
  };
  const walk = (v: unknown, f: (o: Record<string, unknown>, parentKey: string | undefined) => void, pk?: string): void => {
    if (Array.isArray(v)) v.forEach((x) => walk(x, f, pk));
    else if (isPlainObject(v)) { f(v, pk); for (const [k, c] of Object.entries(v)) walk(c, f, k); }
  };
  for (const p of planned) {
    if (p.type === 'generated-operation-id') {
      const key = normalizeRoute(p.route);
      for (const o of ops()) if (o.key === key) o.op.operationId = p.operationId;
    } else if (p.type === 'rename' && p.kind === 'operation') {
      const ren = (o: Record<string, unknown>, pk: string | undefined) => { if (o.operationId === p.from && pk !== 'value' && pk !== 'example') o.operationId = p.to; };
      walk(d.paths, ren);
      walk(d.webhooks, ren);
      walk(d.components, ren);
    } else if (p.type === 'rename' && p.kind === 'scheme') {
      const comps = d.components;
      if (isPlainObject(comps) && isPlainObject(comps.securitySchemes) && p.from in comps.securitySchemes) {
        const ss = comps.securitySchemes;
        comps.securitySchemes = Object.fromEntries(Object.entries(ss).map(([k, v]) => [k === p.from ? p.to : k, v]));
      }
      const renameReqs = (list: unknown) => {
        if (!Array.isArray(list)) return;
        list.forEach((r, i) => { if (isPlainObject(r) && p.from in r) list[i] = Object.fromEntries(Object.entries(r).map(([k, v]) => [k === p.from ? p.to : k, v])); });
      };
      renameReqs(d.security);
      walk(d.paths, (o) => renameReqs(o.security));
      walk(d.webhooks, (o) => renameReqs(o.security));
    }
  }
  return d;
}

interface Facts { schemas: Set<string>; schemes: Set<string>; exports: Map<string, string> }

/** Fact-level application (DD §6.8.3 table). Returns problems for planned changes that do not apply. */
function applyToFacts(m: FullModel, planned: PlannedChange[], diffs: GateDifference[]): Facts {
  const f: Facts = { schemas: new Set(m.names.schemas), schemes: new Set(m.names.securitySchemes), exports: new Map([...m.exports].map(([k, v]) => [k, v.hash])) };
  const notApplied = (p: PlannedChange, why: string) => diffs.push({ kind: 'names', key: p.type, detail: { plannedChange: p, problem: why } });
  const renameSchema = (from: string, to: string, p: PlannedChange) => {
    if (!f.schemas.delete(from)) { notApplied(p, `schema ${from} not in the name inventory`); return; }
    f.schemas.add(to);
    const e = f.exports.get(`schemas/${from}`);
    if (e !== undefined) { f.exports.delete(`schemas/${from}`); f.exports.set(`schemas/${to}`, e); }
  };
  for (const p of planned) {
    switch (p.type) {
      case 'copy':
        if (!f.schemas.delete(p.component)) notApplied(p, `schema ${p.component} not in the name inventory`);
        for (const c of p.copies) f.schemas.add(c.name);
        break;
      case 'rename':
        if (p.kind === 'schema') renameSchema(p.from, p.to, p);
        else if (p.kind === 'scheme') { f.schemes.delete(p.from); f.schemes.add(p.to); }
        break;
      case 'promotion': case 'extraction':
        f.schemas.add(p.name);
        break;
      case 'removal': {
        const kind = pluralKind(p.componentKind);
        if (kind === 'schemas') f.schemas.delete(p.component);
        if (kind === 'securitySchemes') f.schemes.delete(p.component);
        if (!f.exports.delete(`${kind}/${p.component}`) && kind !== 'securitySchemes') notApplied(p, `${kind}/${p.component} is not an unused component`);
        break;
      }
      case 'placement-migration':
        for (const r of p.renames) renameSchema(r.from, r.to, p);
        for (const a of p.added) f.schemas.add(a);
        for (const r of p.removed) f.schemas.delete(r);
        break;
      case 'new-operation':
        for (const n of p.names) f.schemas.add(n);
        break;
      default:
        break;
    }
  }
  return f;
}

// ---------------------------------------------------------------------------------------------------------------------
// comparison

export interface CompareOptions {
  /** source documents, for exact first-difference pointers through hash-consed nodes */
  beforeDoc?: unknown;
  afterDoc?: unknown;
  beforeOrigins?: OriginIndex;
  afterOrigins?: OriginIndex;
  beforeLineOf?: (file: string, pointer: string) => number | undefined;
  afterLineOf?: (file: string, pointer: string) => number | undefined;
  /** operation keys allowed to exist only after (additive) */
  newOperations?: Set<string>;
  /** planned changes already applied to `before` facts */
  facts?: Facts;
}

function setDiff(b: Iterable<string>, a: Iterable<string>): { missing: string[]; extra: string[] } {
  const bs = new Set(b);
  const as = new Set(a);
  return { missing: [...bs].filter((x) => !as.has(x)).sort(codePointCompare), extra: [...as].filter((x) => !bs.has(x)).sort(codePointCompare) };
}

/** Compare two models (after planned changes were applied to the before side) and run the independent checks. */
export function compareModels(before: FullModel, after: FullModel, o: CompareOptions = {}): GateDifference[] {
  const out: GateDifference[] = [];
  const pair = (kind: GateDifference['kind'], key: string, b: MNode, a: MNode) => {
    const d = firstDifference(b, a, { before: o.beforeDoc, after: o.afterDoc });
    if (!d) return;
    out.push({ kind, key, before: locate(d.before, o.beforeOrigins, o.beforeLineOf), after: locate(d.after, o.afterOrigins, o.afterLineOf) });
  };
  const newOps = o.newOperations ?? new Set<string>();
  // operations
  const keys = [...new Set([...before.operations.keys(), ...after.operations.keys()])].sort(codePointCompare);
  for (const k of keys) {
    const b = before.operations.get(k);
    const a = after.operations.get(k);
    if (b && a) { if (b.hash !== a.hash) pair('operation', k, b.node as MNode, a.node as MNode); }
    else if (b) out.push({ kind: 'operation', key: k, before: locate((b.node as MNode).src, o.beforeOrigins, o.beforeLineOf), detail: 'operation missing after' });
    else if (a && !newOps.has(k)) out.push({ kind: 'operation', key: k, after: locate((a.node as MNode).src, o.afterOrigins, o.afterLineOf), detail: 'operation added' });
  }
  // root
  if (before.root.hash !== after.root.hash) pair('root', 'root', before.root.node as MNode, after.root.node as MNode);
  // security scheme definitions
  for (const n of [...new Set([...before.schemes.keys(), ...after.schemes.keys()])].sort(codePointCompare)) {
    const b = before.schemes.get(n);
    const a = after.schemes.get(n);
    if (b && a && b.hash !== a.hash) pair('root', `securitySchemes/${n}`, b.node as MNode, a.node as MNode);
  }
  // exports (unreferenced schemas, unused components)
  const bex = o.facts?.exports ?? new Map([...before.exports].map(([k, v]) => [k, v.hash]));
  for (const k of [...new Set([...bex.keys(), ...after.exports.keys()])].sort(codePointCompare)) {
    const bh = bex.get(k);
    const a = after.exports.get(k);
    if (bh === undefined || !a) {
      // a schema that becomes (un)referenced is covered by the name inventory; only unused non-schema components need
      // an explicit planned removal
      if (k.startsWith('schemas/')) continue;
      out.push({ kind: 'names', key: `exports/${k}`, detail: bh === undefined ? 'unused component added' : 'unused component missing after' });
      continue;
    }
    if (bh !== a.hash) {
      const bNode = [...before.exports.values()].find((x) => x.hash === bh)?.node as MNode | undefined;
      if (bNode) pair('root', `exports/${k}`, bNode, a.node as MNode);
      else out.push({ kind: 'root', key: `exports/${k}` });
    }
  }
  // names
  const ns = setDiff(o.facts?.schemas ?? before.names.schemas, after.names.schemas);
  if (ns.missing.length || ns.extra.length) out.push({ kind: 'names', key: 'schemas', detail: ns });
  const nss = setDiff(o.facts?.schemes ?? before.names.securitySchemes, after.names.securitySchemes);
  if (nss.missing.length || nss.extra.length) out.push({ kind: 'names', key: 'securitySchemes', detail: nss });
  // discriminator facts (wire values → selected structure)
  const dstr = (m: FullModel) => m.discriminators.map((d) => canonicalJson(d));
  const dd = setDiff(dstr(before), dstr(after));
  if (newOps.size) dd.extra = [];
  if (dd.missing.length || dd.extra.length) out.push({ kind: 'discriminator', detail: { missing: dd.missing.map((x) => JSON.parse(x)), extra: dd.extra.map((x) => JSON.parse(x)) } });
  // security facts
  const sb = new Map(before.security.map((s) => [s.scope, s.requirements.join(' | ')]));
  const sa = new Map(after.security.map((s) => [s.scope, s.requirements.join(' | ')]));
  for (const k of [...new Set([...sb.keys(), ...sa.keys()])].sort(codePointCompare)) {
    if (!sb.has(k) && newOps.has(k)) continue;
    if (sb.get(k) !== sa.get(k)) out.push({ kind: 'security', key: k, detail: { before: sb.get(k), after: sa.get(k) } });
  }
  // example values (byte-equal canonical JSON)
  for (const k of [...new Set([...before.examples.keys(), ...after.examples.keys()])].sort(codePointCompare)) {
    const b = before.examples.get(k);
    const a = after.examples.get(k);
    if (b === undefined && newOps.has(k.slice(0, k.indexOf('|')))) continue;
    if (b !== a) out.push({ kind: 'example', key: k, detail: { before: b, after: a } });
  }
  return out;
}

/** Run a gate (HLD §5.1). */
export function runGate(input: GateInput): GateResult {
  const t0 = performance.now();
  const mode = input.mode;
  const planned = input.planned ?? [];
  const differences: GateDifference[] = [];
  if (mode === 'resolution' || mode === 'sync') throw new Error(`gate mode ${mode} is implemented by its own module on top of compareModels`);
  const allowed = PLANNED_TYPES[mode];
  for (const p of planned) if (!allowed.has(p.type)) differences.push({ kind: 'unplanned-change-type', key: p.type, detail: { mode, plannedChange: p } });
  const effPlanned = planned.filter((p) => allowed.has(p.type));
  const beforeDoc = applyToDoc(input.before, effPlanned);
  const stages: Record<string, number> = {};
  let ts = performance.now();
  const before = buildModel(beforeDoc, input.beforeOrigins ? { origins: input.beforeOrigins } : {});
  stages.beforeModel = Math.round(performance.now() - ts); ts = performance.now();
  const after = buildModel(input.after, input.afterOrigins ? { origins: input.afterOrigins } : {});
  stages.afterModel = Math.round(performance.now() - ts); ts = performance.now();
  const facts = applyToFacts(before, effPlanned, differences);
  let newOperations: Set<string> | undefined;
  if (mode === 'additive') {
    newOperations = new Set([...after.operations.keys()].filter((k) => !before.operations.has(k)));
    const declared = effPlanned.filter((p): p is Extract<PlannedChange, { type: 'new-operation' }> => p.type === 'new-operation');
    if (declared.length) {
      const want = new Set(declared.map((p) => normalizeRoute(p.route)));
      for (const k of newOperations) if (!want.has(k)) differences.push({ kind: 'operation', key: k, detail: 'new operation not declared' });
      for (const k of want) if (!newOperations.has(k)) differences.push({ kind: 'operation', key: k, detail: 'declared new operation missing' });
    }
    // the name inventory may grow by exactly the new operations' closure
    const closure = new Set<string>();
    for (const k of newOperations) for (const n of after.closures.get(k) ?? []) closure.add(n);
    for (const n of after.names.schemas) if (!facts.schemas.has(n) && closure.has(n)) facts.schemas.add(n);
  }
  differences.push(...compareModels(before, after, {
    ...(input.beforeOrigins ? { beforeOrigins: input.beforeOrigins } : {}),
    ...(input.afterOrigins ? { afterOrigins: input.afterOrigins } : {}),
    ...(input.beforeLineOf ? { beforeLineOf: input.beforeLineOf } : {}),
    ...(input.afterLineOf ? { afterLineOf: input.afterLineOf } : {}),
    ...(newOperations ? { newOperations } : {}),
    beforeDoc,
    afterDoc: input.after,
    facts,
  }));
  // name unmergeable $ref siblings that lie on a reported difference, so the DD gap is visible as its own kind
  const touched = (p: string | undefined, c: string) => p !== undefined && (p === c || p.startsWith(c + '/') || c.startsWith(p + '/'));
  const conflicts = new Map<string, { side: 'before' | 'after'; pointer: string; keyword: string }>();
  for (const d of differences) {
    for (const [side, m, loc] of [['before', before, d.before], ['after', after, d.after]] as const) {
      for (const c of m.refSiblingConflicts) if (touched(loc?.pointer, c.pointer)) conflicts.set(`${side}|${c.pointer}|${c.keyword}`, { side, ...c });
    }
  }
  for (const c of conflicts.values()) {
    const loc = locate(c.pointer, c.side === 'before' ? input.beforeOrigins : input.afterOrigins, c.side === 'before' ? input.beforeLineOf : input.afterLineOf);
    differences.push({ kind: 'ref-sibling-conflict', key: c.keyword, [c.side]: loc, detail: `$ref sibling '${c.keyword}' overlaps the target's keyword and has no single-keyword intersection; the DD must define the derived schema for it` });
  }
  stages.compare = Math.round(performance.now() - ts);
  return { ok: differences.length === 0, mode, differences, ms: performance.now() - t0, applied: effPlanned, stages };
}

/** Value at a pointer of a document (helper for reports). */
export function valueAt(doc: unknown, pointer: string): unknown {
  return getAt(doc, parsePointer(pointer));
}

export { appendPointer };
