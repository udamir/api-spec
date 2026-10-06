/**
 * State difference → migration changes: semantic operations where the catalogue covers the difference, JSON Patch
 * (with `test` preconditions and identity selectors) otherwise. Used by `migrate fix --write` (MI-006 view splits),
 * `revert` (when an operation has no semantic inverse) and the coverage measurements (E-64).
 */
import { posix } from 'node:path';
import { canonicalJson, clone, codePointCompare, isPlainObject } from '../util/canon.ts';
import { cloneState, type Prim, type TreeState } from '../change/state.ts';
import { classifyModel, parseRoute } from '../layout/tree.ts';
import type { Change } from './types.ts';
import type { ChangeSpec } from './ops/base.ts';
import { diffPrims, setAt } from './idpath.ts';
import { ctxOf, entitiesOf, operationIdOfFile, routeText, stripDerived, viewRefOf } from './model.ts';
import { idPathToPointer, type PatchOp } from './ops/lowlevel.ts';
import { compile } from './normalize.ts';
import { treeDigest } from './workspace.ts';

/** Primitives of one file as JSON Patch with `test` before every replace and remove (so revert has an inverse). */
export function primsToJsonPatch(s: TreeState, file: string, prims: Prim[]): ChangeSpec {
  const ops: PatchOp[] = [];
  let cur = s.files.get(file)?.value;
  const ctx = ctxOf(s, file);
  for (const p of prims) {
    const ptr = p.path === '' ? '' : idPathToPointer(cur, ctx, p.path);
    if (p.op === 'add') ops.push({ op: 'add', path: ptr, value: clone(p.after) });
    else if (p.op === 'remove') ops.push({ op: 'test', path: ptr, value: clone(p.before) }, { op: 'remove', path: ptr });
    else ops.push({ op: 'test', path: ptr, value: clone(p.before) }, { op: 'replace', path: ptr, value: clone(p.after) });
    if (p.path === '') cur = p.op === 'remove' ? undefined : clone(p.after);
    else { const r = setAt(cur, ctx, p.path, p.op === 'remove' ? undefined : clone(p.after)); if (r.ok) cur = r.value; }
  }
  return { op: 'jsonPatch', args: { file, ops } };
}

const ENTITY_META = new Set(['title', 'description', 'x-aspec-unique']);

function entityChanges(name: string, a: Record<string, unknown>, b: Record<string, unknown>): { specs: ChangeSpec[]; rest: boolean } {
  const specs: ChangeSpec[] = [];
  let rest = false;
  const pa = isPlainObject(a.properties) ? a.properties : {}, pb = isPlainObject(b.properties) ? b.properties : {};
  for (const k of Object.keys(pa)) if (!(k in pb)) specs.push({ op: 'removeField', args: { entity: name, field: k, force: true } });
  for (const k of Object.keys(pb)) {
    if (!(k in pa)) specs.push({ op: 'addField', args: { entity: name, field: k, schema: clone(pb[k]) } });
    else if (canonicalJson(pa[k]) !== canonicalJson(pb[k])) specs.push({ op: 'changeField', args: { entity: name, field: k, schema: clone(pb[k]) } });
  }
  const meta: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (k === 'properties' || k === 'x-aspec-rev' || k === 'x-aspec-entity') continue;
    if (canonicalJson(a[k] ?? null) === canonicalJson(b[k] ?? null)) continue;
    if (ENTITY_META.has(k)) meta[k === 'x-aspec-unique' ? 'unique' : k] = b[k] ?? null;
    else rest = true;
  }
  if (Object.keys(meta).length) specs.push({ op: 'setEntityMeta', args: { entity: name, ...meta } });
  if (canonicalJson(a['x-aspec-entity'] ?? null) !== canonicalJson(b['x-aspec-entity'] ?? null)) rest = true;
  return { specs, rest };
}

/** `{$ref: view}` or `{type: array, items: {$ref: view}}` → the embedded view reference. */
function embedded(viewFile: string, v: unknown): { target: string; array: boolean } | undefined {
  if (!isPlainObject(v)) return undefined;
  const ref = typeof v.$ref === 'string' && Object.keys(v).length === 1 ? v.$ref : v.type === 'array' && isPlainObject(v.items) && typeof v.items.$ref === 'string' && Object.keys(v).length === 2 && Object.keys(v.items).length === 1 ? v.items.$ref as string : undefined;
  if (!ref) return undefined;
  const target = viewRefOf(posix.normalize(posix.join(posix.dirname(viewFile), ref)));
  return target ? { target, array: !('$ref' in v) } : undefined;
}

