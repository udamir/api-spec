/**
 * Low-level formats (Migrations design §4): JSON Patch (RFC 6902) on tree files with identity selectors for array
 * members (`/parameters/@[in=query,name=limit]`), JSON Merge Patch (RFC 7396, normalized to JSON Patch with `test`
 * against the base value) and OpenAPI Overlay 1.0 (JSONPath targets on the effective document, mapped back to tree
 * files through the origin index of `assemble`).
 */
import { canonicalJson, clone, escapePointer, isPlainObject, parsePointer, pointerOf } from '../../util/canon.ts';
import { rootContextForKind } from '../../oas/context.ts';
import type { TreeState } from '../../change/state.ts';
import { assemble } from '../../assemble/assemble.ts';
import { treeOf } from '../../entity/version.ts';
import { childDesc, elemDesc, elementIds, kindOf, rootDesc, splitIdPath, type Desc } from '../../merge/model.ts';
import { ctxOf, stripDerived } from '../model.ts';
import { OpError, type OpCtx, type OpDef } from './base.ts';

export interface PatchOp { op: 'add' | 'remove' | 'replace' | 'move' | 'copy' | 'test'; path: string; from?: string; value?: unknown }

// ---------------------------------------------------------------------------------------------------------------
// identity selectors

/** Selector of an element for a JSON Pointer segment: `@[in=query,name=limit]`, `@[name=x]`, `@[=<json>]` (value elements). */
export function selectorOf(ctx: string, el: unknown): string | undefined {
  if (ctx === 'list<Parameter>' && isPlainObject(el)) return typeof el.$ref === 'string' ? `@[$ref=${el.$ref}]` : `@[in=${String(el.in)},name=${String(el.name)}]`;
  if (ctx === 'list<Server>' && isPlainObject(el)) return `@[url=${String(el.url)}]`;
  if (ctx === 'list<Tag>' && isPlainObject(el)) return `@[name=${String(el.name)}]`;
  if (['Enum', 'Set', 'OpTags', 'XExamples'].includes(ctx)) return `@[=${canonicalJson(el)}]`;
  return undefined;
}

function matches(sel: string, el: unknown): boolean {
  const body = sel.slice(2, -1);
  if (body.startsWith('=')) return canonicalJson(el) === canonicalJson(JSON.parse(body.slice(1)));
  if (!isPlainObject(el)) return false;
  return body.split(',').every((kv) => { const i = kv.indexOf('='); return String(el[kv.slice(0, i)]) === kv.slice(i + 1); });
}

interface Resolved { segs: (string | number)[]; ok: boolean }

/** Resolve selectors in a pointer against a value: `@[…]` → index (or `-`/index for an add of a new element). */
export function resolveSelectors(value: unknown, rootCtx: string, pointer: string, forAdd = false): Resolved {
  const raw = pointer === '' ? [] : pointer.split('/').slice(1).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  const segs: (string | number)[] = [];
  let cur = value;
  let d: Desc = rootDesc(rootCtx);
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i]!;
    const last = i === raw.length - 1;
    const { ctx } = kindOf(d, cur);
    if (Array.isArray(cur)) {
      let idx: number;
      if (s.startsWith('@[') && s.endsWith(']')) {
        idx = cur.findIndex((el) => matches(s, el));
        if (idx < 0) { if (last && forAdd) { segs.push('-'); return { segs, ok: true }; } return { segs, ok: false }; }
      } else if (s === '-') { segs.push('-'); return { segs, ok: last }; }
      else if (/^\d+$/.test(s)) idx = Number(s);
      else return { segs, ok: false };
      segs.push(idx);
      d = elemDesc(ctx);
      cur = cur[idx];
    } else {
      segs.push(s);
      d = childDesc(ctx, s);
      cur = isPlainObject(cur) ? cur[s] : undefined;
    }
  }
  return { segs, ok: true };
}

/** Rewrite positional segments into keyed arrays as identity selectors (§4: a patch survives reordering). */
export function toSelectorPointer(value: unknown, rootCtx: string, pointer: string): string {
  const raw = pointer === '' ? [] : pointer.split('/').slice(1).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  const out: string[] = [];
  let cur = value;
  let d: Desc = rootDesc(rootCtx);
  for (const s of raw) {
    const { ctx } = kindOf(d, cur);
    if (Array.isArray(cur) && /^\d+$/.test(s) && Number(s) < cur.length) {
      const el = cur[Number(s)];
      out.push(escapePointer(selectorOf(ctx, el) ?? s));
      d = elemDesc(ctx);
      cur = el;
    } else if (Array.isArray(cur)) {
      out.push(escapePointer(s));
      const idx = s.startsWith('@[') ? cur.findIndex((el) => matches(s, el)) : Number(s);
      d = elemDesc(ctx);
      cur = cur[idx];
    } else {
      out.push(escapePointer(s));
      d = childDesc(ctx, s);
      cur = isPlainObject(cur) ? cur[s] : undefined;
    }
  }
  return out.length ? '/' + out.join('/') : '';
}

