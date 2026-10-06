/**
 * Element lookup on a `TreeState` (Migrations design §4: every change targets one element by identity): entities,
 * views, endpoints by route, schemas by name; relative references; resolved endpoints with their dependency closure
 * (for reach, revision stamps and `uses`, §6.4).
 */
import { posix } from 'node:path';
import { canonicalJson, clone, codePointCompare, getAt as getAtPointer, isPlainObject, parsePointer, sha256 } from '../util/canon.ts';
import { rootContextForKind } from '../oas/context.ts';
import { classifyFor, classifyModel, parseRoute, type Route, type TreeFileKind } from '../layout/tree.ts';
import { routeFolder } from '../layout/paths.ts';
import { cloneState, kindOfPath, type Prim, type TreeState } from '../change/state.ts';
import { getAt, setAt } from './idpath.ts';
import { orderValue } from '../normalize/order.ts';

export const DERIVED_KEYS = ['x-aspec-rev'] as const;

/** Copy of a value without derived keys (revision stamps), at any depth. */
export function stripDerived(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripDerived);
  if (!isPlainObject(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) if (!(DERIVED_KEYS as readonly string[]).includes(k)) out[k] = stripDerived(x);
  return out;
}

export function ctxOf(s: TreeState, file: string): string {
  const f = s.files.get(file);
  return rootContextForKind(f ? f.kind : kindOfPath(s, file));
}

// ---------------------------------------------------------------------------------------------------------------
// references

export function relRef(fromFile: string, toFile: string): string {
  const r = posix.relative(posix.dirname(fromFile), toFile);
  return r.startsWith('.') ? r : `./${r}`;
}

/** Resolve a `$ref` written in `fromFile` to a tree-relative file and fragment; undefined for internal refs and URLs. */
export function resolveRef(fromFile: string, ref: string): { file: string; frag?: string } | undefined {
  if (ref.startsWith('#') || /^[a-z]+:/i.test(ref)) return undefined;
  const hash = ref.indexOf('#');
  const p = hash < 0 ? ref : ref.slice(0, hash);
  const file = posix.normalize(posix.join(posix.dirname(fromFile), p));
  return hash < 0 ? { file } : { file, frag: ref.slice(hash + 1) };
}

/** Every relative `$ref` in a value: JSON path segments and the ref string. */
export function refsOf(v: unknown): { path: (string | number)[]; ref: string }[] {
  const out: { path: (string | number)[]; ref: string }[] = [];
  const walk = (x: unknown, path: (string | number)[]) => {
    if (Array.isArray(x)) { x.forEach((e, i) => walk(e, [...path, i])); return; }
    if (!isPlainObject(x)) return;
    for (const [k, e] of Object.entries(x)) {
      if (k === '$ref' && typeof e === 'string') out.push({ path, ref: e });
      else walk(e, [...path, k]);
    }
  };
  walk(v, []);
  return out;
}

function setRefAt(v: unknown, path: (string | number)[], ref: string): void {
  let cur = v as Record<string | number, unknown>;
  for (const s of path) cur = cur[s] as Record<string | number, unknown>;
  cur.$ref = ref;
}

/**
 * After files moved (`moves`: old path → new path, already applied to the state), rewrite every relative reference so
 * it points at the same target as before, from the referring file's new location. Returns the files changed.
 */
export function rewriteRefsAfterMoves(s: TreeState, moves: Map<string, string>, put?: (file: string, value: unknown) => void, skip?: Set<string>): string[] {
  const back = new Map([...moves].map(([a, b]) => [b, a]));
  const changed: string[] = [];
  for (const [file, f] of [...s.files]) {
    if (skip?.has(file)) continue;
    const oldFile = back.get(file) ?? file;
    const refs = refsOf(f.value);
    if (!refs.length) continue;
    let touched = false;
    let value = f.value;
    for (const r of refs) {
      const t = resolveRef(oldFile, r.ref);
      if (!t) continue;
      const target = moves.get(t.file) ?? t.file;
      const next = relRef(file, target) + (t.frag !== undefined ? `#${t.frag}` : '');
      if (next !== r.ref) {
        if (!touched) { value = clone(value); touched = true; }
        setRefAt(value, r.path, next);
      }
    }
    if (touched) { if (put) put(file, value); else f.value = value; changed.push(file); }
  }
  return changed.sort(codePointCompare);
}

