/**
 * Merge tree model (DD §6.14.3): a normalized JSON value per side, plus comments kept as data on their owning
 * node (keyed by identity path and slot) and the textual link header.
 */
import { Document, isMap, isScalar, isSeq, type Node, type Pair } from 'yaml';
import { childContext, elementContext, elementId, joinElement, joinKey, nodeKind, type NodeKind } from '../oas/context.ts';
import { hintOf, orderValue } from '../normalize/order.ts';
import { parseYaml, toValue, type ParseDiagnostic } from '../yaml/parse.ts';
import type { HeaderBlock } from '../yaml/header.ts';
import { serializeDoc } from '../yaml/serialize.ts';
import { isPlainObject } from '../util/canon.ts';
import { splitHeader } from '../yaml/header.ts';
import { fastParse } from './fastyaml.ts';
import { fastEmit } from './fastemit.ts';

/** Comment slots of a node: `before` (key or element comment before), `key` (after the key), `vbefore` (before a collection value's first child), `after` (trailing). Root also has `doc`. */
export type CommentSlot = 'before' | 'key' | 'vbefore' | 'after' | 'doc';
export const COMMENT_SLOTS: CommentSlot[] = ['before', 'key', 'vbefore', 'after', 'doc'];
export type Comments = Map<string, Partial<Record<CommentSlot, string>>>;

export interface SideDoc {
  ok: boolean;
  /** undefined = empty file (no content), e.g. git's empty ancestor for add/add */
  value: unknown;
  comments: Comments;
  header: HeaderBlock;
  diagnostics: ParseDiagnostic[];
}

/** Node descriptor: how to compute a node's context and node kind from its parent. */
export interface Desc { parentCtx: string; key: string | number; ctxOf(v: unknown): string }
export const rootDesc = (rootCtx: string): Desc => ({ parentCtx: '', key: '', ctxOf: () => rootCtx });
export const childDesc = (mapCtx: string, k: string): Desc => ({ parentCtx: mapCtx, key: k, ctxOf: (v) => childContext(mapCtx, k, v) });
export const elemDesc = (arrayCtx: string): Desc => ({ parentCtx: arrayCtx, key: 0, ctxOf: (v) => elementContext(arrayCtx, 0, v) });

export function kindOf(d: Desc, v: unknown): { ctx: string; kind: NodeKind } {
  const ctx = d.ctxOf(v);
  return { ctx, kind: nodeKind(d.parentCtx, d.key, ctx, v) };
}

/**
 * Element identities of an array (DD Appendix A), with two POC additions: `prefixItems` is positional (`i:<n>`),
 * and duplicate identities inside one array get a `#<n>` suffix so every element has a unique identity path.
 */
export function elementIds(arrayCtx: string, key: string | number, arr: unknown[]): string[] {
  const seen = new Map<string, number>();
  return arr.map((el, i) => {
    const id = key === 'prefixItems' ? `i:${i}` : elementId(arrayCtx, el, i);
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    return n > 1 ? `${id}#${n}` : id;
  });
}

/** Identity-path joins with a fast path for keys/ids that need no escaping (same results as oas/context joinKey/joinElement). */
export const jk = (path: string, key: string): string => (/[~/[\]]/.test(key) ? joinKey(path, key) : path === '' ? key : `${path}/${key}`);
export const je = (path: string, id: string): string => (/[~/\]]/.test(id) ? joinElement(path, id) : `${path}[${id}]`);

/**
 * Hash-consing equality for one merge: every subtree gets a small integer id (children first), so structural equality
 * is O(1) after one O(n) pass instead of repeated JSON.stringify at every level (E-20 latency).
 */
export class Hasher {
  private ids = new WeakMap<object, number>();
  private table = new Map<string, number>();
  private intern(k: string): number {
    let n = this.table.get(k);
    if (n === undefined) { n = this.table.size + 1; this.table.set(k, n); }
    return n;
  }
  id(v: unknown): number {
    if (v === null || typeof v !== 'object') return this.intern(typeof v === 'string' ? `s${v}` : `p${String(v)}`);
    const known = this.ids.get(v as object);
    if (known !== undefined) return known;
    let key: string;
    if (Array.isArray(v)) key = `a${v.map((x) => this.id(x)).join(',')}`;
    else {
      let k = 'o';
      for (const [kk, x] of Object.entries(v as Record<string, unknown>)) k += `${kk.length}:${kk}${this.id(x)},`;
      key = k;
    }
    const n = this.intern(key);
    this.ids.set(v as object, n);
    return n;
  }
  eq = (a: unknown, b: unknown): boolean => a === b || (a !== undefined && b !== undefined && this.id(a) === this.id(b));
}