function viewChanges(view: string, a: unknown, b: unknown, file = ''): { specs: ChangeSpec[]; rest: boolean } {
  const specs: ChangeSpec[] = [];
  const oa = isPlainObject(a) && Array.isArray(a.allOf) ? a.allOf : undefined, ob = isPlainObject(b) && Array.isArray(b.allOf) ? b.allOf : undefined;
  if (!oa || !ob || canonicalJson(oa[0]) !== canonicalJson(ob[0]) || oa.length > 2 || ob.length > 2 || Object.keys(a as object).length !== 1 || Object.keys(b as object).length !== 1) return { specs, rest: true };
  const xa = isPlainObject(oa[1]) ? oa[1] : {}, xb = isPlainObject(ob[1]) ? ob[1] : {};
  for (const k of new Set([...Object.keys(xa), ...Object.keys(xb)])) if (k !== 'required' && k !== 'properties' && canonicalJson(xa[k] ?? null) !== canonicalJson(xb[k] ?? null)) return { specs, rest: true };
  const ra = Array.isArray(xa.required) ? xa.required as string[] : [], rb = Array.isArray(xb.required) ? xb.required as string[] : [];
  const pa = isPlainObject(xa.properties) ? xa.properties : {}, pb = isPlainObject(xb.properties) ? xb.properties : {};
  for (const k of new Set([...Object.keys(pa), ...Object.keys(pb)])) {
    const x = pa[k], y = pb[k];
    if (canonicalJson(x ?? null) === canonicalJson(y ?? null)) continue;
    const emb = embedded(file, y);
    if (emb && (x === undefined || embedded(file, x))) { specs.push({ op: 'embedView', args: { view, property: k, target: emb.target, ...(emb.array ? { array: true } : {}), ...(x !== undefined ? { replace: true } : {}) } }); continue; }
    if (y === false) specs.push({ op: 'excludeField', args: { view, field: k } });
    else if (x === false && y === undefined) specs.push({ op: 'exposeField', args: { view, field: k } });
    else if (isPlainObject(y) && !('$ref' in y) && !('items' in y) && (x === undefined || x === false || isPlainObject(x))) {
      if (x === false) specs.push({ op: 'exposeField', args: { view, field: k } });
      const xx = isPlainObject(x) ? x : {};
      const set: Record<string, unknown> = {};
      for (const kw of new Set([...Object.keys(xx), ...Object.keys(y)])) if (canonicalJson(xx[kw] ?? null) !== canonicalJson(y[kw] ?? null)) set[kw] = y[kw] ?? null;
      specs.push({ op: 'tightenInView', args: { view, field: k, set } });
    } else if (isPlainObject(x) && y === undefined) specs.push({ op: 'tightenInView', args: { view, field: k, set: Object.fromEntries(Object.keys(x).map((kw) => [kw, null])) } });
    else return { specs: [], rest: true };
  }
  for (const f of ra) if (!rb.includes(f)) specs.push({ op: 'unrequireField', args: { view, field: f } });
  for (const f of rb) if (!ra.includes(f)) specs.push({ op: 'requireField', args: { view, field: f } });
  return { specs, rest: false };
}

/**
 * Changes that turn `a` into `b`. Semantic per file where possible; a file whose semantic changes do not reproduce
 * `b` exactly falls back to JSON Patch. The result is verified by compiling it on `a`.
 */