/** Copy a file to a new location, rewriting its relative references (targets inside `moves` follow the copy). */
export function copyWithRefs(value: unknown, fromFile: string, toFile: string, moves: Map<string, string>): unknown {
  const v = clone(value);
  for (const r of refsOf(v)) {
    const t = resolveRef(fromFile, r.ref);
    if (!t) continue;
    const target = moves.get(t.file) ?? t.file;
    setRefAt(v, r.path, relRef(toFile, target) + (t.frag !== undefined ? `#${t.frag}` : ''));
  }
  return v;
}

/** Files that reference `target` (any fragment). */
export function referrers(s: TreeState, target: string): string[] {
  const out: string[] = [];
  for (const [file, f] of s.files) if (refsOf(f.value).some((r) => resolveRef(file, r.ref)?.file === target)) out.push(file);
  return out.sort(codePointCompare);
}

// ---------------------------------------------------------------------------------------------------------------
// elements

export interface EntityRef { name: string; file: string; dir: string }

export function entitiesOf(s: TreeState): Map<string, EntityRef> {
  const out = new Map<string, EntityRef>();
  for (const [rel, f] of s.files) {
    if (f.kind !== 'entity') continue;
    const c = classifyModel(rel);
    if (c.name) out.set(c.name, { name: c.name, file: rel, dir: posix.dirname(rel) });
  }
  return out;
}

/** Entity directory for a name: `CoreSymbol` → `model/CoreSymbol`, `CoreSymbolV2` → `model/v2/CoreSymbol`. */
export function entityDirFor(name: string): string {
  const m = /^(.+?)V(\d+)$/.exec(name);
  return m ? `model/v${m[2]}/${m[1]}` : `model/${name}`;
}
export function entityFileFor(name: string): string {
  const dir = entityDirFor(name);
  return `${dir}/${posix.basename(dir)}.yaml`;
}

/** `CoreSymbol/read`, `CoreSymbol/v2/read` or `CoreSymbolV2/read` → the view file. */
export function viewFileFor(s: TreeState, ref: string): string | undefined {
  const i = ref.indexOf('/');
  if (i < 0) {
    for (const [rel, f] of s.files) if (f.kind === 'entity-view' && classifyModel(rel).name === ref) return rel;
    return undefined;
  }
  const ent = entitiesOf(s).get(ref.slice(0, i));
  const dir = ent ? ent.dir : entityDirFor(ref.slice(0, i));
  return `${dir}/views/${ref.slice(i + 1)}.yaml`;
}

/** The `Entity/view` name of a view file. */
export function viewRefOf(rel: string): string | undefined {
  const m = /^model\/(?:(v\d+)\/)?([^/]+)\/views\/(.+)\.yaml$/.exec(rel);
  if (!m) return undefined;
  return `${m[2]}${m[1] ? m[1].toUpperCase() : ''}/${m[3]}`;
}

export function viewsOfEntity(s: TreeState, entity: string): string[] {
  const ent = entitiesOf(s).get(entity);
  if (!ent) return [];
  return [...s.files.keys()].filter((rel) => s.files.get(rel)!.kind === 'entity-view' && rel.startsWith(ent.dir + '/views/') && classifyModel(rel).entity === entity).sort(codePointCompare);
}

export interface EndpointRef { key: string; route: Route; file: string; operationId: string }

export function normalizeRouteText(r: string): string {
  const i = r.indexOf(' ');
  if (r.startsWith('webhook ')) return r;
  return i < 0 ? r : `${r.slice(0, i).toUpperCase()} ${r.slice(i + 1)}`;
}

