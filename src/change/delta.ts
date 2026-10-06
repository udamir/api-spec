/**
 * The semantic delta of a branch (EMD §13.5, task E-57): the API-level changes from the merge base `B` to `HEAD`,
 * addressed by element identity, with derived values excluded and the intents `version`, `fork-entity`, `rename` and
 * `move` recorded as intents (edits made to their products depend on them). The delta is checked for exactness every
 * time it is computed: replaying it on `B` reproduces `HEAD`'s API content byte for byte (CC-013).
 *
 * Identity paths are the merge engine's (DD §6.2.3), extended by one step form: `[@<n>]` addresses an array element by
 * position. It is used for edits inside elements whose engine identity is their content hash (`allOf`/`oneOf`
 * members): with the hash, every edit of a view's override member would change the member's identity.
 */
import { posix } from 'node:path';
import { canonicalJson, clone, codePointCompare, isPlainObject, sha256 } from '../util/canon.ts';
import { rootContextForKind } from '../oas/context.ts';
import { orderValue } from '../normalize/order.ts';
import { serializeValue } from '../yaml/serialize.ts';
import { INDEX_KEYS } from '../layout/rootIndex.ts';
import { classifyModel, parseRoute, type TreeFileKind } from '../layout/tree.ts';
import { diffValues } from '../merge/diff.ts';
import { childDesc, elemDesc, elementIds, kindOf, rootDesc, splitIdPath, type Desc } from '../merge/model.ts';
import { cloneState, kindOfPath, stateFromTree, type TreeState } from './state.ts';
import { GitTreeStore } from '../store/store.ts';
import { loadTree } from '../layout/tree.ts';
import { git } from '../vcs/git.ts';
import {
  forkEntity, moveRefs, operationsOf, refreshRootIndex, routeKeyOf, versionEndpoint, versionedPath,
} from '../entity/version.ts';

type Obj = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------------------------
// identity paths with positional steps

type Step = { key: string } | { id: string };

function stepIndex(ctx: string, d: Desc, arr: unknown[], id: string): number {
  if (id.startsWith('@')) { const n = Number(id.slice(1)); return Number.isInteger(n) && n >= 0 && n < arr.length ? n : -1; }
  return elementIds(ctx, d.key, arr).indexOf(id);
}

/** Node at an identity path (`[@n]` = position n). */
export function idGet(value: unknown, rootCtx: string, path: string): unknown {
  let cur = value;
  let d = rootDesc(rootCtx);
  for (const step of splitIdPath(path) as Step[]) {
    if (cur === undefined) return undefined;
    const { ctx } = kindOf(d, cur);
    if ('key' in step) { if (!isPlainObject(cur)) return undefined; cur = cur[step.key]; d = childDesc(ctx, step.key); }
    else { if (!Array.isArray(cur)) return undefined; const i = stepIndex(ctx, d, cur, step.id); cur = i < 0 ? undefined : cur[i]; d = elemDesc(ctx); }
  }
  return cur;
}

/** Context (OpenAPI context name) of the node at an identity path; `probe` stands in for an absent node. */
export function idCtx(value: unknown, rootCtx: string, path: string, probe?: unknown): string {
  let cur = value;
  let d = rootDesc(rootCtx);
  for (const step of splitIdPath(path) as Step[]) {
    const { ctx } = kindOf(d, cur ?? {});
    if ('key' in step) { cur = isPlainObject(cur) ? cur[step.key] : undefined; d = childDesc(ctx, step.key); }
    else { const i = Array.isArray(cur) ? stepIndex(ctx, d, cur, step.id) : -1; cur = i < 0 || !Array.isArray(cur) ? undefined : cur[i]; d = elemDesc(ctx); }
  }
  return kindOf(d, cur ?? probe ?? {}).ctx;
}

export type SetFailure = 'missing-parent' | 'not-addressable';

/** Set (`undefined` removes) the node at an identity path; returns a new root. New elements are appended. */
export function idSet(root: unknown, rootCtx: string, path: string, value: unknown): { ok: true; value: unknown } | { ok: false; reason: SetFailure } {
  const steps = splitIdPath(path) as Step[];
  if (!steps.length) return { ok: true, value };
  const top = clone(root);
  let cur: unknown = top;
  let d = rootDesc(rootCtx);
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const last = i === steps.length - 1;
    const { ctx } = kindOf(d, cur);
    if ('key' in step) {
      if (!isPlainObject(cur)) return { ok: false, reason: 'not-addressable' };
      if (last) { if (value === undefined) delete cur[step.key]; else cur[step.key] = value; return { ok: true, value: top }; }
      if (cur[step.key] === undefined) return { ok: false, reason: 'missing-parent' };
      d = childDesc(ctx, step.key);
      cur = cur[step.key];
    } else {
      if (!Array.isArray(cur)) return { ok: false, reason: 'not-addressable' };
      const idx = stepIndex(ctx, d, cur, step.id);
      if (last) {
        if (value === undefined) { if (idx >= 0) cur.splice(idx, 1); }
        else if (idx >= 0) cur[idx] = value;
        else cur.push(value);
        return { ok: true, value: top };
      }
      if (idx < 0) return { ok: false, reason: 'missing-parent' };
      d = elemDesc(ctx);
      cur = cur[idx];
    }
  }
  return { ok: true, value: top };
}

