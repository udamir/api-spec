/**
 * Context-aware traversal and pointer helpers for the split planner. Track A3.
 */
import { childContext, elementContext } from '../oas/context.ts';
import { escapePointer, isPlainObject, parsePointer, pointerOf } from '../util/canon.ts';
import type { Obj } from './types.ts';

export type Seg = string | number;

/**
 * Rebuild a value, visiting every node with its OpenAPI context. `pre` may replace a child before its context is computed
 * (used to inline Reference Objects, so the replacement gets the context of the position). `post` may replace the rebuilt
 * node. Returns a new value; the input is not modified.
 */
export interface RebuildHooks {
  pre?: (value: unknown, parentCtx: string, key: Seg, path: Seg[]) => unknown | undefined;
  post?: (value: unknown, ctx: string, path: Seg[]) => unknown;
  /** return false to copy a node without descending */
  enter?: (value: unknown, ctx: string, path: Seg[]) => boolean;
}

export function rebuild(value: unknown, ctx: string, hooks: RebuildHooks, path: Seg[] = []): unknown {
  if (hooks.enter && hooks.enter(value, ctx, path) === false) return value;
  let out: unknown = value;
  if (ctx !== 'Opaque') {
    if (Array.isArray(value)) {
      out = value.map((el, i) => {
        const p = [...path, i];
        let v = el;
        if (hooks.pre) { const r = hooks.pre(v, ctx, i, p); if (r !== undefined) v = r; }
        return rebuild(v, elementContext(ctx, i, v), hooks, p);
      });
    } else if (isPlainObject(value)) {
      const o: Obj = {};
      for (const [k, el] of Object.entries(value)) {
        const p = [...path, k];
        let v = el;
        if (hooks.pre) { const r = hooks.pre(v, ctx, k, p); if (r !== undefined) v = r; }
        o[k] = rebuild(v, childContext(ctx, k, v), hooks, p);
      }
      out = o;
    }
  }
  return hooks.post ? hooks.post(out, ctx, path) : out;
}

/** Visit every node with its context (read-only). Return false from `visit` to stop descending. */
export function visitCtx(value: unknown, ctx: string, visit: (node: unknown, ctx: string, path: Seg[]) => boolean | void, path: Seg[] = []): void {
  if (visit(value, ctx, path) === false || ctx === 'Opaque') return;
  if (Array.isArray(value)) value.forEach((el, i) => visitCtx(el, elementContext(ctx, i, el), visit, [...path, i]));
  else if (isPlainObject(value)) for (const [k, el] of Object.entries(value)) visitCtx(el, childContext(ctx, k, el), visit, [...path, k]);
}

/** `#/components/schemas/<name>` → name (exact whole-component reference only). */
export function componentRefName(ref: string): string | undefined {
  const m = /^#\/components\/schemas\/([^/]+)$/.exec(ref);
  return m ? unescapeSeg(decodeURIComponentSafe(m[1]!)) : undefined;
}

export function componentRef(name: string): string {
  return `#/components/schemas/${escapePointer(name)}`;
}

function decodeURIComponentSafe(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}
function unescapeSeg(s: string): string {
  return s.replace(/~1/g, '/').replace(/~0/g, '~');
}

/** Pointer string of an internal reference (`#/a/b` → `/a/b`, `#` → ``); undefined for non-internal references. */
export function internalPointer(ref: string): string | undefined {
  if (!ref.startsWith('#')) return undefined;
  const p = ref.slice(1);
  if (p === '') return '';
  if (!p.startsWith('/')) return undefined; // anchors are not supported
  return pointerOf(parsePointer(p));
}

export function segsOf(pointer: string): string[] {
  return pointer === '' ? [] : parsePointer(pointer);
}

/**
 * Resolve a pointer in a document, following `$ref`s met on the way (like api-ref-bundler's resolver).
 * Returns the physical pointer of the target, or undefined when it does not resolve.
 */
