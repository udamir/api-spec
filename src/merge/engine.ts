/**
 * Semantic three-way merge engine (DD §6.14.3–§6.14.6, HLD §6.3).
 *
 * The engine is policy-parametric: every conflict is decided by a `decide` callback (default: the policy side).
 * Running it with policy `current`, `base` and `incoming` gives the three variants that the renderer (§6.14.7)
 * places between markers; policy `inner` is the criss-cross inner driver (§6.14.8); resolutions of
 * `merge resolve` are decisions for individual conflicts (§6.14.9).
 */
import { diff3Merge } from 'node-diff3';
import { canonicalJson, isPlainObject, sha256 } from '../util/canon.ts';
import { elementId, joinElement, joinKey, rootContextForKind, type NodeKind } from '../oas/context.ts';
import { orderValue } from '../normalize/order.ts';
import { canonicalLinks, type LinkKind } from '../yaml/header.ts';
import { findConflictMarkers } from '../yaml/parse.ts';
import type { TreeFileKind } from '../layout/tree.ts';
import { classifyConflictSides, directionOfPath } from './classify.ts';
import {
  childDesc, collectPaths, COMMENT_SLOTS, elemDesc, elementIds, eq, getByIdPath, Hasher, je, jk, kindOf, readSide, renderCanonical, rootDesc, splitIdPath,
  type CommentSlot, type Comments, type Desc, type HeaderData, type SideDoc,
} from './model.ts';
import { diffValues, pairElements, type ValueChange } from './diff.ts';
import { renderConflicts, renderConflictsFast } from './render.ts';
import { fastParse } from './fastyaml.ts';
import { fastEmit } from './fastemit.ts';
import { serializeValue } from '../yaml/serialize.ts';
import { splitHeader } from '../yaml/header.ts';
import type { Conflict, MergeEvent, MgRule, Side, Take } from './types.ts';

export { diffValues, type ValueChange } from './diff.ts';

export type Policy = 'current' | 'incoming' | 'base' | 'inner';
export type Decision = { take: Take } | { value: unknown };

export interface RawConflict {
  rule: MgRule;
  identityPath: string;
  values: Partial<Record<Side, unknown>>;
  /** node kind of the conflicting node */
  nodeKind?: NodeKind | 'comment' | 'header';
  anchor?: string;
  nodes?: string[];
  detail?: string;
  /** decided by an explicit resolution (not the policy) */
  resolved?: boolean;
  decision?: Decision;
}

export interface RawEvent { kind: 'auto' | 'paired'; rule: 'MG-011'; identityPath: string; values?: Partial<Record<Side, unknown>>; detail: string; side?: 'current' | 'incoming' }

export interface MergeOutcome {
  value: unknown;
  comments: Comments;
  header: HeaderData;
  events: RawEvent[];
  conflicts: RawConflict[];
  /** identity paths changed by each side (two-way diffs against the base) */
  changed: { current: ValueChange[]; incoming: ValueChange[] };
}

export interface EngineOptions {
  policy?: Policy;
  /** explicit decisions keyed by `conflictKey(rule, identityPath)`; others follow the policy */
  resolutions?: Map<string, Decision>;
}

export const conflictKey = (rule: string, identityPath: string): string => `${rule}\u0000${identityPath}`;

/** HLD §6.4: first 12 hex characters of SHA-256 of rule, repository path and identity path. */
export function conflictId(rule: string, file: string, identityPath: string): string {
  return sha256(`${rule}\u0000${file}\u0000${identityPath}`).slice(0, 12);
}

// ---------------------------------------------------------------------------------------------------------------
// text diff3

