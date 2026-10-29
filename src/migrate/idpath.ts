/**
 * Identity paths for the migration change model (Migrations design §4).
 *
 * Same syntax as the merge engine (`properties/name`, `parameters[query:limit]`), with one difference: arrays whose
 * element identity is a content hash (`list<Schema>`: `allOf`, `oneOf`, `anyOf`) or a position are addressed by
 * position (`allOf[i:1]`). A content hash changes whenever the member changes, so a change recorded against
 * `allOf[h:…]` could never be replayed or rebased; positions of `allOf` members are stable in views.
 */
import { canonicalJson, clone, codePointCompare, isPlainObject } from '../util/canon.ts';
import { orderValue } from '../normalize/order.ts';
import { childDesc, elemDesc, elementIds, je, jk, kindOf, rootDesc, splitIdPath, type Desc } from '../merge/model.ts';
import type { Prim } from '../change/state.ts';

export const eqv = (a: unknown, b: unknown): boolean => a === b || (a !== undefined && b !== undefined && canonicalJson(a) === canonicalJson(b));
/** Ordered equality (key order matters): what the serializer would write for authored-order contexts. */
export const eqo = (a: unknown, b: unknown): boolean => a === b || (a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b));

function isKeyed(ids: string[]): boolean {
  return ids.every((id) => !id.startsWith('i:') && !id.startsWith('h:'));
}

/** Element ids of an array for the change model: keyed ids where the context has them, otherwise positions. */
export function changeIds(ctx: string, key: string | number, arr: unknown[]): string[] {
  const ids = elementIds(ctx, key, arr);
  return isKeyed(ids) ? ids : arr.map((_, i) => `i:${i}`);
}

function findIndex(ctx: string, key: string | number, arr: unknown[], id: string): number {
  const ids = elementIds(ctx, key, arr);
  const i = ids.indexOf(id);
  if (i >= 0) return i;
  const m = /^i:(\d+)$/.exec(id);
  return m ? Number(m[1]) : -1;
}

/** Value at an identity path (`''` = the root). */
export function getAt(root: unknown, rootCtx: string, path: string): unknown {
  if (path === '') return root;
  let cur = root;
  let d: Desc = rootDesc(rootCtx);
  for (const step of splitIdPath(path)) {
    if (cur === undefined) return undefined;
    const { ctx } = kindOf(d, cur);
    if ('key' in step) {
      if (!isPlainObject(cur)) return undefined;
      cur = Object.prototype.hasOwnProperty.call(cur, step.key) ? cur[step.key] : undefined;
      d = childDesc(ctx, step.key);
    } else {
      if (!Array.isArray(cur)) return undefined;
      const i = findIndex(ctx, d.key, cur, step.id);
      cur = i < 0 || i >= cur.length ? undefined : cur[i];
      d = elemDesc(ctx);
    }
  }
  return cur;
}

export type SetFailure = 'missing-parent' | 'not-addressable';

/** Set (or with `value === undefined` remove) the node at an identity path, on a copy. Absent elements are appended. */
export function setAt(root: unknown, rootCtx: string, path: string, value: unknown): { ok: true; value: unknown } | { ok: false; reason: SetFailure } {
  const steps = splitIdPath(path);
  if (steps.length === 0) return { ok: true, value };
  const top = clone(root);
  let cur: unknown = top;
  let d: Desc = rootDesc(rootCtx);
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const last = i === steps.length - 1;
    const { ctx } = kindOf(d, cur);
    if ('key' in step) {
      if (!isPlainObject(cur)) return { ok: false, reason: 'not-addressable' };
      if (last) {
        if (value === undefined) delete cur[step.key];
        else cur[step.key] = value;
        return { ok: true, value: top };
      }
      if (cur[step.key] === undefined) return { ok: false, reason: 'missing-parent' };
      d = childDesc(ctx, step.key);
      cur = cur[step.key];
    } else {
      if (!Array.isArray(cur)) return { ok: false, reason: 'not-addressable' };
      const idx = findIndex(ctx, d.key, cur, step.id);
      if (last) {
        if (value === undefined) { if (idx >= 0 && idx < cur.length) cur.splice(idx, 1); }
        else if (idx >= 0 && idx < cur.length) cur[idx] = value;
        else cur.push(value);
        return { ok: true, value: top };
      }
      if (idx < 0 || idx >= cur.length) return { ok: false, reason: 'missing-parent' };
      d = elemDesc(ctx);
      cur = cur[idx];
    }
  }
  return { ok: true, value: top };
}

