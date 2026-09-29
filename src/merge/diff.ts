/**
 * Two-way structural diff by identity paths, similarity and edit pairing (DD §6.13.9, §6.14.4).
 * `diffValues` is shared with review (Track D) and the linked-pair check.
 */
import { canonicalJson, isPlainObject } from '../util/canon.ts';
import type { NodeKind } from '../oas/context.ts';
import { childDesc, elemDesc, elementIds, Hasher, je, jk, kindOf, rootDesc, type Desc } from './model.ts';

export const PAIRING_THRESHOLD = 0.6;

function leaves(v: unknown, prefix: string, out: Set<string>): void {
  if (Array.isArray(v)) {
    if (v.length === 0) out.add(`${prefix}=[]`);
    v.forEach((x, i) => leaves(x, `${prefix}/${i}`, out));
  } else if (isPlainObject(v)) {
    const ks = Object.keys(v);
    if (ks.length === 0) out.add(`${prefix}={}`);
    for (const k of ks) leaves(v[k], `${prefix}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`, out);
  } else out.add(`${prefix}=${canonicalJson(v)}`);
}

/** sim(a, b) = |L(a) ∩ L(b)| / |L(a) ∪ L(b)| over (leaf path, canonical value) pairs. */
export function sim(a: unknown, b: unknown): number {
  const la = new Set<string>();
  const lb = new Set<string>();
  leaves(a, '', la);
  leaves(b, '', lb);
  let inter = 0;
  for (const x of la) if (lb.has(x)) inter++;
  const union = la.size + lb.size - inter;
  return union === 0 ? 1 : inter / union;
}

export interface Pairing { baseIndex: number; sideIndex: number; baseId: string; sideId: string; score: number }

/**
 * Edit pairing for one side of an array (DD §6.14.4). Unmatched base elements and unmatched side elements are paired
 * when they agree on the kind's fixed fields (protected sequence: same gap between matched neighbours; keyed array:
 * same `in`) and sim ≥ 0.6; greedy by descending score, then ascending base index.
 */
export function pairElements(kind: NodeKind, idsB: string[], b: unknown[], idsS: string[], s: unknown[]): Pairing[] {
  const setB = new Set(idsB);
  const setS = new Set(idsS);
  const R = idsB.map((id, i) => i).filter((i) => !setS.has(idsB[i]!));
  const A = idsS.map((id, i) => i).filter((i) => !setB.has(idsS[i]!));
  if (!R.length || !A.length) return [];
  const gap = (ids: string[], other: Set<string>, i: number): string => {
    let prev = '^';
    for (let j = i - 1; j >= 0; j--) if (other.has(ids[j]!)) { prev = ids[j]!; break; }
    let next = '$';
    for (let j = i + 1; j < ids.length; j++) if (other.has(ids[j]!)) { next = ids[j]!; break; }
    return `${prev}\u0000${next}`;
  };
  const cands: Pairing[] = [];
  for (const r of R) {
    for (const a of A) {
      const bv = b[r];
      const sv = s[a];
      if (kind === 'keyed-array') {
        if (!isPlainObject(bv) || !isPlainObject(sv) || bv.in === undefined || bv.in !== sv.in) continue;
      } else if (kind === 'protected-sequence') {
        if (gap(idsB, setS, r) !== gap(idsS, setB, a)) continue;
      } else continue;
      const score = sim(bv, sv);
      if (score >= PAIRING_THRESHOLD) cands.push({ baseIndex: r, sideIndex: a, baseId: idsB[r]!, sideId: idsS[a]!, score });
    }
  }
  cands.sort((x, y) => y.score - x.score || x.baseIndex - y.baseIndex || x.sideIndex - y.sideIndex);
  const usedR = new Set<number>();
  const usedA = new Set<number>();
  const out: Pairing[] = [];
  for (const c of cands) {
    if (usedR.has(c.baseIndex) || usedA.has(c.sideIndex)) continue;
    usedR.add(c.baseIndex);
    usedA.add(c.sideIndex);
    out.push(c);
  }
  return out;
}

export type DiffAction = 'add' | 'remove' | 'replace' | 'reorder' | 'paired';

export interface ValueChange {
  identityPath: string;
  action: DiffAction;
  before?: unknown;
  after?: unknown;
  /** node kind of the changed node ('opaque' when the kinds differ between before and after) */
  kind: NodeKind | 'root';
  /** OpenAPI context of the node and of its parent */
  ctx: string;
  parentCtx: string;
  /** for 'paired': the identity the element has after the change */
  pairedId?: string;
}

/**
 * Two-way diff by identity paths. Leaves are reported at the smallest changed node: map entries and array elements
 * that were added or removed, scalars/opaque values/text replaced, set members added or removed, order changes of
 * protected sequences and ordered maps (`reorder`), and paired element edits (`paired`, followed by the inner changes
 * addressed by the base identity).
 */
