/**
 * Structural equivalence of dereferenced documents (Track A3).
 *
 * Used as the E-08 loss check (DD §6.13.2 step 4: bundled document vs direct dereference of the raw multi-file input,
 * "until E-10's model builder is available, a canonical deep-equality of dereferenced documents") and by the split
 * self-checks. Both sides are walked in parallel; every `$ref` is followed transparently (a `$ref` with siblings keeps
 * its siblings as a separate layer), pairs of positions already under comparison are assumed equal (coinduction), so
 * cycles terminate and shared subtrees are compared once per pair.
 */
import { posix } from 'node:path';
import { deepEqual, escapePointer, isPlainObject } from '../util/canon.ts';
import { getPtr, physicalPointer, segsOf } from './walk.ts';
import type { Obj } from './types.ts';

export interface Pos { file: string; ptr: string; v?: unknown; virtual?: boolean }

export interface Side {
  /** value of a file (parsed); the document itself for single-document sides */
  file(path: string): unknown;
  /** optional rewrite of a node before comparison (e.g. materialize bindings) */
  normalize?: (value: unknown, pos: Pos) => unknown;
}

export interface Difference {
  path: string;
  a?: { file: string; pointer: string };
  b?: { file: string; pointer: string };
  reason: string;
}

export interface CompareOptions {
  ignoreKeys?: Set<string>;
  /** keys of `properties` maps must be in the same order */
  propertyOrder?: boolean;
  /** B may have extra keys at these logical paths (e.g. hoisted components) */
  allowExtraB?: (path: string, key: string) => boolean;
  allowExtraA?: (path: string, key: string) => boolean;
  /** merge `$ref` siblings into the target (so `{$ref: T, maxLength}` equals a derived schema) */
  mergeSiblings?: (target: Obj, siblings: Obj) => Obj;
  maxDepth?: number;
  /** arrays of scalars compared as sets (e.g. `required`, `type`, security scopes) */
  unordered?: (logicalPath: string) => boolean;
  /** arrays whose elements are matched by a key (e.g. parameters by `in` and `name`) */
  keyed?: (logicalPath: string) => ((value: unknown) => string) | undefined;
}

type View =
  | { k: 'leaf'; v: unknown }
  | { k: 'arr'; items: Pos[] }
  | { k: 'obj'; keys: string[]; child: (key: string) => Pos }
  | { k: 'refsib'; target: Pos | undefined; raw: string; keys: string[]; child: (key: string) => Pos }
  | { k: 'unresolved'; raw: string };

function key(p: Pos): string {
  return p.virtual ? '' : `${p.file}#${p.ptr}`;
}

function childPos(p: Pos, seg: string | number, v: unknown): Pos {
  const ptr = `${p.ptr}/${escapePointer(seg)}`;
  return p.virtual ? { file: p.file, ptr, v, virtual: true } : { file: p.file, ptr };
}

