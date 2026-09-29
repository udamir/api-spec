/**
 * Use-context reachability and the placement fixpoint (HLD §3.2 step 6, DD §6.5.3, §6.13.4; M-12, M-27). Track A3.
 *
 * Interpretation recorded for the design (see the E-05 notes): an error model that an operation uses *directly* (inline
 * in `operation.yaml`) in a non-error position — the `207`/batch `oneOf: [Item, Error]` case of HLD §2.3 — stays shared
 * and that operation gets a local copy linked `copy-of` to the shared file, like the body-root use of a simple type.
 * An error model reached in a non-error context *through another component* is not an error model (it is copied), and
 * every error candidate whose closure contains a copied schema is demoted (TC-E05-08).
 */
import { codePointCompare, isPlainObject } from '../util/canon.ts';
import { classifyStatus } from '../oas/context.ts';
import { ENUM_ALLOWED, SCALAR_TYPES, SIMPLE_TYPE_ALLOWED } from '../oas/tables.ts';
import { useClassOf, useContextOf, type UseClass } from '../graph/graph.ts';
import { componentRefName, visitCtx, type Seg } from './walk.ts';
import type { PlannedOperation } from './operations.ts';
import type { SyntheticInfo } from './promote.ts';
import type { Demotion, Obj, PlacementKind, PlacementRecord } from './types.ts';

export interface DirectUse { component: string; cls: UseClass; root: boolean; path: Seg[]; mapping: boolean }

export interface PlacementPlan {
  kind: Map<string, PlacementKind>;
  records: PlacementRecord[];
  demotions: Demotion[];
  exceptionsAdded: { name: string; reason: string; via: string }[];
  iterations: number;
  uses: Map<string, DirectUse[]>;
  edges: Map<string, string[]>;
  reachedBy: Map<string, Set<string>>;
  /** ops whose direct body-root use of a simple type gets a local copy */
  typeRootOps: Map<string, Set<string>>;
  /** ops whose direct non-error use of an error model gets a local copy */
  errorLocalOps: Map<string, Set<string>>;
}

const ERROR = (c: string) => c === 'error' || c === 'callback-error';
const ROOT_RE = /^(callbacks\/[^/]+\/[^/]+\/[^/]+\/)?(requestBody\/content\/[^/]+\/schema|responses\/[^/]+\/content\/[^/]+\/schema)$/;