/** Context of the node at an identity path (for element-level merges). */
export function ctxAt(root: unknown, rootCtx: string, path: string): string {
  if (path === '') return rootCtx;
  let cur = root;
  let d: Desc = rootDesc(rootCtx);
  for (const step of splitIdPath(path)) {
    const { ctx } = kindOf(d, cur);
    if ('key' in step) { d = childDesc(ctx, step.key); cur = isPlainObject(cur) ? cur[step.key] : undefined; }
    else { d = elemDesc(ctx); cur = Array.isArray(cur) ? cur[Math.max(0, findIndex(ctx, d.key, cur, step.id))] : undefined; }
  }
  return kindOf(d, cur).ctx;
}

function keysAfter(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  return [...Object.keys(a).filter((k) => k in b), ...Object.keys(b).filter((k) => !(k in a))];
}

function sameOrderOrCanonical(a: Record<string, unknown>, b: Record<string, unknown>, ctx: string, parentCtx: string, key: string | number): boolean {
  const ka = keysAfter(a, b);
  const kb = Object.keys(b);
  if (ka.join('\u0000') === kb.join('\u0000')) return true;
  const res: Record<string, unknown> = {};
  for (const k of ka) res[k] = b[k];
  return Object.keys(orderValue(res, ctx, parentCtx, key) as object).join('\u0000') === Object.keys(orderValue(b, ctx, parentCtx, key) as object).join('\u0000');
}

/**
 * Minimal primitive changes that turn `a` into `b` (the file's value before and after a change). Applying them to `a`
 * with `applyChangePrims` gives a value that serializes exactly like `b`: where an insertion position or a key order
 * cannot be expressed by an identity, the parent node is replaced.
 */