export function resolveRef(side: Side, from: Pos, raw: string): Pos | undefined {
  const hash = raw.indexOf('#');
  const filePart = hash < 0 ? raw : raw.slice(0, hash);
  const frag = hash < 0 ? '' : raw.slice(hash + 1);
  let file = from.file;
  if (filePart) {
    if (/^https?:\/\//i.test(filePart)) file = filePart;
    else if (/^https?:\/\//i.test(from.file)) file = new URL(filePart, from.file).href;
    else file = posix.normalize(posix.join(posix.dirname(from.file), filePart));
  }
  const doc = side.file(file);
  if (doc === undefined) return undefined;
  let ptr: string;
  try { ptr = frag === '' ? '' : (frag.startsWith('/') ? physicalPointer(doc, frag) : undefined) ?? '\0'; } catch { return undefined; }
  if (ptr === '\0') return undefined;
  return { file, ptr };
}

function valueOf(side: Side, p: Pos): unknown {
  if (p.virtual) return p.v;
  const doc = side.file(p.file);
  return p.ptr === '' ? doc : getPtr(doc, p.ptr);
}

function view(side: Side, p0: Pos, opts: CompareOptions, depth = 0): View {
  let p = p0;
  let v = valueOf(side, p);
  if (side.normalize) {
    const n = side.normalize(v, p);
    if (n !== v) { v = n; p = { ...p, v: n, virtual: true }; }
  }
  if (isPlainObject(v) && typeof v.$ref === 'string') {
    const raw = v.$ref;
    const t = resolveRef(side, p, raw);
    const sibKeys = Object.keys(v).filter((k) => k !== '$ref' && !opts.ignoreKeys?.has(k));
    if (!t) return { k: 'unresolved', raw };
    if (sibKeys.length === 0) {
      if (depth > 32) return { k: 'unresolved', raw: `${raw} (reference loop)` };
      return view(side, t, opts, depth + 1);
    }
    if (opts.mergeSiblings) {
      const tv = plainTarget(side, t, opts, 0);
      if (tv) {
        const sib: Obj = {};
        for (const k of sibKeys) sib[k] = v[k];
        const merged = opts.mergeSiblings(tv.value, sib);
        return objView({ file: tv.pos.file, ptr: p.ptr, v: merged, virtual: true }, merged);
      }
    }
    const src = v;
    return { k: 'refsib', target: t, raw, keys: sibKeys, child: (k) => childPos(p, k, src[k]) };
  }
  if (Array.isArray(v)) return { k: 'arr', items: v.map((x, i) => childPos(p, i, x)) };
  if (isPlainObject(v)) return objView(p, v);
  return { k: 'leaf', v };
}

function objView(p: Pos, v: Obj): View {
  return { k: 'obj', keys: Object.keys(v), child: (k) => childPos(p, k, v[k]) };
}

/** Fully resolve a `$ref` chain to a plain object value (for sibling merging). */
function plainTarget(side: Side, t: Pos, opts: CompareOptions, depth: number): { value: Obj; pos: Pos } | undefined {
  if (depth > 32) return undefined;
  const v = valueOf(side, t);
  if (isPlainObject(v) && typeof v.$ref === 'string') {
    const sib = Object.keys(v).filter((k) => k !== '$ref');
    const n = resolveRef(side, t, v.$ref);
    if (!n) return undefined;
    const inner = plainTarget(side, n, opts, depth + 1);
    if (!inner) return undefined;
    if (!sib.length) return inner;
    const s: Obj = {};
    for (const k of sib) s[k] = v[k];
    return { value: opts.mergeSiblings ? opts.mergeSiblings(inner.value, s) : { ...inner.value, ...s }, pos: inner.pos };
  }
  return isPlainObject(v) ? { value: v, pos: t } : undefined;
}

/** Compare two positions; returns the first difference in depth-first key order, or undefined when equivalent. */
export function firstDifference(A: Side, a: Pos, B: Side, b: Pos, opts: CompareOptions = {}): Difference | undefined {
  const seen = new Set<string>();
  const maxDepth = opts.maxDepth ?? 4000;
  const diff = (path: string, pa: Pos | undefined, pb: Pos | undefined, reason: string): Difference => ({
    path, reason,
    ...(pa ? { a: { file: pa.file, pointer: pa.ptr } } : {}),
    ...(pb ? { b: { file: pb.file, pointer: pb.ptr } } : {}),
  });
  const cmp = (pa: Pos, pb: Pos, path: string, depth: number, parentKey?: string): Difference | undefined => {
    if (depth > maxDepth) return undefined;
    const va = view(A, pa, opts);
    const vb = view(B, pb, opts);
    if (va.k === 'unresolved' || vb.k === 'unresolved') {
      if (va.k === 'unresolved' && vb.k === 'unresolved') return undefined;
      return diff(path, pa, pb, va.k === 'unresolved' ? `A reference does not resolve: ${va.raw}` : `B reference does not resolve: ${(vb as { raw: string }).raw}`);
    }
    // memo on resolved object positions (both real) — coinductive assumption for cycles
    if (va.k !== 'leaf' && vb.k !== 'leaf') {
      const ka = key(pa); const kb = key(pb);
      if (ka && kb) {
        const k = `${ka}\u0001${kb}`;
        if (seen.has(k)) return undefined;
        seen.add(k);
      }
    }
    if (va.k === 'refsib' && vb.k === 'refsib') {
      if (!va.target || !vb.target) return diff(path, pa, pb, 'unresolved reference');
      const d = cmp(va.target, vb.target, `${path}/$ref`, depth + 1);
      if (d) return d;
      return cmpKeys(va.keys, va.child, vb.keys, vb.child, pa, pb, path, depth, parentKey);
    }
    const flat = (v: View, side: Side): View => {
      if (v.k !== 'refsib' || !v.target) return v;
      const tv = view(side, v.target, opts);
      if (tv.k !== 'obj') return v;
      const keys = [...new Set([...tv.keys, ...v.keys])];
      return { k: 'obj', keys, child: (k) => (v.keys.includes(k) ? v.child(k) : tv.child(k)) };
    };
    const fa = flat(va, A);
    const fb = flat(vb, B);
    if (fa.k !== fb.k) return diff(path, pa, pb, `different node kinds (${fa.k} vs ${fb.k})`);
    if (fa.k === 'leaf') return deepEqual(fa.v, (fb as { v: unknown }).v) ? undefined : diff(path, pa, pb, `different values ${JSON.stringify(fa.v)} vs ${JSON.stringify((fb as { v: unknown }).v)}`);
    if (fa.k === 'arr') {
      const ib = (fb as { items: Pos[] }).items;
      if (fa.items.length !== ib.length) return diff(path, pa, pb, `different array lengths (${fa.items.length} vs ${ib.length})`);
      const keyFn = opts.keyed?.(path);
      if (keyFn) {
        const resolved = (side: Side, p: Pos): unknown => {
          const v = valueOf(side, p);
          if (isPlainObject(v) && typeof v.$ref === 'string') { const t = resolveRef(side, p, v.$ref); return t ? valueOf(side, t) : v; }
          return v;
        };
        const mb = new Map(ib.map((p) => [keyFn(resolved(B, p)), p]));
        for (const p of fa.items) {
          const k = keyFn(resolved(A, p));
          const q = mb.get(k);
          if (!q) return diff(`${path}[${k}]`, p, undefined, `element ${k} only in A`);
          const d = cmp(p, q, `${path}[${k}]`, depth + 1);
          if (d) return d;
        }
        return undefined;
      }
      if (opts.unordered?.(path)) {
        const la = fa.items.map((p) => valueOf(A, p));
        const lb = ib.map((p) => valueOf(B, p));
        if (la.every((x) => typeof x !== 'object' || x === null) && lb.every((x) => typeof x !== 'object' || x === null)) {
          const ka = la.map((x) => JSON.stringify(x)).sort().join('\u0000');
          const kb = lb.map((x) => JSON.stringify(x)).sort().join('\u0000');
          return ka === kb ? undefined : diff(path, pa, pb, 'different set members');
        }
      }
      for (let i = 0; i < fa.items.length; i++) {
        const d = cmp(fa.items[i]!, ib[i]!, `${path}/${i}`, depth + 1);
        if (d) return d;
      }
      return undefined;
    }
    if (fa.k === 'obj' && fb.k === 'obj') return cmpKeys(fa.keys, fa.child, fb.keys, fb.child, pa, pb, path, depth, parentKey);
    return diff(path, pa, pb, 'unresolved reference with siblings');
  };
  const cmpKeys = (ka: string[], ca: (k: string) => Pos, kb: string[], cb: (k: string) => Pos, pa: Pos, pb: Pos, path: string, depth: number, parentKey?: string): Difference | undefined => {
    const ig = opts.ignoreKeys ?? new Set<string>();
    const fa = ka.filter((k) => !ig.has(k));
    const fb = kb.filter((k) => !ig.has(k));
    const sb = new Set(fb);
    const sa = new Set(fa);
    for (const k of fa) {
      if (!sb.has(k)) {
        if (opts.allowExtraA?.(path, k)) continue;
        return diff(`${path}/${escapePointer(k)}`, ca(k), undefined, `key ${k} only in A`);
      }
    }
    for (const k of fb) if (!sa.has(k) && !opts.allowExtraB?.(path, k)) return diff(`${path}/${escapePointer(k)}`, undefined, cb(k), `key ${k} only in B`);
    if (opts.propertyOrder && parentKey === 'properties') {
      const oa = fa.filter((k) => sb.has(k));
      const ob = fb.filter((k) => sa.has(k));
      if (oa.join('\u0000') !== ob.join('\u0000')) return diff(path, pa, pb, 'different property order');
    }
    for (const k of fa) {
      if (!sb.has(k)) continue;
      const d = cmp(ca(k), cb(k), `${path}/${escapePointer(k)}`, depth + 1, k);
      if (d) return d;
    }
    return undefined;
  };
  return cmp(a, b, '', 0);
}

/** A side over a map of parsed files. */
export function filesSide(files: Map<string, unknown> | Record<string, unknown>, normalize?: Side['normalize']): Side {
  const get = files instanceof Map ? (p: string) => files.get(p) : (p: string) => files[p];
  return { file: get, ...(normalize ? { normalize } : {}) };
}

/** Pointer segments helper re-export for callers. */
export { segsOf };