export function routeText(r: Route): string {
  return r.kind === 'path' ? `${r.method.toUpperCase()} ${r.path}` : `webhook ${r.method.toUpperCase()} ${r.name}`;
}

export function operationIdOfFile(s: TreeState, rel: string): string {
  const c = classifyFor(rel, s.manifest.layout);
  return c.op ?? posix.basename(rel, '.yaml');
}

export function endpointsOf(s: TreeState): Map<string, EndpointRef> {
  const out = new Map<string, EndpointRef>();
  for (const [rel, f] of s.files) {
    if (f.kind !== 'operation') continue;
    const route = parseRoute(f.value);
    if (!route) continue;
    const key = routeText(route);
    out.set(key, { key, route, file: rel, operationId: operationIdOfFile(s, rel) });
  }
  return out;
}

export function endpointFor(s: TreeState, route: string): EndpointRef | undefined {
  return endpointsOf(s).get(normalizeRouteText(route));
}

/** Tree-relative file of a new operation for a route under the state's layout. */
export function operationFileFor(s: TreeState, route: string, operationId: string): string {
  const r = parseRoute({ 'x-aspec-route': normalizeRouteText(route) });
  if (!r || r.kind !== 'path') throw new Error(`invalid route: ${route}`);
  const layout = s.manifest.layout;
  if (layout.style === 'paths') return `${routeFolder(layout, { kind: 'path', path: r.path })}/${operationId}.yaml`;
  return `operations/${operationId}/operation.yaml`;
}

/** Schema files by component-like name (local schemas, shared enums/types/errors). */
export function schemaFileFor(s: TreeState, name: string): string | undefined {
  if (s.files.has(name)) return name;
  const hits: string[] = [];
  for (const [rel, f] of s.files) {
    if (!['local-schema', 'shared-enum', 'shared-type', 'shared-error', 'shared-exception', 'export'].includes(f.kind)) continue;
    if (posix.basename(rel, '.yaml') === name) hits.push(rel);
  }
  return hits.sort(codePointCompare)[0];
}

// ---------------------------------------------------------------------------------------------------------------
// resolved endpoints

export interface Resolved { key: string; file: string; operationId: string; digest: string; closure: Set<string>; value: unknown }

/** Inline every relative `$ref` (cycle-safe), dropping derived keys; collects the files visited. */
export function resolveValue(s: TreeState, file: string, v: unknown, closure: Set<string>, stack: string[] = []): unknown {
  if (Array.isArray(v)) return v.map((x) => resolveValue(s, file, x, closure, stack));
  if (!isPlainObject(v)) return v;
  if (typeof v.$ref === 'string') {
    const t = resolveRef(file, v.$ref);
    if (t) {
      const key = `${t.file}#${t.frag ?? ''}`;
      closure.add(t.file);
      const target = s.files.get(t.file);
      if (!target || stack.includes(key)) return { $ref: key };
      let tv: unknown = target.value;
      if (t.frag) { try { tv = getAtPointer(tv, parsePointer(t.frag)); } catch { tv = undefined; } }
      const inner = resolveValue(s, t.file, tv, closure, [...stack, key]);
      const siblings = Object.entries(v).filter(([k]) => k !== '$ref');
      if (siblings.length && isPlainObject(inner)) return { ...inner, ...Object.fromEntries(siblings.map(([k, x]) => [k, resolveValue(s, file, x, closure, stack)])) };
      return inner;
    }
  }
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if ((DERIVED_KEYS as readonly string[]).includes(k)) continue;
    out[k] = resolveValue(s, file, x, closure, stack);
  }
  return out;
}