export function diffPrims(file: string, a: unknown, b: unknown, rootCtx: string): Prim[] {
  const out: Prim[] = [];
  const rec = (path: string, x: unknown, y: unknown, d: Desc, parentCtx: string) => {
    if (eqo(x, y)) return;
    if (x === undefined) { out.push({ file, path, op: 'add', after: clone(y) }); return; }
    if (y === undefined) { out.push({ file, path, op: 'remove', before: clone(x) }); return; }
    const replace = () => out.push({ file, path, op: 'replace', before: clone(x), after: clone(y) });
    if (isPlainObject(x) && isPlainObject(y)) {
      const { ctx } = kindOf(d, y);
      if (path !== '' && !sameOrderOrCanonical(x, y, ctx, parentCtx, d.key)) { replace(); return; }
      if (path === '' && !sameOrderOrCanonical(x, y, ctx, '', '')) { replace(); return; }
      // removed keys must be the last keys of `x` (or the order canonical), so that the inverse (appending them) restores x
      const keysX = Object.keys(x);
      const kept = keysX.filter((k) => k in y);
      const removed = keysX.filter((k) => !(k in y));
      if (removed.length && [...kept, ...removed].join('\u0000') !== keysX.join('\u0000')) {
        const re: Record<string, unknown> = {};
        for (const k of [...kept, ...removed]) re[k] = x[k];
        if (Object.keys(orderValue(re, ctx, parentCtx, d.key) as object).join('\u0000') !== Object.keys(orderValue(x, ctx, parentCtx, d.key) as object).join('\u0000')) {
          if (path === '') { out.push({ file, path, op: 'replace', before: clone(x), after: clone(y) }); return; }
          replace();
          return;
        }
      }
      // edits in the order of x, adds in the order of y (appending keeps the key order), removals last-first
      for (const k of kept) rec(jk(path, k), x[k], y[k], childDesc(ctx, k), ctx);
      for (const k of Object.keys(y)) if (!(k in x)) rec(jk(path, k), undefined, y[k], childDesc(ctx, k), ctx);
      for (const k of [...removed].reverse()) rec(jk(path, k), x[k], undefined, childDesc(ctx, k), ctx);
      return;
    }
    if (Array.isArray(x) && Array.isArray(y)) {
      if (path === '') { replace(); return; }
      const { ctx } = kindOf(d, y);
      const ia = elementIds(ctx, d.key, x);
      const ib = elementIds(ctx, d.key, y);
      if (isKeyed(ia) && isKeyed(ib) && new Set(ia).size === ia.length && new Set(ib).size === ib.length) {
        const sa = new Set(ia), sb = new Set(ib);
        const commonA = ia.filter((id) => sb.has(id));
        const commonB = ib.filter((id) => sa.has(id));
        // order of kept elements unchanged, and every added element at the end
        const addedAtEnd = ib.slice(commonB.length).every((id) => !sa.has(id)) && ib.slice(0, commonB.length).every((id) => sa.has(id));
        // and every removed element at the end (so that the inverse, an append, restores the order)
        const removedAtEnd = ia.slice(0, commonA.length).every((id) => sb.has(id));
        if (!removedAtEnd) {
          const canonX = orderValue([...x.filter((_, i) => sb.has(ia[i]!)), ...x.filter((_, i) => !sb.has(ia[i]!))], ctx, parentCtx, d.key);
          if (JSON.stringify(canonX) !== JSON.stringify(orderValue(x, ctx, parentCtx, d.key))) { replace(); return; }
        }
        if (commonA.join('\u0000') !== commonB.join('\u0000') || !addedAtEnd) {
          // canonical (sorted) arrays are written in their canonical order whatever the order in memory
          const canonA = orderValue([...x.filter((_, i) => sb.has(ia[i]!)), ...y.filter((_, i) => !sa.has(ib[i]!))], ctx, parentCtx, d.key);
          if (JSON.stringify(canonA) !== JSON.stringify(orderValue(y, ctx, parentCtx, d.key))) { replace(); return; }
        }
        // removals last-first, so that the inverse (reversed) re-adds them in their original order
        for (let i = ia.length - 1; i >= 0; i--) { const id = ia[i]!; if (!sb.has(id)) out.push({ file, path: je(path, id), op: 'remove', before: clone(x[i]) }); }
        ib.forEach((id, i) => {
          if (!sa.has(id)) out.push({ file, path: je(path, id), op: 'add', after: clone(y[i]) });
          else rec(je(path, id), x[ia.indexOf(id)], y[i], elemDesc(ctx), ctx);
        });
        return;
      }
      // positional
      if (x.length === y.length) { x.forEach((el, i) => rec(je(path, `i:${i}`), el, y[i], elemDesc(ctx), ctx)); return; }
      const n = Math.min(x.length, y.length);
      if (x.slice(0, n).every((el, i) => eqo(el, y[i]))) {
        if (y.length > x.length) for (let i = n; i < y.length; i++) out.push({ file, path: je(path, `i:${i}`), op: 'add', after: clone(y[i]) });
        else for (let i = x.length - 1; i >= n; i--) out.push({ file, path: je(path, `i:${i}`), op: 'remove', before: clone(x[i]) });
        return;
      }
      replace();
      return;
    }
    replace();
  };
  rec('', a, b, rootDesc(rootCtx), '');
  return out;
}

/** Whether identity path `p` is `q` or below it. */
export function under(p: string, q: string): boolean {
  return q === '' || p === q || p.startsWith(q + '/') || p.startsWith(q + '[');
}

/** Parent identity path (`''` for top-level steps). */
export function parentPath(p: string): string {
  const steps = splitIdPath(p);
  steps.pop();
  let out = '';
  for (const s of steps) out = 'key' in s ? jk(out, s.key) : je(out, s.id);
  return out;
}

export { jk, je, splitIdPath };