/** Reorder the keys of the map at an identity path: listed keys first in the given order, others after (kept order). */
export function idReorder(root: unknown, rootCtx: string, path: string, keys: string[]): { ok: true; value: unknown } | { ok: false; reason: SetFailure } {
  const node = idGet(root, rootCtx, path);
  if (!isPlainObject(node)) return { ok: false, reason: 'not-addressable' };
  const o: Obj = {};
  for (const k of keys) if (k in node) o[k] = node[k];
  for (const k of Object.keys(node)) if (!(k in o)) o[k] = node[k];
  return path === '' ? { ok: true, value: o } : idSet(root, rootCtx, path, o);
}

// ---------------------------------------------------------------------------------------------------------------
// delta model

export type IntentKind = 'version' | 'fork-entity' | 'rename' | 'move';
export type DeltaOpKind = 'add' | 'remove' | 'replace' | 'reorder' | IntentKind;

export interface Resolution { conflict: string; decision: 'target' | 'branch' | 'value' | 'version' | 'existing'; value?: unknown; by?: string }

export interface DeltaOp {
  id: string;
  /** API element: `entity CoreSymbol`, `view CoreSymbol/read`, `endpoint GET /api/v1/x`, `schema <file>`, `shared <file>`, `examples <…>`, `root` */
  element: string;
  op: DeltaOpKind;
  file?: string;
  /** identity path inside the file (`''` = the whole file) */
  path?: string;
  before?: unknown;
  after?: unknown;
  /** intents: `version`/`move`: route keys; `rename`: names; `fork-entity`: source entity file */
  from?: string;
  to?: string;
  /** `rename`: what is renamed */
  kind?: 'operation' | 'entity';
  /** `fork-entity`: target version; `move`: target file */
  version?: number;
  target?: string;
  dependsOn?: string[];
  resolution?: Resolution;
}

export interface Delta {
  format: 1;
  ticket?: string;
  base?: string;
  head?: string;
  operations: DeltaOp[];
  /** sha256 of the canonical operations */
  digest: string;
  /** replaying the delta on `B` reproduced `HEAD` (CC-013) */
  exact: boolean;
  /** ops added by the exactness fixup (coarser than element level): should be 0 */
  fallbackOps: number;
}

// ---------------------------------------------------------------------------------------------------------------
// normalization: derived values and formatting are not part of the delta

/** API content of a state: `x-aspec-rev` blocks and the root index removed, every value in canonical key order. */
export function apiContent(s: TreeState): TreeState {
  const c = cloneState(s);
  for (const [file, f] of c.files) {
    let v = f.value;
    if (isPlainObject(v)) {
      v = { ...v };
      delete (v as Obj)['x-aspec-rev'];
      if (file === 'openapi.yaml') for (const k of INDEX_KEYS) delete (v as Obj)[k];
    }
    f.value = orderValue(v, rootContextForKind(f.kind));
  }
  return c;
}

/** Element label of a file (and route, for operations) in a state. */
export function elementOf(s: TreeState, file: string, fallback?: TreeState): string {
  const f = s.files.get(file) ?? fallback?.files.get(file);
  const kind = f?.kind ?? kindOfPath(s, file);
  if (file === 'openapi.yaml') return 'root';
  if (kind === 'operation') { const r = parseRoute(f?.value); return r ? `endpoint ${routeKeyOf(r)}` : `endpoint ${file}`; }
  const m = classifyModel(file);
  if (kind === 'entity') return `entity ${m.entity}`;
  if (kind === 'entity-view') return `view ${m.entity}/${file.replace(/^.*\/views\//, '').replace(/\.yaml$/, '')}`;
  if (kind === 'entity-examples') return `examples ${m.entity}`;
  if (kind === 'entity-fragment') return `fragment ${m.entity}/${posix.basename(file, '.yaml')}`;
  if (kind === 'local-schema') return `schema ${file}`;
  if (kind === 'operation-examples' || kind === 'local-example') return `examples ${file}`;
  if (kind.startsWith('shared-') || kind === 'security-scheme') return `shared ${file}`;
  return `file ${file}`;
}

// ---------------------------------------------------------------------------------------------------------------
// intents

export interface IntentOutcome { ok: boolean; files: string[]; reason?: string }