/** Identity path (change model) → JSON Pointer with selectors. */
export function idPathToPointer(value: unknown, rootCtx: string, idPath: string): string {
  const out: string[] = [];
  let cur = value;
  let d: Desc = rootDesc(rootCtx);
  for (const step of splitIdPath(idPath)) {
    const { ctx } = kindOf(d, cur);
    if ('key' in step) { out.push(escapePointer(step.key)); d = childDesc(ctx, step.key); cur = isPlainObject(cur) ? cur[step.key] : undefined; continue; }
    const arr = Array.isArray(cur) ? cur : [];
    const m = /^i:(\d+)$/.exec(step.id);
    const ids = elementIds(ctx, d.key, arr);
    const idx = m && !ids.includes(step.id) ? Number(m[1]) : ids.indexOf(step.id);
    const el = arr[idx];
    out.push(escapePointer(idx >= 0 && el !== undefined ? (selectorOf(ctx, el) ?? String(idx)) : m ? m[1]! : '-'));
    d = elemDesc(ctx);
    cur = el;
  }
  return out.length ? '/' + out.join('/') : '';
}

// ---------------------------------------------------------------------------------------------------------------
// JSON Patch on values

function getSegs(v: unknown, segs: (string | number)[]): unknown {
  let cur = v;
  for (const s of segs) cur = Array.isArray(cur) ? cur[s as number] : isPlainObject(cur) ? (Object.prototype.hasOwnProperty.call(cur, s) ? cur[s as string] : undefined) : undefined;
  return cur;
}

function applyOne(doc: unknown, rootCtx: string, op: PatchOp): { doc: unknown; deleted?: boolean } {
  const res = (p: string, forAdd = false) => {
    const r = resolveSelectors(doc, rootCtx, p, forAdd);
    if (!r.ok) throw new OpError('missing', `path ${p} does not resolve`);
    return r.segs;
  };
  const put = (target: unknown, segs: (string | number)[], value: unknown, mode: 'add' | 'replace'): unknown => {
    if (!segs.length) return clone(value);
    const top = clone(target);
    const parent = getSegs(top, segs.slice(0, -1));
    const last = segs[segs.length - 1]!;
    if (Array.isArray(parent)) {
      if (last === '-') { if (mode === 'replace') throw new OpError('missing', 'replace needs an existing element'); parent.push(clone(value)); }
      else {
        const i = Number(last);
        if (mode === 'add') { if (i > parent.length) throw new OpError('missing', 'array index out of range'); parent.splice(i, 0, clone(value)); }
        else { if (i >= parent.length) throw new OpError('missing', 'array index out of range'); parent[i] = clone(value); }
      }
    } else if (isPlainObject(parent)) {
      if (mode === 'replace' && !(String(last) in parent)) throw new OpError('missing', `member ${String(last)} does not exist`);
      parent[String(last)] = clone(value);
    } else throw new OpError('missing', 'the parent does not exist');
    return top;
  };
  const del = (target: unknown, segs: (string | number)[]): unknown => {
    const top = clone(target);
    const parent = getSegs(top, segs.slice(0, -1));
    const last = segs[segs.length - 1]!;
    if (Array.isArray(parent)) { const i = Number(last); if (i >= parent.length) throw new OpError('missing', 'array index out of range'); parent.splice(i, 1); }
    else if (isPlainObject(parent)) { if (!(String(last) in parent)) throw new OpError('missing', `member ${String(last)} does not exist`); delete parent[String(last)]; }
    else throw new OpError('missing', 'the parent does not exist');
    return top;
  };
  switch (op.op) {
    case 'test': {
      const segs = res(op.path);
      const cur = getSegs(doc, segs);
      // derived values (revision stamps) are never part of authored content (§3), so a test ignores them
      if (cur === undefined || canonicalJson(stripDerived(cur)) !== canonicalJson(stripDerived(op.value))) throw new OpError('precondition', `test failed at ${op.path}`, undefined, { current: cur, expected: op.value });
      return { doc };
    }
    case 'add': {
      if (op.path === '') return { doc: clone(op.value) };
      const segs = res(op.path, true);
      return { doc: put(doc, segs, op.value, 'add') };
    }
    case 'replace': {
      if (op.path === '') { if (doc === undefined) throw new OpError('missing', 'the file does not exist'); return { doc: clone(op.value) }; }
      const segs = res(op.path);
      if (getSegs(doc, segs) === undefined) throw new OpError('missing', `path ${op.path} does not exist`);
      return { doc: put(doc, segs, op.value, 'replace') };
    }
    case 'remove': {
      if (op.path === '') { if (doc === undefined) throw new OpError('missing', 'the file does not exist'); return { doc: undefined, deleted: true }; }
      return { doc: del(doc, res(op.path)) };
    }
    case 'move': case 'copy': {
      if (op.from === undefined) throw new OpError('invalid', `${op.op} needs from`);
      const fs = res(op.from);
      const v = getSegs(doc, fs);
      if (v === undefined) throw new OpError('missing', `path ${op.from} does not exist`);
      const d1 = op.op === 'move' ? del(doc, fs) : doc;
      const r = resolveSelectors(d1, rootCtx, op.path, true);
      if (!r.ok) throw new OpError('missing', `path ${op.path} does not resolve`);
      return { doc: put(d1, r.segs, v, 'add') };
    }
  }
  throw new OpError('invalid', `unknown JSON Patch operation ${(op as PatchOp).op}`);
}