export function text3(b: string, c: string, i: string): string | undefined {
  const regions = diff3Merge(c.split('\n'), b.split('\n'), i.split('\n'), { excludeFalseConflicts: true });
  const out: string[] = [];
  for (const r of regions) {
    if (r.conflict) return undefined;
    out.push(...(r.ok ?? []));
  }
  return out.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// linked pairs (DD §6.14.6)

interface Linked { conf: RawConflict; container: string; containerCtx: string; forced: Set<string> }

const RULE2_A = new Set(['default', 'const', 'examples']);
const RULE2_B = new Set(['type', 'enum', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'multipleOf', 'pattern', 'format']);

const unescId = (k: string) => k.replace(/~3/g, ']').replace(/~1/g, '/').replace(/~0/g, '~');
const unescKey = (k: string) => k.replace(/~3/g, ']').replace(/~2/g, '[').replace(/~1/g, '/').replace(/~0/g, '~');

interface Touch { rule: 'required-properties' | 'default-constraints' | 'mapping-members' | 'route-parameters'; role: 'A' | 'B'; container: string; forced: string; name?: string }

function touches(ch: ValueChange, isSchema: (p: string) => boolean, rootCtx: string): Touch[] {
  const schemas = { has: isSchema };
  const p = ch.identityPath;
  const out: Touch[] = [];
  let m: RegExpExecArray | null;
  const S = (x: string | undefined) => x ?? '';
  // required ↔ properties
  if ((m = /^(?:(.*)\/)?required\[v:(.*)\]$/.exec(p)) && schemas.has(S(m[1]))) {
    try { const name = JSON.parse(unescId(m[2]!)); if (typeof name === 'string') out.push({ rule: 'required-properties', role: 'A', container: S(m[1]), forced: p, name }); } catch { /* not a string */ }
  } else if ((m = /^(?:(.*)\/)?required$/.exec(p)) && schemas.has(S(m[1])) && (ch.action === 'add' || ch.action === 'remove')) {
    const arr = (ch.action === 'add' ? ch.after : ch.before) as unknown[];
    if (Array.isArray(arr)) for (const x of arr) if (typeof x === 'string') out.push({ rule: 'required-properties', role: 'A', container: S(m[1]), forced: joinElement(p, elementId('Set', x, 0)), name: x });
  }
  if ((m = /^(?:(.*)\/)?properties\/([^/[]+)$/.exec(p)) && schemas.has(S(m[1])) && (ch.action === 'add' || ch.action === 'remove')) {
    out.push({ rule: 'required-properties', role: 'B', container: S(m[1]), forced: p, name: unescKey(m[2]!) });
  } else if ((m = /^(?:(.*)\/)?properties$/.exec(p)) && schemas.has(S(m[1])) && (ch.action === 'add' || ch.action === 'remove')) {
    const obj = (ch.action === 'add' ? ch.after : ch.before) as Record<string, unknown>;
    if (isPlainObject(obj)) for (const k of Object.keys(obj)) out.push({ rule: 'required-properties', role: 'B', container: S(m[1]), forced: joinKey(p, k), name: k });
  }
  // default/examples/const ↔ constraints (keyword level)
  if ((m = /^(?:(.*)\/)?([A-Za-z$]+)(?:\[[^\]]*\])?(?:\/.*)?$/.exec(p))) {
    // find the keyword directly below a schema node
    const segs = p.split('/');
    for (let n = segs.length; n >= 1; n--) {
      const container = segs.slice(0, n - 1).join('/');
      const kwSeg = segs[n - 1]!;
      const kw = kwSeg.replace(/\[.*$/, '');
      if (!schemas.has(container)) continue;
      if (RULE2_A.has(kw)) { out.push({ rule: 'default-constraints', role: 'A', container, forced: joinKey(container, kw) }); break; }
      if (RULE2_B.has(kw)) { out.push({ rule: 'default-constraints', role: 'B', container, forced: joinKey(container, kw) }); break; }
      if (kw === 'discriminator') { out.push({ rule: 'mapping-members', role: 'A', container, forced: joinKey(container, 'discriminator') }); break; }
      if ((kw === 'oneOf' || kw === 'anyOf') && (n === segs.length || (n === segs.length - 1 && segs[segs.length - 1] === '$ref'))) {
        out.push({ rule: 'mapping-members', role: 'B', container, forced: joinKey(container, kw) });
        break;
      }
      break;
    }
  }
  // route ↔ path parameters (operation files)
  if (rootCtx === 'Operation') {
    if (p === 'x-aspec-route') out.push({ rule: 'route-parameters', role: 'A', container: '', forced: p });
    if ((m = /^(parameters\[path:[^\]]*\])(?:\/.*)?$/.exec(p))) out.push({ rule: 'route-parameters', role: 'B', container: '', forced: m[1]! });
  }
  return out;
}

function detectLinked(rootCtx: string, b: unknown, c: unknown, i: unknown, dC: ValueChange[], dI: ValueChange[]): Linked[] {
  const sig = (x: ValueChange) => `${x.identityPath}\u0000${x.action}\u0000${canonicalJson(x.after ?? null)}`;
  const sc = new Set(dC.map(sig));
  const si = new Set(dI.map(sig));
  const onlyC = dC.filter((x) => !si.has(sig(x)));
  const onlyI = dI.filter((x) => !sc.has(sig(x)));
  if (!onlyC.length || !onlyI.length) return [];
  const memo = new Map<string, boolean>();
  const isSchema = (p: string): boolean => {
    let r = memo.get(p);
    if (r === undefined) {
      r = [b, c, i].some((v) => isPlainObject(getByIdPath(v, rootCtx, p)) && ctxAt(v, rootCtx, p) === 'Schema');
      memo.set(p, r);
    }
    return r;
  };
  const tc = onlyC.flatMap((x) => touches(x, isSchema, rootCtx));
  if (!tc.length) return [];
  const ti = onlyI.flatMap((x) => touches(x, isSchema, rootCtx));
  const found = new Map<string, Linked>();
  const add = (x: Touch, y: Touch) => {
    const key = `${x.rule}\u0000${x.container}`;
    let l = found.get(key);
    if (!l) {
      const containerCtx = x.rule === 'route-parameters' ? rootCtx : 'Schema';
      l = {
        container: x.container,
        containerCtx,
        forced: new Set(),
        conf: { rule: 'MG-013', identityPath: x.container, values: {}, nodeKind: 'map', detail: x.rule, anchor: x.container },
      };
      found.set(key, l);
    }
    l.forced.add(x.forced);
    l.forced.add(y.forced);
  };
  for (const x of tc) for (const y of ti) {
    if (x.rule !== y.rule || x.container !== y.container || x.role === y.role) continue;
    if (x.rule === 'required-properties' && x.name !== y.name) continue;
    add(x, y);
  }
  const out = [...found.values()];
  for (const l of out) {
    const vals: Partial<Record<Side, unknown>> = {};
    const vb = getByIdPath(b, rootCtx, l.container);
    const vc = getByIdPath(c, rootCtx, l.container);
    const vi = getByIdPath(i, rootCtx, l.container);
    if (vb !== undefined) vals.base = vb;
    if (vc !== undefined) vals.current = vc;
    if (vi !== undefined) vals.incoming = vi;
    l.conf.values = vals;
    l.conf.nodes = [...l.forced].sort();
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// the merger

class Merger {
  events: RawEvent[] = [];
  conflicts: RawConflict[] = [];
  private decided = new Map<string, Decision>();
  private forced = new Map<string, Linked>();
  private forcedAnc = new Set<string>();
  readonly eq: (a: unknown, b: unknown) => boolean;
  constructor(readonly rootCtx: string, readonly opts: EngineOptions, linked: Linked[], hasher: Hasher) {
    this.eq = hasher.eq;
    for (const l of linked) for (const f of l.forced) {
      this.forced.set(f, l);
      let p = f;
      for (;;) {
        const up = parentOf(p);
        if (up === undefined) break;
        this.forcedAnc.add(up);
        p = up;
      }
    }
  }

  /** Decide a conflict once per run (records it). */
  decide(conf: RawConflict): Decision {
    const key = conflictKey(conf.rule, conf.identityPath);
    const known = this.decided.get(key);
    if (known) return known;
    const r = this.opts.resolutions?.get(key);
    let d: Decision;
    if (r) { d = r; conf.resolved = true; conf.decision = r; }
    else {
      const pol = this.opts.policy ?? 'current';
      if (pol === 'inner') d = { take: conf.rule === 'MG-003' ? 'current' : 'base' };
      else d = { take: pol };
    }
    this.decided.set(key, d);
    this.conflicts.push(conf);
    return d;
  }

  conflict(conf: RawConflict, b: unknown, c: unknown, i: unknown): unknown {
    const d = this.decide(conf);
    if ('value' in d) return d.value;
    switch (d.take) {
      case 'current': return c;
      case 'incoming': return i;
      case 'base': return b;
      case 'both': return bothValue(conf, c, i);
    }
  }

  mergeAt(d: Desc, path: string, b: unknown, c: unknown, i: unknown): unknown {
    const lf = this.forced.get(path);
    if (lf) return this.linkedValue(lf, path, b, c, i);
    const eq = this.eq;
    if (eq(c, i) && eq(c, b)) return c;
    const mustRecurse = this.forcedAnc.has(path) && b !== undefined && c !== undefined && i !== undefined;
    if (!mustRecurse) {
      if (eq(c, i)) return c;
      if (eq(c, b)) return i;
      if (eq(i, b)) return c;
    }
    const vals = (): Partial<Record<Side, unknown>> => ({ ...(b !== undefined ? { base: b } : {}), ...(c !== undefined ? { current: c } : {}), ...(i !== undefined ? { incoming: i } : {}) });
    const anyKind = kindOf(d, (c ?? i ?? b)).kind;
    if (b === undefined) return this.conflict({ rule: 'MG-003', identityPath: path, values: vals(), nodeKind: anyKind }, b, c, i);
    if (c === undefined || i === undefined) return this.conflict({ rule: 'MG-002', identityPath: path, values: vals(), nodeKind: anyKind }, b, c, i);
    const kb = kindOf(d, b);
    const kc = kindOf(d, c);
    const ki = kindOf(d, i);
    if (kb.kind !== kc.kind || kc.kind !== ki.kind || kb.ctx !== kc.ctx || kc.ctx !== ki.ctx) {
      return this.conflict({ rule: 'MG-001', identityPath: path, values: vals(), nodeKind: 'opaque' }, b, c, i);
    }
    const ctx = kc.ctx;
    switch (kc.kind) {
      case 'scalar':
      case 'opaque':
        return this.conflict({ rule: 'MG-001', identityPath: path, values: vals(), nodeKind: kc.kind }, b, c, i);
      case 'text': {
        const t = text3(b as string, c as string, i as string);
        if (t !== undefined) {
          this.events.push({ kind: 'auto', rule: 'MG-011', identityPath: path, detail: 'text-diff3', values: vals() });
          return t;
        }
        return this.conflict({ rule: 'MG-007', identityPath: path, values: vals(), nodeKind: 'text' }, b, c, i);
      }
      case 'map':
      case 'ordered-map':
        return this.mergeMap(ctx, kc.kind, path, b as Record<string, unknown>, c as Record<string, unknown>, i as Record<string, unknown>);
      case 'set':
        return this.mergeSet(ctx, path, b as unknown[], c as unknown[], i as unknown[]);
      case 'keyed-array':
      case 'protected-sequence':
        return this.mergeSeq(d, ctx, kc.kind, path, b as unknown[], c as unknown[], i as unknown[]);
    }
  }

  private linkedValue(l: Linked, path: string, b: unknown, c: unknown, i: unknown): unknown {
    const d = this.decide(l.conf);
    if ('value' in d) {
      const rel = l.container === '' ? path : path.slice(l.container.length + 1);
      return getByIdPath(d.value, l.containerCtx, rel);
    }
    return d.take === 'current' ? c : d.take === 'incoming' ? i : b;
  }

  private mergeMap(ctx: string, kind: NodeKind, path: string, b: Record<string, unknown>, c: Record<string, unknown>, i: Record<string, unknown>): unknown {
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const o of [c, i, b]) for (const k of Object.keys(o)) if (!seen.has(k)) { seen.add(k); keys.push(k); }
    const res = new Map<string, unknown>();
    for (const k of keys) {
      const v = this.mergeAt(childDesc(ctx, k), jk(path, k), b[k], c[k], i[k]);
      if (v !== undefined) res.set(k, v);
    }
    let order = [...res.keys()];
    if (kind === 'ordered-map') {
      const r = this.orderMerge(path, kind, Object.keys(b), Object.keys(c), Object.keys(i), new Set(res.keys()), { b, c, i }, (k) => res.get(k));
      if ('override' in r) return r.override;
      order = r.order;
    }
    const out: Record<string, unknown> = {};
    for (const k of order) out[k] = res.get(k);
    return out;
  }

  private mergeSet(ctx: string, path: string, b: unknown[], c: unknown[], i: unknown[]): unknown[] {
    const mk = (a: unknown[]) => new Map(a.map((x) => [canonicalJson(x), x]));
    const mb = mk(b);
    const mc = mk(c);
    const mi = mk(i);
    const out: unknown[] = [];
    const all = new Map([...mc, ...mi, ...mb]);
    for (const [k, v] of all) {
      const inB = mb.has(k);
      const inC = mc.has(k);
      const inI = mi.has(k);
      const ep = je(path, elementId(ctx, v, 0));
      const lf = this.forced.get(ep);
      let keep: boolean;
      if (lf) keep = this.linkedValue(lf, ep, inB ? v : undefined, inC ? v : undefined, inI ? v : undefined) !== undefined;
      else keep = (inB && inC && inI) || (inC && !inB) || (inI && !inB);
      if (keep) out.push(v);
    }
    return out;
  }

  private mergeSeq(d: Desc, ctx: string, kind: NodeKind, path: string, b: unknown[], c: unknown[], i: unknown[]): unknown {
    const idsB = elementIds(ctx, d.key, b);
    const idsC0 = elementIds(ctx, d.key, c);
    const idsI0 = elementIds(ctx, d.key, i);
    const rename = (ids: string[], side: unknown[], sideName: 'current' | 'incoming') => {
      const pairs = pairElements(kind, idsB, b, ids, side);
      const ren = new Map<string, string>();
      for (const p of pairs) {
        ren.set(p.sideId, p.baseId);
        this.events.push({ kind: 'paired', rule: 'MG-011', identityPath: je(path, p.baseId), detail: `paired ${p.baseId} -> ${p.sideId} (sim ${p.score.toFixed(2)})`, side: sideName, values: { base: b[p.baseIndex], [sideName]: side[p.sideIndex] } });
      }
      return ids.map((x) => ren.get(x) ?? x);
    };
    const idsC = rename(idsC0, c, 'current');
    const idsI = rename(idsI0, i, 'incoming');
    const mb = new Map(idsB.map((x, k) => [x, b[k]]));
    const mc = new Map(idsC.map((x, k) => [x, c[k]]));
    const mi = new Map(idsI.map((x, k) => [x, i[k]]));
    const all = [...new Set([...idsB, ...idsC, ...idsI])];
    const res = new Map<string, unknown>();
    for (const id of all) {
      const v = this.mergeAt(elemDesc(ctx), je(path, id), mb.get(id), mc.get(id), mi.get(id));
      if (v !== undefined) res.set(id, v);
    }
    const r = this.orderMerge(path, kind, idsB, idsC, idsI, new Set(res.keys()), { b, c, i }, (id) => res.get(id));
    if ('override' in r) return r.override;
    return r.order.map((id) => res.get(id));
  }

  /** Order merge: common elements keep the order one side chose; insertions keep their anchors; `current` first at the same anchor (MG-011); conflicting reorders are MG-006. */
  private orderMerge(path: string, kind: NodeKind, oB: string[], oC: string[], oI: string[], final: Set<string>, whole: { b: unknown; c: unknown; i: unknown }, valueOf: (id: string) => unknown): { order: string[] } | { override: unknown } {
    const sB = new Set(oB);
    const sC = new Set(oC);
    const sI = new Set(oI);
    const common = new Set([...final].filter((x) => sB.has(x) && sC.has(x) && sI.has(x)));
    const cb = oB.filter((x) => common.has(x));
    const cc = oC.filter((x) => common.has(x));
    const ci = oI.filter((x) => common.has(x));
    const same = (x: string[], y: string[]) => x.length === y.length && x.every((v, k) => v === y[k]);
    let order: string[];
    if (same(cc, cb)) order = ci;
    else if (same(ci, cb)) order = cc;
    else if (same(cc, ci)) order = cc;
    else if (kind === 'keyed-array') order = cc;
    else {
      const d = this.decide({ rule: 'MG-006', identityPath: path, values: { base: whole.b, current: whole.c, incoming: whole.i }, nodeKind: kind });
      if ('value' in d) return { override: d.value };
      order = d.take === 'incoming' ? ci : d.take === 'base' ? cb : cc;
    }
    const START = '\u0000start';
    const bucket = (list: string[]) => {
      const m = new Map<string, string[]>();
      let anchor = START;
      for (const id of list) {
        if (common.has(id)) { anchor = id; continue; }
        if (!final.has(id)) continue;
        m.set(anchor, [...(m.get(anchor) ?? []), id]);
      }
      return m;
    };
    const bc = bucket(oC);
    const bi = bucket(oI);
    const placed = new Set<string>();
    const out: string[] = [];
    const emit = (anchor: string) => {
      const xs = (bc.get(anchor) ?? []).filter((x) => !placed.has(x));
      xs.forEach((x) => placed.add(x));
      const ys = (bi.get(anchor) ?? []).filter((x) => !placed.has(x));
      ys.forEach((x) => placed.add(x));
      const newC = xs.filter((x) => !sB.has(x));
      const newI = ys.filter((x) => !sB.has(x));
      if (newC.length && newI.length) {
        const pick = (xs: string[]) => kind === 'ordered-map' ? Object.fromEntries(xs.map((x) => [x, valueOf(x)])) : xs.map(valueOf);
        this.events.push({ kind: 'auto', rule: 'MG-011', identityPath: path, detail: 'insertions-at-same-position', values: { current: pick(newC), incoming: pick(newI) } });
      }
      out.push(...xs, ...ys);
    };
    emit(START);
    for (const id of order) { out.push(id); placed.add(id); emit(id); }
    for (const id of oB) if (final.has(id) && !placed.has(id)) { out.push(id); placed.add(id); }
    for (const id of final) if (!placed.has(id)) out.push(id);
    return { order: out };
  }
}

function bothValue(conf: RawConflict, c: unknown, i: unknown): unknown {
  if (conf.rule === 'MG-007' && typeof c === 'string' && typeof i === 'string') return c.endsWith('\n') || c === '' ? c + i : `${c}\n${i}`;
  if (conf.rule === 'MG-003') {
    if (isPlainObject(c) && isPlainObject(i) && !Object.keys(c).some((k) => k in i)) return { ...c, ...i };
    if (Array.isArray(c) && Array.isArray(i)) {
      const seen = new Set(c.map((x) => canonicalJson(x)));
      return [...c, ...i.filter((x) => !seen.has(canonicalJson(x)))];
    }
  }
  throw new InvalidTakeError(conf.rule, 'both');
}

export class InvalidTakeError extends Error {
  constructor(readonly rule: string, readonly take: string) { super(`take '${take}' is not valid for ${rule}`); }
}

export function parentOf(p: string): string | undefined {
  if (p === '') return undefined;
  if (p.endsWith(']')) {
    // find the '[' opening the last element id: ids escape ']' so scan back to the matching '['
    let depth = 0;
    for (let k = p.length - 1; k >= 0; k--) {
      if (p[k] === ']') depth++;
      else if (p[k] === '[') { depth--; if (depth === 0) return p.slice(0, k); }
    }
    return '';
  }
  const s = p.lastIndexOf('/');
  return s < 0 ? '' : p.slice(0, s);
}

// ---------------------------------------------------------------------------------------------------------------
// header and comments

type LinkEntry = { kind: LinkKind; target: string };

function mergeHeader(m: Merger, b: HeaderData | undefined, c: HeaderData, i: HeaderData): HeaderData {
  const own = (h: HeaderData | undefined) => {
    const l = h?.links.find((x) => x.kind === 'copy-of' || x.kind === 'derived-from');
    return l ? `${l.kind} ${l.target}` : undefined;
  };
  const inbound = (h: HeaderData | undefined) => new Set((h?.links ?? []).filter((x) => x.kind === 'copy' || x.kind === 'derived').map((x) => `${x.kind} ${x.target}`));
  let ownV: unknown;
  const ob = own(b); const oc = own(c); const oi = own(i);
  if (oc === oi) ownV = oc;
  else if (oc === ob) ownV = oi;
  else if (oi === ob) ownV = oc;
  else ownV = m.conflict({ rule: ob === undefined ? 'MG-003' : oc === undefined || oi === undefined ? 'MG-002' : 'MG-001', identityPath: '#header/link', values: { ...(ob !== undefined ? { base: ob } : {}), ...(oc !== undefined ? { current: oc } : {}), ...(oi !== undefined ? { incoming: oi } : {}) }, nodeKind: 'header', anchor: '#header' }, ob, oc, oi);
  const sb = inbound(b); const sc = inbound(c); const si = inbound(i);
  const set = new Set<string>();
  for (const x of new Set([...sc, ...si, ...sb])) {
    const inB = sb.has(x); const inC = sc.has(x); const inI = si.has(x);
    if ((inB && inC && inI) || (inC && !inB) || (inI && !inB)) set.add(x);
  }
  const links: LinkEntry[] = [];
  const toEntry = (s: string): LinkEntry => { const k = s.indexOf(' '); return { kind: s.slice(0, k) as LinkKind, target: s.slice(k + 1) }; };
  if (typeof ownV === 'string') links.push(toEntry(ownV));
  for (const s of set) links.push(toEntry(s));
  // ordinary header comments: text merge
  const tb = b ? b.comments.join('\n') : undefined;
  const tc = c.comments.join('\n');
  const ti = i.comments.join('\n');
  let comments: string;
  if (tc === ti || ti === tb) comments = tc;
  else if (tc === tb) comments = ti;
  else {
    const t = text3(tb ?? '', tc, ti);
    comments = t ?? (m.conflict({ rule: 'MG-007', identityPath: '#header/comments', values: { ...(tb !== undefined ? { base: tb } : {}), current: tc, incoming: ti }, nodeKind: 'header', anchor: '#header' }, tb ?? '', tc, ti) as string ?? '');
  }
  return { comments: comments === '' ? [] : comments.split('\n'), links: canonicalLinks(links), malformed: c.malformed.map((x) => ({ raw: x.raw })) };
}

function mergeComments(m: Merger, present: Set<string>, b: Comments | undefined, c: Comments, i: Comments): Comments {
  const out: Comments = new Map();
  const paths = new Set([...c.keys(), ...i.keys(), ...(b?.keys() ?? [])]);
  for (const p of paths) {
    if (!present.has(p)) continue; // a comment of a removed node is removed with it
    for (const slot of COMMENT_SLOTS) {
      const vb = b?.get(p)?.[slot];
      const vc = c.get(p)?.[slot];
      const vi = i.get(p)?.[slot];
      let v: string | undefined;
      if (vc === vi || vi === vb) v = vc;
      else if (vc === vb) v = vi;
      else {
        const t = text3(vb ?? '', vc ?? '', vi ?? '');
        if (t !== undefined) {
          v = t === '' ? undefined : t;
          m.events.push({ kind: 'auto', rule: 'MG-011', identityPath: `${p}#comment`, detail: 'comment-diff3' });
        } else {
          v = m.conflict({ rule: 'MG-007', identityPath: `${p}#comment-${slot}`, values: { ...(vb !== undefined ? { base: vb } : {}), ...(vc !== undefined ? { current: vc } : {}), ...(vi !== undefined ? { incoming: vi } : {}) }, nodeKind: 'comment', anchor: p }, vb, vc, vi) as string | undefined;
        }
      }
      if (v !== undefined) {
        const cur = out.get(p) ?? {};
        cur[slot as CommentSlot] = v;
        out.set(p, cur);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// public API

const emptyHeader = (): HeaderData => ({ comments: [], links: [], malformed: [] });
const headerOf = (s: SideDoc | undefined): HeaderData | undefined => s ? { comments: s.header.comments, links: s.header.links.map((l) => ({ kind: l.kind, target: l.target })), malformed: s.header.malformed.map((x) => ({ raw: x.raw })) } : undefined;

/** Merge three parsed sides (value, comments, header). `base` undefined = no common ancestor (add/add). */
export interface Precomputed { changed: { current: ValueChange[]; incoming: ValueChange[] }; linked: Linked[]; hasher: Hasher }

export function mergeSides(base: SideDoc | undefined, current: SideDoc, incoming: SideDoc, rootCtx: string, opts: EngineOptions = {}, pre?: Precomputed): MergeOutcome & { pre: Precomputed } {
  const b = base?.value;
  const hasher = pre?.hasher ?? new Hasher();
  const dC = pre?.changed.current ?? diffValues(b, current.value, rootCtx, hasher);
  const dI = pre?.changed.incoming ?? diffValues(b, incoming.value, rootCtx, hasher);
  const linked = pre?.linked ?? (b === undefined ? [] : detectLinked(rootCtx, b, current.value, incoming.value, dC, dI));
  const m = new Merger(rootCtx, opts, linked.map((l) => ({ ...l, conf: { ...l.conf } })), hasher);
  const header = mergeHeader(m, headerOf(base), headerOf(current) ?? emptyHeader(), headerOf(incoming) ?? emptyHeader());
  let value = m.mergeAt(rootDesc(rootCtx), '', b, current.value, incoming.value);
  if (value !== undefined) value = orderValue(value, rootCtx);
  const anyComments = current.comments.size > 0 || incoming.comments.size > 0 || (base?.comments.size ?? 0) > 0;
  const comments = anyComments ? mergeComments(m, collectPaths(value, rootCtx), base?.comments, current.comments, incoming.comments) : new Map();
  return { value, comments, header, events: m.events, conflicts: m.conflicts, changed: { current: dC, incoming: dI }, pre: { changed: { current: dC, incoming: dI }, linked, hasher } };
}

/** Value-level merge (no comments, no header). */
export function mergeValues(base: unknown, current: unknown, incoming: unknown, rootCtx: string, opts: EngineOptions = {}): { value: unknown; events: RawEvent[]; conflicts: RawConflict[] } {
  const side = (v: unknown): SideDoc => ({ ok: true, value: v === undefined ? undefined : orderValue(v, rootCtx), comments: new Map(), header: { comments: [], links: [], malformed: [], lineCount: 0 }, diagnostics: [] });
  const r = mergeSides(base === undefined ? undefined : side(base), side(current), side(incoming), rootCtx, opts);
  return { value: r.value, events: r.events, conflicts: r.conflicts };
}

export interface MergeFileOptions {
  inner?: boolean;
  /** repository path of the merged file (%P); used for events and conflict IDs */
  file?: string;
  markerSize?: number;
  resolutions?: Map<string, Decision>;
  /** marker labels; default current / base / incoming */
  labels?: { current?: string; base?: string; incoming?: string };
  /** collect phase timings (ms) */
  timings?: Record<string, number>;
}

export interface MergeFileResult {
  text: string;
  clean: boolean;
  events: MergeEvent[];
  conflicts: Conflict[];
  /** conflicts decided by explicit resolutions (merge resolve) */
  resolved: Conflict[];
  /** true when the engine could not parse a side and used the line-based text merge (MG-009) */
  fallback: boolean;
  /** auto result values (for the resolution check and --prepare-ide) */
  variants?: { current: string; base: string; incoming: string };
  value?: unknown;
  /** renderer statistics: regions and how many enlargement steps the verification needed */
  render?: { regions: number; enlarged: number; fast: boolean };
}

const VALID_TAKES: Record<string, Take[]> = {
  'MG-001': ['current', 'incoming', 'base'],
  'MG-002': ['current', 'incoming', 'base'],
  'MG-003': ['current', 'incoming'],
  'MG-006': ['current', 'incoming', 'base'],
  'MG-007': ['current', 'incoming', 'base', 'both'],
  'MG-008': ['current', 'incoming', 'base'],
  'MG-013': ['current', 'incoming', 'base'],
  'MG-004': ['current', 'incoming'],
  'MG-012': ['current', 'incoming'],
};

/** Valid resolutions per rule (Appendix C, proposal P-9). */
export function validTakesFor(rule: string, values: Partial<Record<Side, unknown>>): Take[] {
  const t = [...(VALID_TAKES[rule] ?? [])];
  if (rule === 'MG-003') {
    const c = values.current;
    const i = values.incoming;
    if ((isPlainObject(c) && isPlainObject(i) && !Object.keys(c).some((k) => k in i)) || (Array.isArray(c) && Array.isArray(i))) t.push('both');
  }
  return t;
}


const now = () => performance.now();

/** Derived revision stamp of the entity-model change workflow (EMD §3.5, §13.6); never a conflict to resolve. */
export const DERIVED_STAMP_KEY = 'x-aspec-rev';

/**
 * EMD §13.6 / E-41: `x-aspec-rev` blocks are derived. When both sides changed a file's block differently, the merge keeps
 * the current side's block (no conflict) and reports an MG-011 event telling the user to run `aspec prepare`, which
 * recomputes the stamp from the target (the CC rules flag it as stale until then).
 */
function deriveStampClash(sb: SideDoc | undefined, sc: SideDoc, si: SideDoc): RawEvent | undefined {
  const k = DERIVED_STAMP_KEY;
  if (!isPlainObject(sc.value) || !isPlainObject(si.value)) return undefined;
  const b = isPlainObject(sb?.value) ? (sb!.value as Record<string, unknown>)[k] : undefined;
  const c = sc.value[k], i = si.value[k];
  const cj = canonicalJson(c ?? null), ij = canonicalJson(i ?? null), bj = canonicalJson(b ?? null);
  if (cj === ij || cj === bj || ij === bj) return undefined;
  const v = { ...si.value };
  if (c === undefined) delete v[k]; else v[k] = c;
  si.value = v;
  return { kind: 'auto', rule: 'MG-011', identityPath: k, values: { base: b, current: c, incoming: i }, detail: 'derived-stamp: x-aspec-rev changed on both sides; current kept; run aspec prepare' };
}

/** Per-file three-way merge (driver entry point, DD §6.14.1 steps 3–4). */
export function mergeFile(base: string | undefined, current: string, incoming: string, fileKind: TreeFileKind | string, opts: MergeFileOptions = {}): MergeFileResult {
  const file = opts.file ?? '';
  const L = opts.markerSize ?? 7;
  const rootCtx = rootContextForKind(fileKind);
  const tm = opts.timings;
  let t0 = now();
  const emptyBase = base === undefined || base.trim() === '';
  const hasMarkers = (s: string) => findConflictMarkers(s).length > 0;
  const sb = emptyBase ? undefined : readSide(base!, rootCtx);
  const sc = readSide(current, rootCtx);
  const si = readSide(incoming, rootCtx);
  if (tm) tm.parse = now() - t0;
  if (!sc.ok || !si.ok || (sb && !sb.ok) || hasMarkers(current) || hasMarkers(incoming) || (!emptyBase && hasMarkers(base!))) {
    if (opts.inner) {
      // the inner driver never writes markers: keep the current side (no usable base)
      return { text: current, clean: true, events: [], conflicts: [], resolved: [], fallback: true };
    }
    const txt = textFallback(emptyBase ? '' : base!, current, incoming, L, opts.labels);
    const conf: Conflict = {
      kind: 'conflict', rule: 'MG-009', file, identityPath: '', id: conflictId('MG-009', file, ''), validTakes: [], classification: { current: 'unclassified', incoming: 'unclassified' },
      state: txt.clean ? 'resolved' : 'open', detail: !sc.ok || !si.ok || (sb && !sb.ok) ? 'parse-failure' : 'markers',
    };
    return { text: txt.text, clean: txt.clean, events: [], conflicts: txt.clean ? [] : [conf], resolved: [], fallback: true };
  }
  t0 = now();
  const stampEvent = deriveStampClash(sb, sc, si);
  const policy: Policy = opts.inner ? 'inner' : 'current';
  const cur = mergeSides(sb, sc, si, rootCtx, { policy, ...(opts.resolutions ? { resolutions: opts.resolutions } : {}) });
  if (stampEvent) cur.events.unshift(stampEvent);
  if (tm) tm.merge = now() - t0;
  t0 = now();
  const textCur = renderCanonical(cur.value, rootCtx, cur.comments, cur.header, { ordered: true });
  const toEvent = (e: RawEvent): MergeEvent => ({ kind: e.kind, rule: e.rule, file, identityPath: e.identityPath, detail: e.detail, ...(e.side ? { side: e.side } : {}), ...(e.values ? { values: e.values } : {}) });
  const toConflict = (c: RawConflict): Conflict => ({
    kind: 'conflict', rule: c.rule, file, identityPath: c.identityPath, id: conflictId(c.rule, file, c.identityPath), values: c.values,
    validTakes: validTakesFor(c.rule, c.values), classification: classifyConflictSides(c.identityPath, c.values, c.nodeKind, directionOfPath(c.identityPath)),
    state: c.resolved ? 'resolved' : 'open', anchor: c.anchor ?? c.identityPath,
    ...(c.nodes ? { nodes: c.nodes } : {}), ...(c.detail ? { detail: c.detail } : {}),
    ...(c.decision ? { resolution: { take: 'take' in c.decision ? c.decision.take : 'value' } } : {}),
  });
  const events = cur.events.map(toEvent);
  const all = cur.conflicts.map(toConflict);
  const open = all.filter((c) => c.state === 'open');
  const resolved = all.filter((c) => c.state === 'resolved');
  if (opts.inner || open.length === 0) {
    if (tm) tm.render = now() - t0;
    return { text: textCur, clean: true, events, conflicts: [], resolved, fallback: false, value: cur.value };
  }
  const bas = mergeSides(sb, sc, si, rootCtx, { policy: 'base', ...(opts.resolutions ? { resolutions: opts.resolutions } : {}) }, cur.pre);
  const inc = mergeSides(sb, sc, si, rootCtx, { policy: 'incoming', ...(opts.resolutions ? { resolutions: opts.resolutions } : {}) }, cur.pre);
  let textBase: string | undefined;
  let textInc: string | undefined;
  const fullBase = () => (textBase ??= renderCanonical(bas.value, rootCtx, bas.comments, bas.header));
  const fullInc = () => (textInc ??= renderCanonical(inc.value, rootCtx, inc.comments, inc.header));
  const anchors = open.map((c) => ({ id: c.id, anchor: c.anchor ?? c.identityPath }));
  const noComments = cur.comments.size === 0 && bas.comments.size === 0 && inc.comments.size === 0;
  const sideOut = { base: bas, incoming: inc };
  let r = noComments && eq(bas.header, cur.header) && eq(inc.header, cur.header)
    ? renderConflictsFast(textCur, { base: bas.value, incoming: inc.value }, rootCtx, anchors,
      (side, anchor) => fragmentLines(sideOut[side].value, rootCtx, anchor),
      (side, text) => { const f = fastParse(splitHeader(text).body, 0, false); return !!f && cur.pre.hasher.eq(f.value, sideOut[side].value); },
      L, opts.labels)
    : undefined;
  const fast = !!r;
  if (!r) r = renderConflicts({ current: textCur, base: fullBase(), incoming: fullInc() }, rootCtx, anchors, L, opts.labels);
  for (const c of open) {
    const reg = r.byConflict.get(c.id);
    if (reg) { c.lines = reg.lines; if (reg.bothGivesDuplicateKey) c.bothGivesDuplicateKey = true; c.anchor = reg.anchors.join(','); }
  }
  if (tm) tm.render = now() - t0;
  const variants = { current: textCur, get base() { return fullBase(); }, get incoming() { return fullInc(); } };
  return { text: r.text, clean: false, events, conflicts: open, resolved, fallback: false, variants, value: cur.value, render: { regions: new Set([...r.byConflict.values()].map((x) => x.lines.start)).size, enlarged: r.enlarged, fast } };
}

/** Canonical lines of one block standalone: a map entry as `{key: value}` in its parent's context, an element as `[element]`. */
function fragmentLines(root: unknown, rootCtx: string, anchor: string): string[] | undefined | null {
  const parent = parentOf(anchor);
  if (parent === undefined) return null;
  const v = getByIdPath(root, rootCtx, anchor);
  if (v === undefined) return undefined;
  const pv = getByIdPath(root, rootCtx, parent);
  const pctx = ctxAt(root, rootCtx, parent);
  if (pctx === undefined) return null;
  let text: string;
  if (Array.isArray(pv)) text = fastEmit([v], pctx) ?? serializeValue([v], pctx);
  else if (isPlainObject(pv)) {
    const key = splitIdPath(anchor).pop();
    if (!key || !('key' in key)) return null;
    text = fastEmit({ [key.key]: v }, pctx) ?? serializeValue({ [key.key]: v }, pctx);
  } else return null;
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** OpenAPI context of the node at an identity path. */
function ctxAt(root: unknown, rootCtx: string, path: string): string | undefined {
  let cur = root;
  let d = rootDesc(rootCtx);
  for (const step of splitIdPath(path)) {
    if (cur === undefined) return undefined;
    const { ctx } = kindOf(d, cur);
    if ('key' in step) { if (!isPlainObject(cur)) return undefined; cur = cur[step.key]; d = childDesc(ctx, step.key); }
    else {
      if (!Array.isArray(cur)) return undefined;
      const ids = elementIds(ctx, d.key, cur);
      const i = ids.indexOf(step.id);
      cur = i < 0 ? undefined : cur[i];
      d = elemDesc(ctx);
    }
  }
  return cur === undefined ? undefined : kindOf(d, cur).ctx;
}

/** Line-based diff3 with markers (MG-009 fallback when git is not available, e.g. in memory). */
export function textFallback(base: string, current: string, incoming: string, L = 7, labels: MergeFileOptions['labels'] = {}): { text: string; clean: boolean } {
  const regions = diff3Merge(current.split('\n'), base.split('\n'), incoming.split('\n'), { excludeFalseConflicts: true });
  const out: string[] = [];
  let clean = true;
  for (const r of regions) {
    if (r.ok) out.push(...r.ok);
    else if (r.conflict) {
      clean = false;
      out.push(`${'<'.repeat(L)} ${labels.current ?? 'current'}`, ...r.conflict.a, `${'|'.repeat(L)} ${labels.base ?? 'base'}`, ...r.conflict.o, '='.repeat(L), ...r.conflict.b, `${'>'.repeat(L)} ${labels.incoming ?? 'incoming'}`);
    }
  }
  return { text: out.join('\n'), clean };
}