/** Structural equality on normalized values: key order matters only where the normalizer keeps authored order. */
export function eq(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function jsOf(n: unknown): unknown {
  return n && typeof (n as Node).toJSON === 'function' ? (n as Node).toJSON() : isScalar(n) ? n.value : n;
}

function keyOf(p: Pair): string {
  return isScalar(p.key) ? String(p.key.value) : String(p.key);
}

export type AstVisit = (info: { path: string; parent: string; node: unknown; pair?: Pair; ctx: string; element: boolean }) => void;

/** Walk a YAML AST with identity paths (same identities as the engine). */
export function walkAst(doc: Document, rootCtx: string, visit: AstVisit): void {
  const walk = (node: unknown, ctx: string, key: string | number, path: string) => {
    if (isMap(node)) {
      for (const it of node.items) {
        const p = it as Pair;
        const k = keyOf(p);
        const v = p.value;
        const c = childContext(ctx, k, hintOf(v));
        const id = joinKey(path, k);
        visit({ path: id, parent: path, node: v, pair: p, ctx: c, element: false });
        walk(v, c, k, id);
      }
    } else if (isSeq(node)) {
      const ids = elementIds(ctx, key, node.items.map(jsOf));
      node.items.forEach((el, i) => {
        const c = elementContext(ctx, i, hintOf(el));
        const id = joinElement(path, ids[i]!);
        visit({ path: id, parent: path, node: el, ctx: c, element: true });
        walk(el, c, i, id);
      });
    }
  };
  if (doc.contents) walk(doc.contents, rootCtx, '', '');
}

function setSlot(c: Comments, path: string, slot: CommentSlot, text: string | null | undefined): void {
  if (text === null || text === undefined || text === '') return;
  const cur = c.get(path) ?? {};
  cur[slot] = text;
  c.set(path, cur);
}

export function extractComments(doc: Document, rootCtx: string): Comments {
  const out: Comments = new Map();
  const root = doc.contents as (Node & { commentBefore?: string | null; comment?: string | null }) | null;
  if (root) {
    setSlot(out, '', 'vbefore', root.commentBefore);
    setSlot(out, '', 'after', root.comment);
  }
  setSlot(out, '', 'doc', doc.comment);
  walkAst(doc, rootCtx, ({ path, node, pair }) => {
    const n = node as { commentBefore?: string | null; comment?: string | null } | null;
    if (pair) {
      const k = pair.key as { commentBefore?: string | null; comment?: string | null };
      setSlot(out, path, 'before', k?.commentBefore);
      setSlot(out, path, 'key', k?.comment);
      setSlot(out, path, 'vbefore', n?.commentBefore);
    } else {
      setSlot(out, path, 'before', n?.commentBefore);
    }
    setSlot(out, path, 'after', n?.comment);
  });
  return out;
}

/** Read one side: strict parse, normalize with the ordering planner, extract comments. */
export function readSide(text: string, rootCtx: string): SideDoc {
  // fast path for the canonical subset (no comments, block style); falls back to the strict yaml parse
  if (!/^(<{7,} |={7,}$|>{7,} |\|{7,} )/m.test(text)) {
    const { header, body } = splitHeader(text);
    const f = fastParse(body, 0, false);
    if (f) return { ok: true, value: f.value === undefined ? undefined : orderValue(f.value, rootCtx), comments: new Map(), header, diagnostics: [] };
  }
  const parsed = parseYaml(text);
  if (!parsed.ok) return { ok: false, value: undefined, comments: new Map(), header: parsed.header, diagnostics: parsed.diagnostics };
  const raw = parsed.doc.contents === null || parsed.doc.contents === undefined ? undefined : toValue(parsed);
  const value = raw === undefined || raw === null && parsed.doc.contents === null ? undefined : orderValue(raw, rootCtx);
  return { ok: true, value, comments: extractComments(parsed.doc, rootCtx), header: parsed.header, diagnostics: [] };
}

/** Build a YAML document from a value and attach comments by identity path. */
export function buildDoc(value: unknown, rootCtx: string, comments: Comments): Document {
  const doc = new Document(value === undefined ? null : value, { version: '1.2' });
  if (value === undefined) doc.contents = null;
  const root = doc.contents as (Node & { commentBefore?: string | null; comment?: string | null }) | null;
  const rc = comments.get('');
  if (root && rc) {
    if (rc.vbefore) root.commentBefore = rc.vbefore;
    if (rc.after) root.comment = rc.after;
  }
  if (rc?.doc) doc.comment = rc.doc;
  if (comments.size === 0 || (comments.size === 1 && rc)) return doc;
  walkAst(doc, rootCtx, ({ path, node, pair }) => {
    const c = comments.get(path);
    if (!c) return;
    const n = node as { commentBefore?: string | null; comment?: string | null } | null;
    if (pair) {
      const k = pair.key as { commentBefore?: string | null; comment?: string | null };
      if (c.before && k) k.commentBefore = c.before;
      if (c.key && k) k.comment = c.key;
      if (c.vbefore && n && typeof n === 'object') n.commentBefore = c.vbefore;
    } else if (c.before && n && typeof n === 'object') n.commentBefore = c.before;
    if (c.after && n && typeof n === 'object') n.comment = c.after;
  });
  return doc;
}

export interface HeaderData { comments: string[]; links: { kind: 'copy-of' | 'copy' | 'derived-from' | 'derived'; target: string }[]; malformed: { raw: string }[] }

/** Canonical text of a value with comments and header. */
export function renderCanonical(value: unknown, rootCtx: string, comments: Comments, header: HeaderData, opts: { ordered?: boolean } = {}): string {
  if (comments.size === 0) {
    const fast = fastEmit(value, rootCtx, header, opts);
    if (fast !== undefined) return fast;
  }
  const doc = buildDoc(value, rootCtx, comments);
  return serializeDoc(doc, rootCtx, header);
}

/** All identity paths present in a value (for comment ownership). */
export function collectPaths(value: unknown, rootCtx: string): Set<string> {
  const out = new Set<string>(['']);
  const walk = (v: unknown, d: Desc, path: string) => {
    const { ctx } = kindOf(d, v);
    if (Array.isArray(v)) {
      const ids = elementIds(ctx, d.key, v);
      v.forEach((el, i) => { const p = je(path, ids[i]!); out.add(p); walk(el, elemDesc(ctx), p); });
    } else if (isPlainObject(v)) {
      for (const [k, x] of Object.entries(v)) { const p = jk(path, k); out.add(p); walk(x, childDesc(ctx, k), p); }
    }
  };
  if (value !== undefined) walk(value, rootDesc(rootCtx), '');
  return out;
}

/** Split an identity path into its steps (map keys and element ids), using the escaping rules of DD §6.2.3. */
export function splitIdPath(path: string): ({ key: string } | { id: string })[] {
  if (path === '') return [];
  const out: ({ key: string } | { id: string })[] = [];
  for (const seg of path.split('/')) {
    // segment = key-token followed by zero or more [id] groups; key-tokens escape '[' and ']', ids escape ']'
    const b = seg.indexOf('[');
    const keyTok = b < 0 ? seg : seg.slice(0, b);
    if (keyTok !== '' || b !== 0) out.push({ key: unescKey(keyTok) });
    let rest = b < 0 ? '' : seg.slice(b);
    while (rest.startsWith('[')) {
      const close = rest.indexOf(']');
      out.push({ id: unescId(rest.slice(1, close)) });
      rest = rest.slice(close + 1);
    }
  }
  return out;
}
function unescKey(k: string): string { return k.replace(/~3/g, ']').replace(/~2/g, '[').replace(/~1/g, '/').replace(/~0/g, '~'); }
function unescId(k: string): string { return k.replace(/~3/g, ']').replace(/~1/g, '/').replace(/~0/g, '~'); }

/** Read the node at an identity path (undefined when absent). */
export function getByIdPath(value: unknown, rootCtx: string, path: string): unknown {
  let cur = value;
  let d = rootDesc(rootCtx);
  for (const step of splitIdPath(path)) {
    if (cur === undefined) return undefined;
    const { ctx } = kindOf(d, cur);
    if ('key' in step) {
      if (!isPlainObject(cur)) return undefined;
      cur = cur[step.key];
      d = childDesc(ctx, step.key);
    } else {
      if (!Array.isArray(cur)) return undefined;
      const ids = elementIds(ctx, d.key, cur);
      const i = ids.indexOf(step.id);
      cur = i < 0 ? undefined : cur[i];
      d = elemDesc(ctx);
    }
  }
  return cur;
}

/** Remove the listed identity paths from a value (used by the resolution check to compare "everything else"). */
export function withoutPaths(value: unknown, rootCtx: string, paths: string[]): unknown {
  const drop = new Set(paths);
  if (drop.has('')) return null;
  const walk = (v: unknown, d: Desc, path: string): unknown => {
    const { ctx } = kindOf(d, v);
    if (Array.isArray(v)) {
      const ids = elementIds(ctx, d.key, v);
      const out: unknown[] = [];
      v.forEach((el, i) => { const p = joinElement(path, ids[i]!); if (!drop.has(p)) out.push(walk(el, elemDesc(ctx), p)); });
      return out;
    }
    if (isPlainObject(v)) {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) { const p = joinKey(path, k); if (!drop.has(p)) out[k] = walk(x, childDesc(ctx, k), p); }
      return out;
    }
    return v;
  };
  return walk(value, rootDesc(rootCtx), '');
}