/** Every endpoint with its resolved value (refs inlined, derived keys dropped), digest and dependency closure. */
export function resolvedEndpointsOf(s: TreeState): Map<string, Resolved> {
  const out = new Map<string, Resolved>();
  for (const e of [...endpointsOf(s).values()].sort((a, b) => codePointCompare(a.key, b.key))) {
    const closure = new Set<string>([e.file]);
    const value = resolveValue(s, e.file, s.files.get(e.file)!.value, closure);
    out.set(e.key, { key: e.key, file: e.file, operationId: e.operationId, digest: sha256(canonicalJson(value)), closure, value });
  }
  return out;
}

/** Endpoints whose dependency closure contains one of the files. */
export function endpointsReaching(res: Map<string, Resolved>, files: Iterable<string>): string[] {
  const set = new Set(files);
  return [...res.values()].filter((r) => [...r.closure].some((f) => set.has(f))).map((r) => r.key).sort(codePointCompare);
}

// ---------------------------------------------------------------------------------------------------------------
// applying primitives with positional identities

export interface PrimFailure { prim: Prim; reason: 'missing-file' | 'file-exists' | 'precondition' | 'missing-parent' | 'not-addressable'; current?: unknown }

/** Apply primitives (mutates the state). With `check`, every `before` must match (derived keys ignored). */
export function applyChangePrims(s: TreeState, prims: Prim[], opts: { check?: boolean } = {}): PrimFailure[] {
  const check = opts.check !== false;
  const failures: PrimFailure[] = [];
  const same = (a: unknown, b: unknown) => canonicalJson(stripDerived(a)) === canonicalJson(stripDerived(b));
  for (const p of prims) {
    const f = s.files.get(p.file);
    if (p.path === '') {
      if (p.op === 'add') {
        if (f && check) { failures.push({ prim: p, reason: 'file-exists', current: f.value }); continue; }
        s.files.set(p.file, { kind: kindOfPath(s, p.file), value: orderValue(clone(p.after), rootContextForKind(kindOfPath(s, p.file))) });
      } else {
        if (!f) { failures.push({ prim: p, reason: 'missing-file' }); continue; }
        if (check && !same(f.value, p.before)) { failures.push({ prim: p, reason: 'precondition', current: f.value }); continue; }
        if (p.op === 'remove') s.files.delete(p.file);
        else s.files.set(p.file, { kind: f.kind, value: orderValue(clone(p.after), rootContextForKind(f.kind)) });
      }
      continue;
    }
    if (!f) { failures.push({ prim: p, reason: 'missing-file' }); continue; }
    const ctx = rootContextForKind(f.kind);
    const cur = getAt(f.value, ctx, p.path);
    if (check) {
      if (p.op === 'add' && cur !== undefined) { failures.push({ prim: p, reason: 'precondition', current: cur }); continue; }
      if (p.op !== 'add' && !same(cur, p.before)) { failures.push({ prim: p, reason: 'precondition', current: cur }); continue; }
    }
    const r = setAt(f.value, ctx, p.path, p.op === 'remove' ? undefined : clone(p.after));
    if (!r.ok) { failures.push({ prim: p, reason: r.reason }); continue; }
    // state values are kept in canonical order (what the serializer writes and a load reads back)
    f.value = orderValue(r.value, ctx);
  }
  return failures;
}

/** Inverse primitives (reverse order, add ↔ remove, replace swapped). Exact on the state the primitives produced. */
export function invertPrims(prims: Prim[]): Prim[] {
  return [...prims].reverse().map((p) => p.op === 'add' ? { file: p.file, path: p.path, op: 'remove' as const, before: clone(p.after) }
    : p.op === 'remove' ? { file: p.file, path: p.path, op: 'add' as const, after: clone(p.before) }
    : { file: p.file, path: p.path, op: 'replace' as const, before: clone(p.after), after: clone(p.before) });
}

export function stateValue(s: TreeState, file: string, path = ''): unknown {
  const f = s.files.get(file);
  if (!f) return undefined;
  return getAt(f.value, rootContextForKind(f.kind), path);
}

export { cloneState };
export type { TreeFileKind };