export function applyJsonPatch(doc: unknown, rootCtx: string, ops: PatchOp[]): { doc: unknown; deleted: boolean } {
  let cur = doc;
  let deleted = false;
  for (const op of ops) { const r = applyOne(cur, rootCtx, op); cur = r.doc; deleted = !!r.deleted; }
  return { doc: cur, deleted };
}

function patchOps(a: Record<string, unknown>): PatchOp[] {
  if (!Array.isArray(a.ops)) throw new OpError('invalid', 'argument ops must be a list of JSON Patch operations');
  return a.ops.map((o) => {
    if (!isPlainObject(o) || typeof o.op !== 'string' || typeof o.path !== 'string' || !['add', 'remove', 'replace', 'move', 'copy', 'test'].includes(o.op)) throw new OpError('invalid', 'invalid JSON Patch operation');
    return o as unknown as PatchOp;
  });
}

const jsonPatch: OpDef = {
  name: 'jsonPatch', area: 'low-level', required: ['file', 'ops'], lowLevel: true,
  target: (a) => `file:${a.file}`,
  apply(ctx, a) {
    const file = String(a.file);
    const r = applyJsonPatch(ctx.s.files.get(file)?.value, ctxOf(ctx.s, file), patchOps(a));
    if (r.deleted || r.doc === undefined) { if (ctx.has(file)) ctx.del(file); }
    else ctx.put(file, r.doc);
  },
};

/** RFC 7396 merge patch → JSON Patch with `test` against the base value (§4). */
export function mergePatchToJsonPatch(base: unknown, patch: unknown, pointer = ''): PatchOp[] {
  if (!isPlainObject(patch)) return base === undefined ? [{ op: 'add', path: pointer, value: clone(patch) }] : [{ op: 'test', path: pointer, value: clone(base) }, { op: 'replace', path: pointer, value: clone(patch) }];
  if (!isPlainObject(base)) {
    const value = stripNulls(patch);
    return base === undefined ? [{ op: 'add', path: pointer, value }] : [{ op: 'test', path: pointer, value: clone(base) }, { op: 'replace', path: pointer, value }];
  }
  const out: PatchOp[] = [];
  for (const [k, v] of Object.entries(patch)) {
    const p = `${pointer}/${escapePointer(k)}`;
    if (v === null) { if (k in base) out.push({ op: 'test', path: p, value: clone(base[k]) }, { op: 'remove', path: p }); continue; }
    if (isPlainObject(v) && isPlainObject(base[k])) { out.push(...mergePatchToJsonPatch(base[k], v, p)); continue; }
    if (k in base) { if (canonicalJson(base[k]) !== canonicalJson(v)) out.push({ op: 'test', path: p, value: clone(base[k]) }, { op: 'replace', path: p, value: stripNulls(v) }); }
    else out.push({ op: 'add', path: p, value: stripNulls(v) });
  }
  return out;
}