/** Execute an intent on a state (in place). */
export async function executeIntent(s: TreeState, op: DeltaOp): Promise<IntentOutcome> {
  const before = new Map([...s.files].map(([k, v]) => [k, canonicalJson(v.value)]));
  const changedFiles = () => [...new Set([...s.files.keys(), ...before.keys()])].filter((k) => before.get(k) !== (s.files.has(k) ? canonicalJson(s.files.get(k)!.value) : undefined)).sort(codePointCompare);
  if (op.op === 'version') {
    const ops = operationsOf(s);
    if (!ops.has(op.from!)) return { ok: false, files: [], reason: 'source-missing' };
    const to = Number(/\/v(\d+)(\/|$)/.exec(op.to!.slice(op.to!.indexOf(' ') + 1))?.[1]);
    const r = await versionEndpoint(s, op.from!, Number.isInteger(to) ? { to } : {});
    if (!r.ok || r.endpoints[0]?.to !== op.to) return { ok: false, files: [], reason: r.findings.find((f) => f.code === 'target-exists') ? 'target-exists' : r.findings[0]?.code ?? 'version-failed' };
    s.files = r.state.files;
    return { ok: true, files: changedFiles() };
  }
  if (op.op === 'fork-entity') {
    if (!s.files.has(op.from!)) return { ok: false, files: [], reason: 'source-missing' };
    const toFile = `model/v${op.version}/${posix.basename(posix.dirname(op.from!))}/`;
    if ([...s.files.keys()].some((k) => k.startsWith(toFile))) return { ok: false, files: [], reason: 'target-exists' };
    forkEntity(s, op.from!, { version: op.version! });
    return { ok: true, files: changedFiles() };
  }
  if (op.op === 'rename' && op.kind === 'entity') {
    const fromDir = `model/${op.from}/`, toDir = `model/${op.to}/`;
    if (!s.files.has(`${fromDir}${op.from}.yaml`)) return { ok: false, files: [], reason: 'source-missing' };
    if ([...s.files.keys()].some((k) => k.startsWith(toDir))) return { ok: false, files: [], reason: 'target-exists' };
    const map = new Map<string, string>();
    for (const k of s.files.keys()) if (k.startsWith(fromDir)) map.set(k, toDir + k.slice(fromDir.length).replace(new RegExp(`^${op.from}\\.yaml$`), `${op.to}.yaml`));
    rewriteAll(s, map, (v) => renameRelation(v, op.from!, op.to!));
    const ef = s.files.get(`${toDir}${op.to}.yaml`);
    if (ef && isPlainObject(ef.value) && isPlainObject(ef.value['x-aspec-entity'])) ef.value = { ...ef.value, 'x-aspec-entity': { ...(ef.value['x-aspec-entity'] as Obj), name: op.to } };
    return { ok: true, files: changedFiles() };
  }
  if (op.op === 'rename' || op.op === 'move') {
    const ops = operationsOf(s);
    const src = op.op === 'move' ? ops.get(op.from!) : [...ops.values()].find((o) => o.operationId === op.from);
    if (!src) return { ok: false, files: [], reason: 'source-missing' };
    const target = op.target!;
    if (s.files.has(target)) return { ok: false, files: [], reason: 'target-exists' };
    const map = new Map<string, string>([[src.file, target]]);
    if (op.op === 'rename' && s.manifest.layout.style === 'paths') {
      const ex = `${posix.dirname(src.file)}/_examples/${src.operationId}.yaml`;
      if (s.files.has(ex)) map.set(ex, `${posix.dirname(target)}/_examples/${posix.basename(target, '.yaml')}.yaml`);
    }
    rewriteAll(s, map, op.op === 'rename' ? (v) => renameOperationLinks(v, op.from!, op.to!) : (v) => v);
    if (op.op === 'move') {
      const f = s.files.get(target)!;
      f.value = { ...(f.value as Obj), 'x-aspec-route': op.to!.replace(/^(\S+) /, (_m, m: string) => `${m} `) };
    }
    refreshRootIndex(s);
    return { ok: true, files: changedFiles() };
  }
  return { ok: false, files: [], reason: 'unknown-intent' };
}

/** Move files (`map` old → new) and re-target every reference in the state. */
function rewriteAll(s: TreeState, map: Map<string, string>, extra: (v: unknown) => unknown): void {
  const out = new Map<string, { kind: TreeFileKind; value: unknown }>();
  for (const [file, f] of s.files) {
    const to = map.get(file) ?? file;
    const v = extra(moveRefs(f.value, file, to, (t) => map.get(t) ?? t));
    out.set(to, { kind: map.has(file) ? kindOfPath(s, to) : f.kind, value: v });
  }
  s.files = new Map([...out].sort((a, b) => codePointCompare(a[0], b[0])));
}