export function physicalPointer(doc: unknown, pointer: string, depth = 0): string | undefined {
  if (depth > 64) return undefined;
  const segs = segsOf(pointer);
  let cur: unknown = doc;
  const done: string[] = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    if (isPlainObject(cur) && typeof cur.$ref === 'string' && !(s in cur)) {
      const inner = internalPointer(cur.$ref);
      if (inner === undefined) return undefined;
      const base = physicalPointer(doc, inner, depth + 1);
      if (base === undefined) return undefined;
      return physicalPointer(doc, base + pointerOf(segs.slice(i)), depth + 1);
    }
    if (Array.isArray(cur)) { const n = Number(s); if (!Number.isInteger(n) || n < 0 || n >= cur.length) return undefined; cur = cur[n]; }
    else if (isPlainObject(cur) && Object.prototype.hasOwnProperty.call(cur, s)) cur = cur[s];
    else return undefined;
    done.push(s);
  }
  return pointerOf(done);
}

export function getPtr(doc: unknown, pointer: string): unknown {
  let cur: unknown = doc;
  for (const s of segsOf(pointer)) {
    if (Array.isArray(cur)) cur = cur[Number(s)];
    else if (isPlainObject(cur)) cur = Object.prototype.hasOwnProperty.call(cur, s) ? cur[s] : undefined;
    else return undefined;
    if (cur === undefined) return undefined;
  }
  return cur;
}

export function setPtr(doc: unknown, pointer: string, value: unknown): void {
  const segs = segsOf(pointer);
  if (!segs.length) throw new Error('cannot replace the document root');
  let cur: unknown = doc;
  for (const s of segs.slice(0, -1)) cur = Array.isArray(cur) ? cur[Number(s)] : (cur as Obj)[s];
  const last = segs[segs.length - 1]!;
  if (Array.isArray(cur)) cur[Number(last)] = value;
  else (cur as Obj)[last] = value;
}

export function deletePtr(doc: unknown, pointer: string): void {
  const segs = segsOf(pointer);
  let cur: unknown = doc;
  for (const s of segs.slice(0, -1)) cur = Array.isArray(cur) ? cur[Number(s)] : (cur as Obj)[s];
  if (isPlainObject(cur)) delete cur[segs[segs.length - 1]!];
}

/** PascalCase of an arbitrary name part (words at non-alphanumerics and lower→upper boundaries). */
export function pascalPart(s: string): string {
  const out: string[] = [];
  for (const chunk of s.split(/[^A-Za-z0-9]+/)) {
    if (!chunk) continue;
    let cur = '';
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i]!;
      const prev = chunk[i - 1];
      if (cur && prev && /[a-z]/.test(prev) && /[A-Z]/.test(c)) { out.push(cur); cur = ''; }
      cur += c;
    }
    if (cur) out.push(cur);
  }
  return out.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
}

/** Word groups for a position inside a schema (naming policy, HLD §3.4): properties/p → P, items → Item, … */
export function schemaPathWords(segs: Seg[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < segs.length; i++) {
    const s = String(segs[i]);
    const next = segs[i + 1];
    switch (s) {
      case 'properties': case 'patternProperties': case 'dependentSchemas': case '$defs': case 'definitions':
        if (next !== undefined) { out.push(pascalPart(String(next)) || 'X'); i++; }
        break;
      case 'items': out.push('Item'); break;
      case 'prefixItems': out.push(`Item${Number(next) + 1}`); i++; break;
      case 'additionalProperties': out.push('Value'); break;
      case 'allOf': case 'oneOf': case 'anyOf': out.push(`${pascalPart(s)}${Number(next) + 1}`); i++; break;
      case 'not': case 'if': case 'then': case 'else': case 'contains': case 'propertyNames': case 'unevaluatedItems': case 'unevaluatedProperties': case 'contentSchema':
        out.push(pascalPart(s)); break;
      default: out.push(pascalPart(s)); break;
    }
  }
  return out.filter(Boolean);
}