function stripNulls(v: unknown): unknown {
  if (!isPlainObject(v)) return clone(v);
  const o: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) if (x !== null) o[k] = stripNulls(x);
  return o;
}

const mergePatch: OpDef = {
  name: 'mergePatch', area: 'low-level', required: ['file', 'patch'], lowLevel: true,
  target: (a) => `file:${a.file}`,
  apply(ctx, a) {
    const file = String(a.file);
    const base = ctx.s.files.get(file)?.value;
    const ops = mergePatchToJsonPatch(base, a.patch);
    const r = applyJsonPatch(base, ctxOf(ctx.s, file), ops);
    if (r.doc === undefined) throw new OpError('invalid', 'a merge patch cannot delete a file');
    ctx.put(file, r.doc);
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Overlay (JSONPath subset: $, .name, ['name'], [n], [*], .*, ..name, [?(@.k == 'v')] with && )

type PathSeg = { t: 'key'; k: string } | { t: 'idx'; i: number } | { t: 'all' } | { t: 'desc'; k: string } | { t: 'filter'; conds: [string[], unknown][] };

export function parseJsonPath(expr: string): PathSeg[] {
  if (!expr.startsWith('$')) throw new OpError('invalid', `JSONPath must start with $: ${expr}`);
  const out: PathSeg[] = [];
  let i = 1;
  const ident = () => { const m = /^[A-Za-z0-9_$\-]+/.exec(expr.slice(i)); if (!m) throw new OpError('invalid', `bad JSONPath at ${i}: ${expr}`); i += m[0].length; return m[0]; };
  while (i < expr.length) {
    if (expr.startsWith('..', i)) { i += 2; out.push({ t: 'desc', k: ident() }); continue; }
    if (expr[i] === '.') { i++; if (expr[i] === '*') { i++; out.push({ t: 'all' }); } else out.push({ t: 'key', k: ident() }); continue; }
    if (expr[i] === '[') {
      const end = findClose(expr, i);
      const body = expr.slice(i + 1, end).trim();
      i = end + 1;
      if (body === '*') out.push({ t: 'all' });
      else if (/^-?\d+$/.test(body)) out.push({ t: 'idx', i: Number(body) });
      else if (/^(['"]).*\1$/.test(body)) out.push({ t: 'key', k: body.slice(1, -1).replace(/\\(['"\\])/g, '$1') });
      else if (body.startsWith('?')) {
        let f = body.slice(1).trim();
        if (f.startsWith('(') && f.endsWith(')')) f = f.slice(1, -1);
        const conds: [string[], unknown][] = f.split('&&').map((c) => {
          const m = /^\s*@((?:\.[A-Za-z0-9_$\-]+)+)\s*==\s*(.+?)\s*$/.exec(c);
          if (!m) throw new OpError('invalid', `unsupported JSONPath filter: ${c}`);
          const lit = m[2]!;
          const val = /^(['"]).*\1$/.test(lit) ? lit.slice(1, -1) : JSON.parse(lit);
          return [m[1]!.slice(1).split('.'), val];
        });
        out.push({ t: 'filter', conds });
      } else throw new OpError('invalid', `unsupported JSONPath segment [${body}]`);
      continue;
    }
    throw new OpError('invalid', `bad JSONPath at ${i}: ${expr}`);
  }
  return out;
}

function findClose(s: string, open: number): number {
  let q: string | undefined;
  for (let i = open + 1; i < s.length; i++) {
    const c = s[i]!;
    if (q) { if (c === '\\') i++; else if (c === q) q = undefined; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === ']') return i;
  }
  throw new OpError('invalid', `unclosed [ in JSONPath: ${s}`);
}

/** JSON Pointers of every node a JSONPath selects. */
export function evalJsonPath(doc: unknown, expr: string): string[] {
  let cur: { v: unknown; p: (string | number)[] }[] = [{ v: doc, p: [] }];
  for (const seg of parseJsonPath(expr)) {
    const next: { v: unknown; p: (string | number)[] }[] = [];
    for (const { v, p } of cur) {
      const kids = (): [string | number, unknown][] => Array.isArray(v) ? v.map((x, i) => [i, x]) : isPlainObject(v) ? Object.entries(v) : [];
      if (seg.t === 'key') { if (isPlainObject(v) && seg.k in v) next.push({ v: v[seg.k], p: [...p, seg.k] }); }
      else if (seg.t === 'idx') { if (Array.isArray(v)) { const i = seg.i < 0 ? v.length + seg.i : seg.i; if (i >= 0 && i < v.length) next.push({ v: v[i], p: [...p, i] }); } }
      else if (seg.t === 'all') for (const [k, x] of kids()) next.push({ v: x, p: [...p, k] });
      else if (seg.t === 'filter') {
        for (const [k, x] of kids()) {
          if (seg.conds.every(([path, val]) => { let c: unknown = x; for (const s of path) c = isPlainObject(c) ? c[s] : undefined; return c === val; })) next.push({ v: x, p: [...p, k] });
        }
      } else {
        const walk = (x: unknown, xp: (string | number)[]) => {
          if (isPlainObject(x)) { if (seg.k in x) next.push({ v: x[seg.k], p: [...xp, seg.k] }); for (const [k, y] of Object.entries(x)) walk(y, [...xp, k]); }
          else if (Array.isArray(x)) x.forEach((y, i) => walk(y, [...xp, i]));
        };
        walk(v, p);
      }
    }
    cur = next;
  }
  return cur.map((x) => pointerOf(x.p));
}

/** Overlay update: objects merged recursively, arrays appended, scalars replaced (Overlay 1.0 §4.4.3). */
function overlayMerge(target: unknown, update: unknown): unknown {
  if (Array.isArray(target)) return [...clone(target), ...(Array.isArray(update) ? clone(update) : [clone(update)])];
  if (isPlainObject(target) && isPlainObject(update)) {
    const out = clone(target) as Record<string, unknown>;
    for (const [k, v] of Object.entries(update)) out[k] = k in out ? overlayMerge(out[k], v) : clone(v);
    return out;
  }
  return clone(update);
}

export interface OverlayTarget { action: number; target: string; pointer: string; file: string; filePointer: string }

/** Map an overlay's targets to tree files (origin index of the assembled effective document). */
export async function overlayTargets(s: TreeState, actions: Record<string, unknown>[]): Promise<OverlayTarget[]> {
  const tree = await treeOf(s);
  const a = assemble(tree, { keepExampleRefs: true });
  const prefix = tree.root ? `${tree.root}/` : '';
  const out: OverlayTarget[] = [];
  actions.forEach((act, i) => {
    const target = String(act.target);
    const ptrs = evalJsonPath(a.doc, target);
    if (!ptrs.length) throw new OpError('missing', `overlay target ${target} selects nothing`);
    for (const p of ptrs) {
      const o = a.origins.lookup(p);
      if (!o || o.role === 'generated' || !o.file.startsWith(prefix)) throw new OpError('unsupported', `overlay target ${target} (${p}) cannot be attributed to a tree element`);
      out.push({ action: i, target, pointer: p, file: o.file.slice(prefix.length), filePointer: o.pointer });
    }
  });
  return out;
}

const overlay: OpDef = {
  name: 'overlay', area: 'low-level', required: ['actions'], optional: ['overlay', 'info'], lowLevel: true,
  target: () => 'overlay',
  async apply(ctx, a) {
    if (!Array.isArray(a.actions) || !a.actions.length || a.actions.some((x) => !isPlainObject(x) || typeof x.target !== 'string')) throw new OpError('invalid', 'argument actions must be a list of {target, update|remove}');
    const actions = a.actions as Record<string, unknown>[];
    for (const [i, act] of actions.entries()) {
      // each action sees the result of the previous ones
      const targets = (await overlayTargets(ctx.s, [act])).map((t) => ({ ...t, action: i }));
      for (const t of targets) {
        const doc = ctx.s.files.get(t.file)?.value;
        const segs = parsePointer(t.filePointer);
        let next: unknown;
        if (act.remove === true) next = applyJsonPatch(doc, rootContextForKind(ctx.s.files.get(t.file)!.kind), [{ op: 'remove', path: t.filePointer }]).doc;
        else if ('update' in act) {
          const cur = getSegs(doc, segs);
          const merged = overlayMerge(cur, act.update);
          next = segs.length ? applyJsonPatch(doc, 'Opaque', [{ op: cur === undefined ? 'add' : 'replace', path: t.filePointer, value: merged }]).doc : merged;
        } else throw new OpError('invalid', 'an overlay action needs update or remove: true');
        ctx.put(t.file, next);
      }
    }
  },
};

export const LOW_LEVEL_OPS: OpDef[] = [jsonPatch, mergePatch, overlay];

export function opCtxFile(ctx: OpCtx, file: string): unknown { return ctx.s.files.get(file)?.value; }