function renameRelation(v: unknown, from: string, to: string): unknown {
  if (Array.isArray(v)) return v.map((x) => renameRelation(x, from, to));
  if (!isPlainObject(v)) return v;
  const o: Obj = {};
  for (const [k, x] of Object.entries(v)) o[k] = k === 'x-aspec-relation' && x === from ? to : renameRelation(x, from, to);
  return o;
}

function renameOperationLinks(v: unknown, from: string, to: string): unknown {
  if (Array.isArray(v)) return v.map((x) => renameOperationLinks(x, from, to));
  if (!isPlainObject(v)) return v;
  const o: Obj = {};
  for (const [k, x] of Object.entries(v)) o[k] = (k === 'operationId' || k === 'x-aspec-superseded-by' || k === 'x-aspec-supersedes') && x === from ? to : renameOperationLinks(x, from, to);
  return o;
}

/** Intents visible in the difference of two API-content states. */
export function detectIntents(b: TreeState, h: TreeState): DeltaOp[] {
  const out: DeltaOp[] = [];
  const bo = operationsOf(b), ho = operationsOf(h);
  const bIds = new Map([...bo.values()].map((o) => [o.operationId, o]));
  const used = new Set<string>();
  // fork-entity: model/v<n>/<E>/<E>.yaml new in head, with an earlier definition of <E> in the base
  for (const f of [...h.files.keys()].sort(codePointCompare)) {
    const m = /^model\/v(\d+)\/([^/]+)\/\2\.yaml$/.exec(f);
    if (!m || b.files.has(f)) continue;
    const n = Number(m[1]), e = m[2]!;
    let src: string | undefined;
    for (let k = n - 1; k >= 1 && !src; k--) { const c = k === 1 ? `model/${e}/${e}.yaml` : `model/v${k}/${e}/${e}.yaml`; if (b.files.has(c)) src = c; }
    if (src) out.push({ id: '', element: `entity ${e}`, op: 'fork-entity', from: src, version: n });
  }
  // rename entity: an entity file gone and a new one (not a fork) with mostly the same fields
  const fieldsOf = (v: unknown) => new Set(isPlainObject(v) && isPlainObject(v.properties) ? Object.keys(v.properties) : []);
  const goneE = [...b.files.keys()].filter((f) => b.files.get(f)!.kind === 'entity' && !h.files.has(f) && /^model\/([^/]+)\/\1\.yaml$/.test(f));
  const newE = [...h.files.keys()].filter((f) => h.files.get(f)!.kind === 'entity' && !b.files.has(f) && /^model\/([^/]+)\/\1\.yaml$/.test(f));
  for (const g of goneE.sort(codePointCompare)) {
    const fb = fieldsOf(b.files.get(g)!.value);
    const cand = newE.find((n) => { const fn = fieldsOf(h.files.get(n)!.value); const inter = [...fb].filter((x) => fn.has(x)).length; return inter / Math.max(1, new Set([...fb, ...fn]).size) >= 0.6; });
    if (!cand) continue;
    newE.splice(newE.indexOf(cand), 1);
    out.push({ id: '', element: `entity ${posix.basename(g, '.yaml')}`, op: 'rename', kind: 'entity', from: posix.basename(g, '.yaml'), to: posix.basename(cand, '.yaml') });
  }
  // version: a new operation that supersedes an operation of the base on the versioned route
  for (const o of [...ho.values()].sort((x, y) => codePointCompare(x.key, y.key))) {
    if (bo.has(o.key) || b.files.has(o.file)) continue;
    const sup = (h.files.get(o.file)!.value as Obj)['x-aspec-supersedes'];
    const src = typeof sup === 'string' ? bIds.get(sup) : undefined;
    if (!src || src.route.kind !== 'path' || o.route.kind !== 'path') continue;
    const to = Number(/\/v(\d+)(\/|$)/.exec(o.route.path)?.[1]);
    const np = versionedPath(src.route.path, Number.isInteger(to) ? { to } : {});
    if ('error' in np || np.path !== o.route.path) continue;
    out.push({ id: '', element: `endpoint ${src.key}`, op: 'version', from: src.key, to: o.key });
    used.add(o.key);
  }
  // rename/move of operations: an operation gone from the base and a new one with the same route or operationId
  const goneO = [...bo.values()].filter((o) => !ho.has(o.key) || !h.files.has(o.file)).sort((x, y) => codePointCompare(x.key, y.key));
  const newO = [...ho.values()].filter((o) => !used.has(o.key) && (!bo.has(o.key) || !b.files.has(o.file)));
  const sameBody = (x: unknown, y: unknown) => { const s = (v: unknown) => { const c = { ...(v as Obj) }; delete c['x-aspec-route']; return canonicalJson(c); }; return s(x) === s(y); };
  for (const g of goneO) {
    if (h.files.has(g.file) && ho.has(g.key)) continue;
    const sameRoute = newO.find((n) => n.key === g.key && n.file !== g.file);
    if (sameRoute) {
      out.push({ id: '', element: `endpoint ${g.key}`, op: 'rename', kind: 'operation', from: g.operationId, to: sameRoute.operationId, target: sameRoute.file });
      newO.splice(newO.indexOf(sameRoute), 1);
      continue;
    }
    const moved = newO.find((n) => n.key !== g.key && (n.operationId === g.operationId || sameBody(b.files.get(g.file)!.value, h.files.get(n.file)!.value)));
    if (moved && !h.files.has(g.file)) {
      out.push({ id: '', element: `endpoint ${g.key}`, op: 'move', from: g.key, to: moved.key, target: moved.file });
      newO.splice(newO.indexOf(moved), 1);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// element-level operations of two states

/** Element-level operations turning file value `a` into `b` (both in canonical order). */
export function fileOps(file: string, kind: TreeFileKind, a: unknown, b: unknown): Omit<DeltaOp, 'id' | 'element'>[] {
  const ctx = rootContextForKind(kind);
  const out = ctx === 'Opaque' ? opaqueOps(file, '', a, b) : valueOps(file, ctx, a, b, '', ctx, a, b);
  // reorders last: they need the keys the adds create
  return [...out.filter((o) => o.op !== 'reorder'), ...out.filter((o) => o.op === 'reorder')];
}

function escKey(k: string): string { return k.replace(/~/g, '~0').replace(/\//g, '~1').replace(/\[/g, '~2').replace(/]/g, '~3'); }

/** Opaque files (example records): maps compared key by key (records keep their names as identity), the rest whole. */
function opaqueOps(file: string, path: string, a: unknown, b: unknown): Omit<DeltaOp, 'id' | 'element'>[] {
  if (canonicalJson(a) === canonicalJson(b)) return [];
  if (!isPlainObject(a) || !isPlainObject(b)) return [{ file, path, op: 'replace', before: clone(a), after: clone(b) }];
  const out: Omit<DeltaOp, 'id' | 'element'>[] = [];
  for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])]) {
    const p = path === '' ? escKey(k) : `${path}/${escKey(k)}`;
    if (!(k in a)) out.push({ file, path: p, op: 'add', after: clone(b[k]) });
    else if (!(k in b)) out.push({ file, path: p, op: 'remove', before: clone(a[k]) });
    else out.push(...opaqueOps(file, p, a[k], b[k]));
  }
  const ka = Object.keys(a).filter((k) => k in b), kb = Object.keys(b).filter((k) => k in a);
  if (ka.join('\u0000') !== kb.join('\u0000')) out.push({ file, path, op: 'reorder', before: Object.keys(a), after: Object.keys(b) });
  return out;
}

const joinPath = (prefix: string, rel: string) => prefix === '' ? rel : rel === '' ? prefix : rel.startsWith('[') ? `${prefix}${rel}` : `${prefix}/${rel}`;

/**
 * Operations for node `x` → `y` at `prefix` (context `nodeCtx`) of a file whose root values are `ra`/`rb`. Elements
 * identified by content hash that are removed and added at the same position are diffed by position instead.
 */
function valueOps(file: string, rootCtx: string, ra: unknown, rb: unknown, prefix: string, nodeCtx: string, x: unknown, y: unknown): Omit<DeltaOp, 'id' | 'element'>[] {
  const out: Omit<DeltaOp, 'id' | 'element'>[] = [];
  const covered: string[] = [];
  const under = (p: string) => covered.some((c) => p === c || p.startsWith(c + '/') || p.startsWith(c + '['));
  const changes = diffValues(x, y, nodeCtx);
  // hash-identified elements removed and added at the same index of the same array: positional pairs
  const parentOf = (p: string) => p.slice(0, p.lastIndexOf('['));
  const lastId = (p: string) => { const st = splitIdPath(p) as Step[]; const l = st.at(-1); return l && 'id' in l ? l.id : undefined; };
  const pos = new Map<string, number>(); // path of a hash element → index in its array (x for removes, y for adds)
  const indexIn = (root: unknown, p: string) => {
    const arr = idGet(root, nodeCtx, parentOf(p));
    if (!Array.isArray(arr)) return -1;
    const d = idCtx(root, nodeCtx, parentOf(p));
    const st = splitIdPath(parentOf(p)) as Step[];
    const key = st.length ? ('key' in st.at(-1)! ? (st.at(-1) as { key: string }).key : 0) : '';
    return elementIds(d, key, arr).indexOf(lastId(p)!);
  };
  const removes = changes.filter((c) => (c.action === 'remove' || c.action === 'paired') && lastId(c.identityPath)?.startsWith('h:'));
  const adds = changes.filter((c) => c.action === 'add' && lastId(c.identityPath)?.startsWith('h:'));
  const paired = new Map<string, { idx: number; from: unknown; to: unknown }>();
  for (const r of removes) {
    const i = indexIn(x, r.identityPath);
    if (r.action === 'paired') { paired.set(r.identityPath, { idx: i, from: r.before, to: r.after }); covered.push(r.identityPath); continue; }
    const a = adds.find((c) => parentOf(c.identityPath) === parentOf(r.identityPath) && indexIn(y, c.identityPath) === i && !pos.has(c.identityPath));
    if (a && i >= 0) { pos.set(a.identityPath, i); pos.set(r.identityPath, i); paired.set(r.identityPath, { idx: i, from: r.before, to: a.after }); covered.push(r.identityPath, a.identityPath); }
  }
  for (const [p, { idx, from, to }] of paired) {
    const elPath = `${parentOf(p)}[@${idx}]`;
    const elCtx = idCtx(x, nodeCtx, elPath, from);
    out.push(...valueOps(file, rootCtx, ra, rb, joinPath(prefix, elPath), elCtx, from, to));
  }
  for (const c of changes) {
    if (under(c.identityPath)) continue;
    const path = joinPath(prefix, c.identityPath);
    if (c.action === 'paired') {
      out.push({ file, path, op: 'replace', before: clone(c.before), after: clone(c.after) });
      covered.push(c.identityPath);
      continue;
    }
    if (c.action === 'reorder') {
      if (c.kind === 'ordered-map') out.push({ file, path, op: 'reorder', before: clone(c.before), after: clone(c.after) });
      else { out.push({ file, path, op: 'replace', before: clone(idGet(x, nodeCtx, c.identityPath)), after: clone(idGet(y, nodeCtx, c.identityPath)) }); covered.push(c.identityPath); }
      continue;
    }
    if (c.action === 'add') out.push({ file, path, op: 'add', after: clone(c.after) });
    else if (c.action === 'remove') out.push({ file, path, op: 'remove', before: clone(c.before) });
    else out.push({ file, path, op: 'replace', before: clone(c.before), after: clone(c.after) });
  }
  return out;
}

function stateOps(a: TreeState, b: TreeState): Omit<DeltaOp, 'id' | 'element'>[] {
  const out: Omit<DeltaOp, 'id' | 'element'>[] = [];
  for (const file of [...new Set([...a.files.keys(), ...b.files.keys()])].sort(codePointCompare)) {
    const fa = a.files.get(file), fb = b.files.get(file);
    if (!fa) out.push({ file, path: '', op: 'add', after: clone(fb!.value) });
    else if (!fb) out.push({ file, path: '', op: 'remove', before: clone(fa.value) });
    else if (fa.kind !== fb.kind) out.push({ file, path: '', op: 'replace', before: clone(fa.value), after: clone(fb.value) });
    else if (canonicalJson(fa.value) !== canonicalJson(fb.value) || textOf(fa) !== textOf(fb)) out.push(...fileOps(file, fb.kind, fa.value, fb.value));
  }
  return out;
}

const textOf = (f: { kind: TreeFileKind; value: unknown }) => serializeValue(f.value, rootContextForKind(f.kind), {});

// ---------------------------------------------------------------------------------------------------------------
// apply

export interface PrimFailure { op: DeltaOp; reason: 'missing-file' | 'file-exists' | 'precondition' | SetFailure | string; current?: unknown }

/** Apply one non-intent operation (with `check`: `before` must match, an `add` must find nothing). */
export function applyOp(s: TreeState, op: DeltaOp, check = true): PrimFailure | undefined {
  const file = op.file!;
  const f = s.files.get(file);
  if (op.path === '' || op.path === undefined) {
    if (op.op === 'add') { if (f && check) return { op, reason: 'file-exists', current: f.value }; s.files.set(file, { kind: kindOfPath(s, file), value: clone(op.after) }); return; }
    if (!f) return { op, reason: 'missing-file' };
    if (check && canonicalJson(f.value) !== canonicalJson(op.before)) return { op, reason: 'precondition', current: f.value };
    if (op.op === 'remove') s.files.delete(file);
    else s.files.set(file, { kind: kindOfPath(s, file), value: clone(op.after) });
    return;
  }
  if (!f) return { op, reason: 'missing-file' };
  const ctx = rootContextForKind(f.kind);
  if (op.op === 'reorder') {
    const r = idReorder(f.value, ctx, op.path, op.after as string[]);
    if (!r.ok) return { op, reason: r.reason };
    f.value = r.value;
    return;
  }
  const cur = idGet(f.value, ctx, op.path);
  if (check) {
    if (op.op === 'add' && cur !== undefined) return { op, reason: 'precondition', current: cur };
    if (op.op !== 'add' && canonicalJson(cur) !== canonicalJson(op.before)) return { op, reason: 'precondition', current: cur };
  }
  const r = idSet(f.value, ctx, op.path, op.op === 'remove' ? undefined : clone(op.after));
  if (!r.ok) return { op, reason: r.reason };
  f.value = r.value;
  return;
}

/** Strict replay of a delta (intents executed, preconditions checked): what the exactness check runs. */
export async function replayDelta(s: TreeState, delta: Delta): Promise<{ state: TreeState; failures: PrimFailure[] }> {
  const st = cloneState(s);
  const failures: PrimFailure[] = [];
  for (const op of delta.operations) {
    if (isIntent(op)) { const r = await executeIntent(st, op); if (!r.ok) failures.push({ op, reason: r.reason ?? 'intent-failed' }); continue; }
    const f = applyOp(st, op);
    if (f) failures.push(f);
  }
  return { state: st, failures };
}

export function isIntent(op: DeltaOp): boolean { return op.op === 'version' || op.op === 'fork-entity' || op.op === 'rename' || op.op === 'move'; }

/** Canonical text of every file of a state (the byte-level comparison of the exactness check). */
export function stateTexts(s: TreeState): Map<string, string> {
  return new Map([...s.files].sort((a, b) => codePointCompare(a[0], b[0])).map(([k, f]) => [k, textOf(f)]));
}

export function sameTexts(a: TreeState, b: TreeState): string[] {
  const ta = stateTexts(a), tb = stateTexts(b);
  return [...new Set([...ta.keys(), ...tb.keys()])].filter((k) => ta.get(k) !== tb.get(k)).sort(codePointCompare);
}

// ---------------------------------------------------------------------------------------------------------------
// compute

export interface DeltaMeta { ticket?: string; base?: string; head?: string }

/** The delta from `base` to `head` (states of `B` and `HEAD`), with its exactness checked. */
export async function computeDelta(base: TreeState, head: TreeState, meta: DeltaMeta = {}): Promise<Delta> {
  const b0 = apiContent(base), h0 = apiContent(head);
  const intents = detectIntents(b0, h0);
  const ops: DeltaOp[] = [];
  let n = 0;
  const nextId = () => `d${++n}`;
  // apply intents to the base, in order: forks and renames first, then moves and versions
  const order: Record<string, number> = { 'fork-entity': 0, rename: 1, move: 2, version: 3 };
  intents.sort((x, y) => order[x.op]! - order[y.op]! || codePointCompare(x.from ?? '', y.from ?? ''));
  const b1 = cloneState(b0);
  const produced = new Map<string, string[]>(); // intent id → files it produced or changed
  for (const it of intents) {
    const r = await executeIntent(b1, it);
    if (!r.ok) continue; // not reproducible as an intent: the plain edits below carry it
    const op: DeltaOp = { ...it, id: nextId() };
    const dep = intentsTouching(produced, [...new Set([op.from ?? '', ...r.files])]);
    if (dep.length) op.dependsOn = dep;
    ops.push(op);
    produced.set(op.id, r.files);
  }
  for (const f of b1.files.values()) f.value = orderValue(f.value, rootContextForKind(f.kind));
  for (const o of stateOps(b1, h0)) {
    const op: DeltaOp = { id: nextId(), element: elementOf(h0, o.file!, b1), ...o };
    const dep = intentsTouching(produced, [o.file!]);
    if (dep.length) op.dependsOn = dep;
    ops.push(op);
  }
  // exactness (CC-013): replay on B and compare canonical texts; differences left are added as coarse ops
  let fallbackOps = 0;
  let delta = finish(ops, meta, false, 0);
  for (let round = 0; round < 3; round++) {
    const r = await replayDelta(b0, delta);
    const diff = sameTexts(apiContent(r.state), h0);
    if (!diff.length && !r.failures.length) return finish(ops, meta, true, fallbackOps);
    for (const file of diff) {
      const cur = r.state.files.get(file), want = h0.files.get(file);
      const fix: DeltaOp = !want ? { id: nextId(), element: elementOf(b1, file), file, path: '', op: 'remove', before: clone(cur!.value) }
        : !cur ? { id: nextId(), element: elementOf(h0, file), file, path: '', op: 'add', after: clone(want.value) }
        : { id: nextId(), element: elementOf(h0, file), file, path: '', op: 'replace', before: clone(cur.value), after: clone(want.value) };
      ops.push(fix);
      fallbackOps++;
    }
    if (!diff.length) break;
    delta = finish(ops, meta, false, fallbackOps);
  }
  const r = await replayDelta(b0, finish(ops, meta, false, fallbackOps));
  return finish(ops, meta, !sameTexts(apiContent(r.state), h0).length && !r.failures.length, fallbackOps);
}

function intentsTouching(produced: Map<string, string[]>, files: string[]): string[] {
  const out: string[] = [];
  for (const [id, fs] of produced) if (files.some((f) => fs.includes(f))) out.push(id);
  return out;
}

function finish(ops: DeltaOp[], meta: DeltaMeta, exact: boolean, fallbackOps: number): Delta {
  const operations = ops.map((o) => ({ ...o }));
  return { format: 1, ...meta, operations, digest: sha256(canonicalJson(operations)), exact, fallbackOps };
}

/** Deterministic JSON text of a delta (what `aspec delta --out` writes). */
export function deltaText(d: Delta): string {
  return JSON.stringify(d, null, 2) + '\n';
}

// ---------------------------------------------------------------------------------------------------------------
// git: delta of a branch, ticket from the branch name

/** Ticket of a branch (EMD §13.1; `--ticket` wins). */
export function ticketOf(branch: string, opts: { ticket?: string; branchPattern?: RegExp; ticketPattern?: RegExp } = {}): string | undefined {
  const tp = opts.ticketPattern ?? /^[A-Z][A-Z0-9]+-\d+$/;
  const t = opts.ticket ?? (opts.branchPattern ?? /(?<ticket>[A-Z][A-Z0-9]+-\d+)/).exec(branch)?.groups?.ticket;
  return t && tp.test(t) ? t : undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// rendering (review use, TC-E57-08)

function short(v: unknown): string {
  const t = v === undefined ? '—' : JSON.stringify(v);
  return t.length > 80 ? `${t.slice(0, 77)}...` : t;
}

/** Human-readable delta: one line per operation, grouped by element. */
export function renderDelta(d: Delta, format: 'text' | 'md' = 'md'): string {
  const lines: string[] = [];
  if (format === 'md') lines.push(`### Delta${d.ticket ? ` ${d.ticket}` : ''}`, '', `${d.operations.length} operations, exact: ${d.exact ? 'yes' : 'NO'}`, '');
  else lines.push(`delta${d.ticket ? ` ${d.ticket}` : ''}: ${d.operations.length} operations, exact: ${d.exact ? 'yes' : 'no'}`);
  const groups = new Map<string, DeltaOp[]>();
  for (const o of d.operations) (groups.get(o.element) ?? groups.set(o.element, []).get(o.element)!).push(o);
  for (const [el, os] of [...groups].sort((a, b) => codePointCompare(a[0], b[0]))) {
    lines.push(format === 'md' ? `- **${el}**` : el);
    for (const o of os) {
      const dep = o.dependsOn?.length ? ` (after ${o.dependsOn.join(', ')})` : '';
      const what = isIntent(o) ? `${o.op} ${o.from ?? ''} → ${o.to ?? (o.version ? `v${o.version}` : '')}`
        : o.op === 'add' ? `add ${o.path || 'file'} = ${short(o.after)}`
        : o.op === 'remove' ? `remove ${o.path || 'file'}`
        : o.op === 'reorder' ? `reorder ${o.path}`
        : `${o.path || 'file'}: ${short(o.before)} → ${short(o.after)}`;
      lines.push(`${format === 'md' ? '  - ' : '  '}${o.id} ${what}${dep}${o.resolution ? ` [resolved ${o.resolution.decision}${o.resolution.by ? ` by ${o.resolution.by}` : ''}]` : ''}`);
    }
  }
  return lines.join('\n') + '\n';
}


// ---------------------------------------------------------------------------------------------------------------
// git

/** API state of a commit (read with `git cat-file`, no checkout). */
export async function stateAt(repoDir: string, rev: string): Promise<TreeState> {
  const store = new GitTreeStore(repoDir, rev);
  try { return stateFromTree(await loadTree(store)); } finally { store.close(); }
}

export interface BranchDeltaOptions { target?: string; head?: string; base?: string; ticket?: string; branch?: string }

/**
 * `aspec delta`: the delta from the merge base of `head` and `target` (or `--base`) to `head`. A branch that merged
 * the target midway has the merged target commit as its merge base, so the delta holds only the ticket's changes.
 */
export async function branchDelta(repoDir: string, o: BranchDeltaOptions = {}): Promise<Delta> {
  const head = (await git(repoDir, ['rev-parse', o.head ?? 'HEAD'])).stdout.trim();
  const base = o.base ? (await git(repoDir, ['rev-parse', o.base])).stdout.trim() : (await git(repoDir, ['merge-base', head, o.target ?? 'main'])).stdout.trim();
  const branch = o.branch ?? (await git(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true })).stdout.trim();
  const ticket = ticketOf(branch, o.ticket ? { ticket: o.ticket } : {});
  const [bs, hs] = await Promise.all([stateAt(repoDir, base), stateAt(repoDir, head)]);
  return computeDelta(bs, hs, { ...(ticket ? { ticket } : {}), base, head });
}