export function diffValues(before: unknown, after: unknown, rootCtx: string, hasher: Hasher = new Hasher()): ValueChange[] {
  const out: ValueChange[] = [];
  const eq = hasher.eq;
  const diffAt = (d: Desc, path: string, a: unknown, b: unknown): void => diffNode(d, path, a, b, out, eq, diffAt);
  diffAt(rootDesc(rootCtx), '', before, after);
  return out;
}

type DiffFn = (d: Desc, path: string, a: unknown, b: unknown) => void;

function diffNode(d: Desc, path: string, a: unknown, b: unknown, out: ValueChange[], eq: (x: unknown, y: unknown) => boolean, diffAt: DiffFn): void {
  if (eq(a, b)) return;
  const ka = a === undefined ? undefined : kindOf(d, a);
  const kb = b === undefined ? undefined : kindOf(d, b);
  const k = (kb ?? ka)!;
  const base = { identityPath: path, ctx: k.ctx, parentCtx: d.parentCtx };
  if (a === undefined) { out.push({ ...base, action: 'add', after: b, kind: k.kind }); return; }
  if (b === undefined) { out.push({ ...base, action: 'remove', before: a, kind: k.kind }); return; }
  if (ka!.kind !== kb!.kind || ka!.ctx !== kb!.ctx) { out.push({ ...base, action: 'replace', before: a, after: b, kind: 'opaque' }); return; }
  const ctx = k.ctx;
  switch (k.kind) {
    case 'map':
    case 'ordered-map': {
      const oa = a as Record<string, unknown>;
      const ob = b as Record<string, unknown>;
      const keys = [...new Set([...Object.keys(oa), ...Object.keys(ob)])];
      for (const key of keys) diffAt(childDesc(ctx, key), jk(path, key), oa[key], ob[key]);
      if (k.kind === 'ordered-map') {
        const common = Object.keys(oa).filter((x) => x in ob);
        const cb = Object.keys(ob).filter((x) => x in oa);
        if (common.join('\u0000') !== cb.join('\u0000')) out.push({ ...base, action: 'reorder', before: Object.keys(oa), after: Object.keys(ob), kind: k.kind });
      }
      return;
    }
    case 'set': {
      const sa = new Map((a as unknown[]).map((x) => [canonicalJson(x), x]));
      const sb = new Map((b as unknown[]).map((x) => [canonicalJson(x), x]));
      const ids = elementIds(ctx, d.key, a as unknown[]);
      const idsb = elementIds(ctx, d.key, b as unknown[]);
      (a as unknown[]).forEach((x, i) => { if (!sb.has(canonicalJson(x))) out.push({ identityPath: je(path, ids[i]!), ctx: 'Opaque', parentCtx: ctx, action: 'remove', before: x, kind: 'scalar' }); });
      (b as unknown[]).forEach((x, i) => { if (!sa.has(canonicalJson(x))) out.push({ identityPath: je(path, idsb[i]!), ctx: 'Opaque', parentCtx: ctx, action: 'add', after: x, kind: 'scalar' }); });
      return;
    }
    case 'keyed-array':
    case 'protected-sequence': {
      const aa = a as unknown[];
      const bb = b as unknown[];
      const idsA = elementIds(ctx, d.key, aa);
      const idsB = elementIds(ctx, d.key, bb);
      const pairs = pairElements(k.kind, idsA, aa, idsB, bb);
      const ren = new Map(pairs.map((p) => [p.sideId, p.baseId]));
      for (const p of pairs) out.push({ identityPath: je(path, p.baseId), ctx: kindOf(elemDesc(ctx), aa[p.baseIndex]).ctx, parentCtx: ctx, action: 'paired', before: aa[p.baseIndex], after: bb[p.sideIndex], kind: kindOf(elemDesc(ctx), aa[p.baseIndex]).kind, pairedId: p.sideId });
      const idsB2 = idsB.map((x) => ren.get(x) ?? x);
      const ma = new Map(idsA.map((x, i) => [x, aa[i]]));
      const mb = new Map(idsB2.map((x, i) => [x, bb[i]]));
      for (const id of [...new Set([...idsA, ...idsB2])]) diffAt(elemDesc(ctx), je(path, id), ma.get(id), mb.get(id));
      if (k.kind === 'protected-sequence') {
        const ca = idsA.filter((x) => mb.has(x));
        const cb = idsB2.filter((x) => ma.has(x));
        if (ca.join('\u0000') !== cb.join('\u0000')) out.push({ ...base, action: 'reorder', before: a, after: b, kind: k.kind });
      }
      return;
    }
    default:
      out.push({ ...base, action: 'replace', before: a, after: b, kind: k.kind });
  }
}