export async function diffToChanges(a: TreeState, b: TreeState, opts: { idPrefix?: string; semantic?: boolean } = {}): Promise<{ changes: Change[]; lowLevel: number; semantic: number; exact: boolean }> {
  const files = [...new Set([...a.files.keys(), ...b.files.keys()])].sort(codePointCompare)
    .filter((f) => canonicalJson(stripDerived(a.files.get(f)?.value ?? null)) !== canonicalJson(stripDerived(b.files.get(f)?.value ?? null)));
  const specs: ChangeSpec[] = [];
  const entsB = entitiesOf(b);
  const handled = new Set<string>();
  // new entities with their views and examples
  if (opts.semantic !== false) {
    for (const [name, e] of entsB) {
      if (a.files.has(e.file)) continue;
      const v = clone(stripDerived(b.files.get(e.file)!.value)) as Record<string, unknown>;
      delete v['x-aspec-entity'];
      specs.push({ op: 'createEntity', args: { entity: name, schema: v } });
      handled.add(e.file);
      const ex = `${e.dir}/examples.yaml`;
      if (b.files.has(ex) && !a.files.has(ex)) { (specs[specs.length - 1]!.args as Record<string, unknown>).examples = clone(b.files.get(ex)!.value); handled.add(ex); }
    }
  }
  for (const f of files) {
    if (handled.has(f)) continue;
    const x = a.files.get(f)?.value, y = b.files.get(f)?.value;
    const kind = (b.files.get(f) ?? a.files.get(f))!.kind;
    let done = false;
    if (opts.semantic !== false) {
      if (kind === 'entity-view' && x === undefined) { specs.push({ op: 'createView', args: { view: viewRefOf(f)!, schema: clone(stripDerived(y)) } }); done = true; }
      else if (kind === 'entity-view' && y === undefined) { specs.push({ op: 'deleteView', args: { view: viewRefOf(f)! } }); done = true; }
      else if (kind === 'entity-view') { const r = viewChanges(viewRefOf(f)!, x, y, f); if (!r.rest) { specs.push(...r.specs); done = true; } }
      else if (kind === 'entity' && x !== undefined && y !== undefined) {
        const name = classifyModel(f).entity!;
        const r = entityChanges(name, stripDerived(x) as Record<string, unknown>, stripDerived(y) as Record<string, unknown>);
        if (!r.rest) { specs.push(...r.specs); done = true; }
      } else if (kind === 'operation' && x === undefined && isPlainObject(y)) {
        const route = parseRoute(y);
        if (route) {
          const op = clone(stripDerived(y)) as Record<string, unknown>;
          delete op['x-aspec-route'];
          specs.push({ op: 'createEndpoint', args: { route: routeText(route), operationId: operationIdOfFile(b, f), operation: op } });
          done = true;
        }
      } else if (kind === 'entity-examples' && isPlainObject(x) && isPlainObject(y)) {
        const name = classifyModel(f).entity!;
        const order = [...Object.keys(x).filter((k) => k in y), ...Object.keys(y).filter((k) => !(k in x))];
        if (order.join('\u0000') === Object.keys(y).join('\u0000')) {
          for (const r of Object.keys(x)) if (!(r in y)) specs.push({ op: 'removeExample', args: { entity: name, record: r } });
          for (const r of Object.keys(y)) if (canonicalJson(x[r] ?? null) !== canonicalJson(y[r])) specs.push({ op: 'setExample', args: { entity: name, record: r, value: clone(y[r]) } });
          done = true;
        }
      } else if (kind === 'shared-enum' && isPlainObject(x) && isPlainObject(y) && Array.isArray(x.enum) && Array.isArray(y.enum) && canonicalJson({ ...x, enum: 0 }) === canonicalJson({ ...y, enum: 0 })) {
        const name = posix.basename(f, '.yaml');
        const xa = x.enum.map((v) => canonicalJson(v)), ya = y.enum.map((v) => canonicalJson(v));
        for (const [i, v] of x.enum.entries()) if (!ya.includes(xa[i]!)) specs.push({ op: 'removeEnumValue', args: { enum: name, value: clone(v) } });
        for (const [i, v] of y.enum.entries()) if (!xa.includes(ya[i]!)) specs.push({ op: 'addEnumValue', args: { enum: name, value: clone(v) } });
        done = true;
      }
    }
    if (!done) {
      const tmp = cloneState(a);
      const prims = x === undefined ? [{ file: f, path: '', op: 'add' as const, after: clone(y) }] : y === undefined ? [{ file: f, path: '', op: 'remove' as const, before: clone(x) }] : diffPrims(f, x, y, ctxOf(b, f));
      specs.push(primsToJsonPatch(tmp, f, prims));
    }
  }
  const prefix = opts.idPrefix ?? 'c';
  let changes: Change[] = specs.map((sp, i) => ({ id: `${prefix}${i + 1}`, ...sp }));
  // verify; fall back to JSON Patch per file when the semantic form is not exact
  let exact = false;
  const r = await compile(a, changes);
  if (!r.failures.length && treeDigest(stripState(r.state)) === treeDigest(stripState(b))) exact = true;
  else if (opts.semantic !== false) {
    const low = await diffToChanges(a, b, { ...opts, semantic: false });
    changes = low.changes;
    exact = low.exact;
  }
  const lowLevel = changes.filter((c) => c.op === 'jsonPatch').length;
  return { changes, lowLevel, semantic: changes.length - lowLevel, exact };
}

function stripState(s: TreeState): TreeState {
  const c = cloneState(s);
  for (const f of c.files.values()) f.value = stripDerived(f.value);
  return c;
}

export { stripState };