export function isRootPath(path: Seg[]): boolean {
  return ROOT_RE.test(path.map((p) => String(p).replace(/\//g, '\u0001')).join('/'));
}

/** Use class of a node position in an operation (defaults to `success` outside request/parameter/response). */
export function useClassAt(opId: string, op: Obj, path: Seg[]): UseClass {
  const st = isPlainObject(op.responses) ? classifyStatus(Object.keys(op.responses)) : undefined;
  return useClassOf(useContextOf(opId, path, st, op)) ?? 'success';
}

/** Schema references (and discriminator mapping targets) of a value, with their paths. */
export function schemaRefs(value: unknown, rootCtx: string): { component: string; path: Seg[]; mapping: boolean }[] {
  const out: { component: string; path: Seg[]; mapping: boolean }[] = [];
  visitCtx(value, rootCtx, (node, ctx, path) => {
    if (ctx !== 'Schema' || !isPlainObject(node)) return;
    if (typeof node.$ref === 'string') { const c = componentRefName(node.$ref); if (c !== undefined) out.push({ component: c, path, mapping: false }); }
    const d = node.discriminator;
    if (isPlainObject(d) && isPlainObject(d.mapping)) for (const v of Object.values(d.mapping)) if (typeof v === 'string') { const c = componentRefName(v); if (c !== undefined) out.push({ component: c, path, mapping: true }); }
  });
  return out;
}

// ---- shape predicates (IS-003, IS-010)

export function enumShape(s: unknown): { looks: boolean; ok: boolean; blocking: string[] } {
  if (!isPlainObject(s)) return { looks: false, ok: false, blocking: [] };
  const constMember = (m: unknown) => isPlainObject(m) && 'const' in m && Object.keys(m).every((k) => ['const', 'title', 'description', 'deprecated', '$comment'].includes(k) || k.startsWith('x-'));
  const hasEnum = Array.isArray(s.enum);
  const hasConstOneOf = Array.isArray(s.oneOf) && s.oneOf.length > 0 && s.oneOf.every(constMember);
  const looks = hasEnum || hasConstOneOf;
  if (!looks) return { looks, ok: false, blocking: [] };
  const blocking = Object.keys(s).filter((k) => !ENUM_ALLOWED.has(k) && !k.startsWith('x-enum-'));
  if (hasEnum && !(s.enum as unknown[]).every((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v))) blocking.push('enum');
  if (hasEnum && hasConstOneOf) blocking.push('oneOf');
  if (s.oneOf !== undefined && !hasConstOneOf) blocking.push('oneOf');
  const t = s.type;
  const types = t === undefined ? [] : Array.isArray(t) ? t : [t];
  const scalars = types.filter((x) => x !== 'null');
  if (t !== undefined && (scalars.length !== 1 || !SCALAR_TYPES.has(String(scalars[0])) || types.length > 2)) blocking.push('type');
  if (types.includes('null') && hasEnum && !(s.enum as unknown[]).includes(null)) blocking.push('enum');
  return { looks, ok: blocking.length === 0, blocking: [...new Set(blocking)] };
}

export function simpleTypeShape(s: unknown): { looks: boolean; ok: boolean; blocking: string[] } {
  if (!isPlainObject(s)) return { looks: false, ok: false, blocking: [] };
  const t = s.type;
  const types = t === undefined ? [] : Array.isArray(t) ? t : [t];
  const scalars = types.filter((x) => x !== 'null');
  const looks = scalars.length === 1 && SCALAR_TYPES.has(String(scalars[0])) && types.length <= 2;
  if (!looks) return { looks: false, ok: false, blocking: [] };
  const blocking = Object.keys(s).filter((k) => !SIMPLE_TYPE_ALLOWED.has(k) && !k.startsWith('x-'));
  return { looks, ok: blocking.length === 0, blocking };
}

export interface PlacementInput {
  schemas: Obj;
  operations: PlannedOperation[];
  synthetic: Map<string, SyntheticInfo>;
  localTypes: string[];
  keepShared: string[];
}

export function place(inp: PlacementInput): PlacementPlan {
  const names = Object.keys(inp.schemas).sort(codePointCompare);
  const edges = new Map<string, string[]>();
  for (const n of names) edges.set(n, [...new Set(schemaRefs(inp.schemas[n], 'Schema').map((r) => r.component))].filter((c) => c in inp.schemas).sort(codePointCompare));
  const uses = new Map<string, DirectUse[]>();
  for (const op of inp.operations) {
    const list: DirectUse[] = [];
    for (const r of schemaRefs(op.value, 'Operation')) {
      if (!(r.component in inp.schemas)) continue;
      list.push({ component: r.component, cls: useClassAt(op.operationId, op.value, r.path), root: !r.mapping && isRootPath(r.path), path: r.path, mapping: r.mapping });
    }
    uses.set(op.operationId, list);
  }
  // naive reach (all edges) and use classes
  const reachedBy = new Map<string, Set<string>>();
  const naiveCls = new Map<string, Set<string>>();
  const nonRootUse = new Set<string>();
  for (const [opId, list] of uses) {
    for (const u of list) {
      if (!u.root) nonRootUse.add(u.component);
      const stack: [string, string][] = [[u.component, u.cls]];
      const seen = new Set<string>();
      while (stack.length) {
        const [c, cls] = stack.pop()!;
        if (seen.has(c)) continue;
        seen.add(c);
        (reachedBy.get(c) ?? reachedBy.set(c, new Set()).get(c)!).add(opId);
        (naiveCls.get(c) ?? naiveCls.set(c, new Set()).get(c)!).add(cls);
        for (const d of edges.get(c) ?? []) { nonRootUse.add(d); stack.push([d, cls]); }
      }
    }
  }
  const kind = new Map<string, PlacementKind>();
  const records = new Map<string, PlacementRecord>();
  const keep = new Set(inp.keepShared);
  const local = new Set(inp.localTypes);
  for (const n of names) {
    const syn = inp.synthetic.get(n);
    const ops = [...(reachedBy.get(n) ?? [])].sort(codePointCompare);
    const rec: PlacementRecord = { component: n, kind: 'copies', operations: ops };
    records.set(n, rec);
    const es = enumShape(inp.schemas[n]);
    const ts = simpleTypeShape(inp.schemas[n]);
    let k: PlacementKind;
    if (keep.has(n)) k = 'exception';
    else if (ops.length === 0) k = 'export';
    else if (syn) { k = syn.kind === 'op-inline' ? 'copies' : [...(naiveCls.get(n) ?? [])].some((c) => !ERROR(c)) ? 'copies' : 'error'; if (es.ok || ts.ok) rec.reason = 'promoted pointer target stays local'; }
    else if (es.looks && es.ok && !local.has(n)) k = 'enum';
    else if (!es.looks && ts.ok && !local.has(n) && nonRootUse.has(n)) k = 'type';
    else if ([...(naiveCls.get(n) ?? [])].some(ERROR)) k = 'error';
    else k = 'copies';
    if ((es.ok || ts.ok) && local.has(n) && k !== 'exception' && k !== 'export') rec.reason = 'split.localTypes';
    if (k === 'copies' && es.looks && !es.ok) { rec.reason = 'not an enum shape (IS-003)'; rec.blocking = es.blocking; }
    else if (k === 'copies' && !es.looks && ts.looks && !ts.ok) { rec.reason = 'not a simple-type shape (IS-010)'; rec.blocking = ts.blocking; }
    else if (k === 'copies' && ts.ok && !nonRootUse.has(n) && !local.has(n)) rec.reason = 'simple type used only as a body root';
    kind.set(n, k);
  }
  // ---- fixpoint
  const demotions: Demotion[] = [];
  const exceptionsAdded: { name: string; reason: string; via: string }[] = [];
  let iterations = 0;
  let changed = true;
  const errorLocalOps = new Map<string, Set<string>>();
  while (changed) {
    changed = false;
    iterations++;
    if (iterations > names.length + 2) throw new Error(`placement fixpoint did not terminate after ${iterations} iterations`);
    // contexts under the current placement
    const arrivals = new Map<string, { cls: string; op: string; via?: string }[]>();
    errorLocalOps.clear();
    for (const [opId, list] of uses) {
      const seen = new Set<string>();
      const stack: { c: string; cls: string; via?: string }[] = [];
      for (const u of list) {
        if (kind.get(u.component) === 'error' && !ERROR(u.cls)) {
          (errorLocalOps.get(u.component) ?? errorLocalOps.set(u.component, new Set()).get(u.component)!).add(opId);
          continue;
        }
        stack.push({ c: u.component, cls: u.cls });
      }
      while (stack.length) {
        const { c, cls, via } = stack.pop()!;
        const key = `${c}\0${cls}`;
        const a = arrivals.get(c) ?? arrivals.set(c, []).get(c)!;
        if (a.length < 64 || !a.some((x) => x.cls === cls)) a.push({ cls, op: opId, ...(via ? { via } : {}) });
        if (seen.has(key)) continue;
        seen.add(key);
        const k = kind.get(c);
        if (k === 'enum' || k === 'type') continue;
        for (const d of edges.get(c) ?? []) stack.push({ c: d, cls, via: c });
      }
    }
    for (const n of names) {
      const k = kind.get(n);
      if (k === 'error') {
        const bad = (arrivals.get(n) ?? []).find((a) => !ERROR(a.cls));
        if (bad) {
          kind.set(n, 'copies');
          demotions.push({ component: n, from: 'error', to: 'copies', reason: 'used-outside-errors', cause: { operationId: bad.op, useClass: bad.cls, ...(bad.via ? { via: bad.via } : {}) }, iteration: iterations });
          changed = true;
          continue;
        }
        const member = (edges.get(n) ?? []).find((d) => kind.get(d) === 'copies' || kind.get(d) === 'exception' || kind.get(d) === 'export');
        if (member) {
          kind.set(n, 'copies');
          demotions.push({ component: n, from: 'error', to: 'copies', reason: kind.get(member) === 'exception' ? 'references-exception' : 'references-local', cause: { member }, iteration: iterations });
          changed = true;
        }
      } else if (k === 'exception') {
        for (const d of edges.get(n) ?? []) {
          const dk = kind.get(d);
          if (dk === 'copies' || dk === 'export') {
            kind.set(d, 'exception');
            exceptionsAdded.push({ name: d, reason: 'migration', via: n });
            changed = true;
          }
        }
      }
    }
  }
  // type root uses and final records
  const typeRootOps = new Map<string, Set<string>>();
  for (const [opId, list] of uses) for (const u of list) if (u.root && kind.get(u.component) === 'type') (typeRootOps.get(u.component) ?? typeRootOps.set(u.component, new Set()).get(u.component)!).add(opId);
  for (const n of names) {
    const rec = records.get(n)!;
    rec.kind = kind.get(n)!;
    const lc = [...(typeRootOps.get(n) ?? []), ...(errorLocalOps.get(n) ?? [])];
    if (lc.length) rec.localCopies = [...new Set(lc)].sort(codePointCompare);
  }
  return { kind, records: names.map((n) => records.get(n)!), demotions, exceptionsAdded, iterations, uses, edges, reachedBy, typeRootOps, errorLocalOps };
}
