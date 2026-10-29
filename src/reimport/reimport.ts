/**
 * Upstream re-import into an entity tree (EMD §10.4, E-6; task E-44): the replacement for `split --sync` when an API
 * is still generated upstream.
 *
 * The previous upstream contract (`base`, as last imported) and the new one are compared per endpoint (resolved
 * operations, parameters by `(in, name)`). Every difference is located in the tree by walking the endpoint's operation
 * file along the difference's pointer, through `$ref`s and the `allOf: [entity, override]` form of views, to the file
 * that owns it: the operation, a view's override member, the entity, a folder-local schema or a shared file. A spread
 * rule then decides whether the change can be made there automatically: it must appear, with the same value, in exactly
 * the endpoints that see that owner in the current tree (an entity field changed for every endpoint that shows it is
 * an entity change; for every endpoint of one view, a view change). Anything else (the change appears in some of the
 * endpoints that share the owner) is a decision for a person: override in the endpoint, view or entity change.
 * Differences where the tree was edited since the import, to another value, are conflicts. Endpoint additions,
 * removals, `operationId` renames and path changes are applied as file operations.
 */
import { posix } from 'node:path';
import { canonicalJson, clone, codePointCompare, isPlainObject } from '../util/canon.ts';
import { joinElement, joinKey, rootContextForKind } from '../oas/context.ts';
import { routeFolder } from '../layout/paths.ts';
import { cloneState, kindOfPath, type TreeState } from '../change/state.ts';
import { executeIntent, idGet, idSet } from '../change/delta.ts';
import { splitIdPath } from '../merge/model.ts';
import { endpointsOfDoc } from '../entity/resolve.ts';
import { comparableOperation, operationsOf, refreshRootIndex, resolveRef, resolvedOf } from '../entity/version.ts';

type Obj = Record<string, unknown>;
type Doc = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------------------------
// differences of resolved operations

/** A difference inside a resolved operation; `segs` are map keys, or `[in:name]` for parameters. */
export interface OpDifference { segs: string[]; before?: unknown; after?: unknown }

const paramId = (p: unknown) => isPlainObject(p) ? `[${String(p.in)}:${String(p.name)}]` : '[?]';

export function opDiff(a: unknown, b: unknown, segs: string[] = []): OpDifference[] {
  if (canonicalJson(a ?? null) === canonicalJson(b ?? null) && (a === undefined) === (b === undefined)) return [];
  if (segs.at(-1) === 'parameters' && Array.isArray(a) && Array.isArray(b)) {
    const ma = new Map(a.map((p) => [paramId(p), p])), mb = new Map(b.map((p) => [paramId(p), p]));
    const out: OpDifference[] = [];
    for (const k of [...new Set([...ma.keys(), ...mb.keys()])].sort(codePointCompare)) out.push(...opDiff(ma.get(k), mb.get(k), [...segs, k]));
    return out;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const out: OpDifference[] = [];
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort(codePointCompare)) out.push(...opDiff(a[k], b[k], [...segs, k]));
    return out;
  }
  // arrays of schemas (`anyOf`, `oneOf`, `allOf`, `prefixItems`) of equal length: element by element (position)
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every(isPlainObject) && b.every(isPlainObject)) {
    const out: OpDifference[] = [];
    a.forEach((x, i) => out.push(...opDiff(x, b[i], [...segs, `@${i}`])));
    return out;
  }
  return [{ segs, ...(a !== undefined ? { before: clone(a) } : {}), ...(b !== undefined ? { after: clone(b) } : {}) }];
}

/** Leaf paths of a resolved value (objects descended; arrays are leaves, parameters by identity). */
function leaves(v: unknown, segs: string[], visit: (segs: string[]) => void): void {
  if (segs.at(-1) === 'parameters' && Array.isArray(v)) { for (const p of v) leaves(p, [...segs, paramId(p)], visit); return; }
  if (isPlainObject(v) && Object.keys(v).length) { for (const [k, x] of Object.entries(v)) leaves(x, [...segs, k], visit); return; }
  if (Array.isArray(v) && v.length && v.every(isPlainObject)) { v.forEach((x, i) => leaves(x, [...segs, `@${i}`], visit)); return; }
  visit(segs);
}

// ---------------------------------------------------------------------------------------------------------------
// locating a difference in the tree

export type Owner = 'operation' | 'view' | 'entity' | 'local-schema' | 'shared' | 'other';

export interface Located {
  file: string;
  /** identity path inside the file */
  path: string;
  owner: Owner;
  viewFile?: string;
  entityFile?: string;
  /** the entity field the difference is under, when the owner is an entity or a view */
  field?: string;
  /** pointer segments not present in the tree (a new element) */
  missing: number;
}

function ownerOf(kind: string): Owner {
  if (kind === 'operation') return 'operation';
  if (kind === 'entity-view') return 'view';
  if (kind === 'entity' || kind === 'entity-fragment') return 'entity';
  if (kind === 'local-schema') return 'local-schema';
  if (kind.startsWith('shared-')) return 'shared';
  return 'other';
}

/** Walk an operation file along resolved-operation segments to the tree file and identity path that own them. */
export function locate(s: TreeState, opFile: string, segs: string[]): Located {
  let file = opFile;
  let node: unknown = s.files.get(file)?.value;
  let path = '';
  let viewFile: string | undefined, entityFile: string | undefined, field: string | undefined;
  const enter = (to: string) => {
    file = to; node = s.files.get(to)?.value; path = '';
    const k = s.files.get(to)?.kind;
    if (k === 'entity-view') { viewFile = to; field = undefined; }
    if (k === 'entity') entityFile = to;
  };
  for (let i = 0; i < segs.length; i++) {
    for (let hops = 0; hops < 16 && isPlainObject(node) && typeof node.$ref === 'string' && !node.$ref.startsWith('#'); hops++) {
      const t = resolveRef(file, node.$ref);
      if (!t || !s.files.has(t)) break;
      enter(t);
    }
    const seg = segs[i]!;
    const kind = s.files.get(file)?.kind;
    if (kind === 'entity-view' && path === '' && isPlainObject(node) && Array.isArray(node.allOf)) {
      const all = node.allOf as unknown[];
      const over = isPlainObject(all[1]) ? all[1] : undefined;
      const entRef = isPlainObject(all[0]) && typeof all[0].$ref === 'string' ? resolveRef(file, all[0].$ref) : undefined;
      const overHas = (k: string) => !!over && k in over;
      if (seg === 'properties' && segs[i + 1] !== undefined) {
        const f = segs[i + 1]!;
        const op = isPlainObject(over?.properties) ? (over!.properties as Obj)[f] : undefined;
        const ownedByOverride = op !== undefined && (op === false || i + 2 >= segs.length || (isPlainObject(op) && (typeof op.$ref === 'string' || segs[i + 2]! in op)));
        if (ownedByOverride) {
          path = joinKey(joinKey(joinElement(joinKey('', 'allOf'), '@1'), 'properties'), f);
          node = op;
          field = f;
          i++;
          continue;
        }
        if (entRef) { enter(entRef); }
      } else if (seg === 'required' || overHas(seg) || !entRef) {
        path = joinElement(joinKey('', 'allOf'), '@1');
        node = over ?? {};
      } else if (entRef) { enter(entRef); }
    }
    if (seg.startsWith('[') && Array.isArray(node)) {
      const id = seg.slice(1, -1);
      const el = node.find((p) => paramId(p) === seg);
      path = joinElement(path, id);
      node = el;
    } else if (seg.startsWith('@') && Array.isArray(node)) {
      path = joinElement(path, seg);
      node = node[Number(seg.slice(1))];
    } else {
      if ((s.files.get(file)?.kind === 'entity' || s.files.get(file)?.kind === 'entity-fragment') && path === 'properties') field = seg;
      path = path === '' ? joinKey('', seg) : joinKey(path, seg);
      node = isPlainObject(node) ? node[seg] : undefined;
    }
    if (node === undefined) {
      const rest = segs.slice(i + 1);
      for (const r of rest) path = r.startsWith('[') ? joinElement(path, r.slice(1, -1)) : r.startsWith('@') ? joinElement(path, r) : joinKey(path, r);
      return { file, path, owner: ownerOf(s.files.get(file)?.kind ?? 'unknown'), ...(viewFile ? { viewFile } : {}), ...(entityFile ? { entityFile } : {}), ...(field ? { field } : {}), missing: rest.length + 1 };
    }
  }
  return { file, path, owner: ownerOf(s.files.get(file)?.kind ?? 'unknown'), ...(viewFile ? { viewFile } : {}), ...(entityFile ? { entityFile } : {}), ...(field ? { field } : {}), missing: 0 };
}

// ---------------------------------------------------------------------------------------------------------------
// re-import

export type Placement = 'operation' | 'view' | 'entity' | 'local-schema' | 'shared' | 'endpoint-added' | 'endpoint-removed' | 'rename' | 'move' | 'override';

export interface ReimportEdit {
  id: string;
  placement: Placement;
  file?: string;
  path?: string;
  value?: unknown;
  remove?: boolean;
  /** endpoints whose upstream change this edit carries */
  endpoints: string[];
  /** endpoints that see the owner in the current tree */
  seers?: string[];
  /** applied without a person */
  automatic: boolean;
  /** for decisions: what the person must choose */
  question?: string;
  from?: string;
  to?: string;
}

export interface ReimportConflict { endpoint: string; pointer: string; base?: unknown; upstream?: unknown; tree?: unknown }

export interface ReimportResult {
  state: TreeState;
  /** edits applied */
  applied: ReimportEdit[];
  /** edits that need a person (not applied unless `decide` chose) */
  decisions: ReimportEdit[];
  conflicts: ReimportConflict[];
  /** upstream differences (leaf level) */
  differences: number;
  /** endpoints of the new contract that do not resolve like it after the re-import */
  remaining: string[];
}

export type Decision = 'entity' | 'view' | 'override' | 'skip';

export interface ReimportOptions {
  /** called for every decision (a person or an agent); default: skip (left for a person) */
  decide?: (e: ReimportEdit) => Decision | Promise<Decision>;
}

const keyOf = (l: { file: string; path: string }) => `${l.file}#${l.path}`;
const ptr = (segs: string[]) => '/' + segs.map((s) => s.replace(/~/g, '~0').replace(/\//g, '~1')).join('/');

/** Re-import a changed upstream contract into an entity tree. */
export async function reimport(tree: TreeState, base: Doc, next: Doc, opts: ReimportOptions = {}): Promise<ReimportResult> {
  const s = cloneState(tree);
  const U0 = endpointsOfDoc(clone(base) as Doc), U1 = endpointsOfDoc(clone(next) as Doc);
  const T = await resolvedOf(tree);
  const ops = operationsOf(tree);
  const applied: ReimportEdit[] = [];
  const decisions: ReimportEdit[] = [];
  const conflicts: ReimportConflict[] = [];
  let n = 0;
  const nid = () => `u${++n}`;

  // 1. endpoint identity: operationId renames and path changes
  const opIdOf = (e: { operationId?: string } | undefined) => e?.operationId;
  const gone = [...U0.keys()].filter((k) => !U1.has(k));
  const added = [...U1.keys()].filter((k) => !U0.has(k));
  const moved = new Map<string, string>(); // old key → new key
  for (const g of gone) {
    const id = opIdOf(U0.get(g));
    const m = added.find((a) => id && opIdOf(U1.get(a)) === id && a.split(' ')[0] === g.split(' ')[0]);
    if (m) { moved.set(g, m); added.splice(added.indexOf(m), 1); }
  }
  for (const [from, to] of moved) {
    const o = ops.get(from);
    if (!o || o.route.kind !== 'path') continue;
    const newPath = to.slice(to.indexOf(' ') + 1);
    const target = s.manifest.layout.style === 'paths' ? `${routeFolder(s.manifest.layout, { kind: 'path', path: newPath })}/${o.operationId}.yaml` : `operations/${o.operationId}/operation.yaml`;
    const r = await executeIntent(s, { id: '', element: '', op: 'move', from, to, target });
    applied.push({ id: nid(), placement: 'move', from, to, file: target, endpoints: [to], automatic: r.ok });
  }
  for (const [k, e1] of U1) {
    const e0 = U0.get(k);
    if (!e0 || e0.operationId === e1.operationId || !e1.operationId) continue;
    const o = operationsOf(s).get(k);
    if (!o) continue;
    const target = s.manifest.layout.style === 'paths' ? `${posix.dirname(o.file)}/${e1.operationId}.yaml` : `operations/${e1.operationId}/operation.yaml`;
    const r = await executeIntent(s, { id: '', element: '', op: 'rename', kind: 'operation', from: o.operationId, to: e1.operationId, target });
    applied.push({ id: nid(), placement: 'rename', from: o.operationId, to: e1.operationId, file: target, endpoints: [k], automatic: r.ok });
  }

  // 2. added and removed endpoints
  for (const k of added.sort(codePointCompare)) {
    const e = U1.get(k)!;
    const [method, path] = [k.slice(0, k.indexOf(' ')), k.slice(k.indexOf(' ') + 1)];
    if (k.startsWith('webhook ')) continue;
    const id = e.operationId ?? `${method.toLowerCase()}${path.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').map((w) => w[0]!.toUpperCase() + w.slice(1)).join('')}`;
    const file = s.manifest.layout.style === 'paths' ? `${routeFolder(s.manifest.layout, { kind: 'path', path })}/${id}.yaml` : `operations/${id}/operation.yaml`;
    const v = clone(e.value) as Obj;
    delete v.operationId;
    s.files.set(file, { kind: kindOfPath(s, file), value: { 'x-aspec-route': `${method} ${path}`, ...v } });
    applied.push({ id: nid(), placement: 'endpoint-added', file, endpoints: [k], automatic: true });
  }
  for (const k of gone.filter((g) => !moved.has(g)).sort(codePointCompare)) {
    const o = operationsOf(s).get(k);
    if (!o) continue;
    s.files.delete(o.file);
    const ex = `${posix.dirname(o.file)}/_examples/${o.operationId}.yaml`;
    if (s.manifest.layout.style === 'paths') s.files.delete(ex);
    applied.push({ id: nid(), placement: 'endpoint-removed', file: o.file, endpoints: [k], automatic: true });
  }

  // 3. who sees what in the current tree: owner key (file#identity path) → occurrences (endpoint + pointer), also per
  // view the occurrence was reached through. Every prefix of every leaf pointer is registered.
  const seers = new Map<string, Set<string>>();
  const viaView = new Map<string, Map<string, Set<string>>>();
  const cur = operationsOf(tree);
  const occ = (k: string, segs: string[]) => `${k}\u0000${ptr(segs)}`;
  for (const [k, e] of T) {
    const o = cur.get(k);
    if (!o) continue;
    const done = new Set<string>();
    leaves(comparableOperation(e.value), [], (segs) => {
      for (let j = segs.length; j >= 1; j--) {
        const sub = segs.slice(0, j);
        const p = ptr(sub);
        if (done.has(p)) break;
        done.add(p);
        const l = locate(tree, o.file, sub);
        if (l.missing) continue;
        // objects of an entity (through any of its views): where a new field of the entity would show
        const ef = l.entityFile ?? (l.viewFile ? entityFileOfView(l.viewFile) : undefined);
        const pi = sub.lastIndexOf('properties');
        if (ef && l.field !== undefined && pi >= 0 && pi === sub.length - 2) {
          const ok = `entity-objects:${ef}`;
          (seers.get(ok) ?? seers.set(ok, new Set()).get(ok)!).add(occ(k, sub.slice(0, pi + 1)));
        }
        const key = keyOf(l);
        (seers.get(key) ?? seers.set(key, new Set()).get(key)!).add(occ(k, sub));
        if (l.viewFile) {
          const m = viaView.get(key) ?? viaView.set(key, new Map()).get(key)!;
          (m.get(l.viewFile) ?? m.set(l.viewFile, new Set()).get(l.viewFile)!).add(occ(k, sub));
        }
      }
    });
  }

  // 4. differences of matched endpoints, located and grouped by owner and value
  type Group = { loc: Located; after: unknown; remove: boolean; endpoints: Set<string>; occurrences: Set<string> };
  const groups = new Map<string, Group>();
  let differences = 0;
  for (const [k1, e1] of [...U1].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const k0 = [...moved].find(([, to]) => to === k1)?.[0] ?? k1;
    const e0 = U0.get(k0);
    if (!e0) continue;
    const t = T.get(k0);
    const o = cur.get(k0);
    if (!o || !t) continue;
    const strip = (v: unknown) => { const c = comparableOperation(v) as Obj; delete c.operationId; return c; };
    for (const d of opDiff(strip(e0.value), strip(e1.value))) {
      differences++;
      // tree edited since the import, to a different value: conflict
      const tv = getSegs(strip(t.value), d.segs);
      if (canonicalJson(tv ?? null) !== canonicalJson(d.before ?? null) && canonicalJson(tv ?? null) !== canonicalJson(d.after ?? null)) {
        conflicts.push({ endpoint: k1, pointer: ptr(d.segs), ...(d.before !== undefined ? { base: d.before } : {}), ...(d.after !== undefined ? { upstream: d.after } : {}), ...(tv !== undefined ? { tree: tv } : {}) });
        continue;
      }
      if (canonicalJson(tv ?? null) === canonicalJson(d.after ?? null) && (tv === undefined) === (d.after === undefined)) continue; // already in the tree
      const loc = locate(tree, o.file, d.segs);
      // a new node is compared at its deepest existing ancestor
      const level = d.segs.slice(0, d.segs.length - loc.missing);
      const gk = `${keyOf(loc)}\u0000${canonicalJson(d.after ?? null)}\u0000${d.after === undefined}`;
      const g = groups.get(gk) ?? groups.set(gk, { loc, after: d.after, remove: d.after === undefined, endpoints: new Set(), occurrences: new Set() }).get(gk)!;
      g.endpoints.add(k1);
      g.occurrences.add(occ(k0, level));
    }
  }

  // 5. spread rule, then apply
  const same = (a: Set<string>, b: Set<string> | undefined) => !!b && a.size === b.size && [...a].every((x) => b.has(x));
  const trim = (path: string, n: number) => { let p = path; for (let i = 0; i < n; i++) { const a = p.lastIndexOf('/'), b = p.lastIndexOf('['); p = p.slice(0, Math.max(a, b, 0)); } return p; };
  for (const g of [...groups.values()].sort((a, b) => codePointCompare(keyOf(a.loc), keyOf(b.loc)))) {
    const loc = g.loc;
    const levelKey = keyOf({ file: loc.file, path: trim(loc.path, loc.missing) });
    // a new field of an entity is seen where the entity's objects are (through any view)
    const newField = loc.missing === 1 && /(^|\/)properties\/[^/]+$/.test(loc.path) && (loc.owner === 'entity' || loc.owner === 'view');
    const ownerEntity = loc.owner === 'entity' ? loc.file : loc.viewFile ? entityFileOfView(loc.viewFile) : undefined;
    const seen = newField && ownerEntity ? seers.get(`entity-objects:${ownerEntity}`) : seers.get(levelKey);
    if (newField && ownerEntity && same(g.occurrences, seen)) {
      const field = loc.path.slice(loc.path.lastIndexOf('/') + 1);
      const edit: ReimportEdit = { id: nid(), placement: 'entity', file: ownerEntity, path: joinKey(joinKey('', 'properties'), field), value: g.after, endpoints: [...g.endpoints].sort(codePointCompare), automatic: true };
      if (applyEdit(s, edit)) applied.push(edit);
      continue;
    }
    const edit: ReimportEdit = { id: nid(), placement: loc.owner === 'other' ? 'operation' : loc.owner, file: loc.file, path: loc.path, ...(g.remove ? { remove: true } : { value: g.after }), endpoints: [...g.endpoints].sort(codePointCompare), ...(seen ? { seers: [...new Set([...seen].map((x) => x.slice(0, x.indexOf('\u0000'))))].sort(codePointCompare) } : {}), automatic: true };
    if (loc.owner === 'operation' || same(g.occurrences, seen)) { if (applyEdit(s, edit)) applied.push(edit); continue; }
    if (loc.owner === 'entity' && loc.field && !g.remove && !loc.missing) {
      // the change shows exactly in the occurrences reached through some views: a change of those views
      const views = [...(viaView.get(levelKey) ?? new Map<string, Set<string>>())].filter(([, oc]) => [...oc].every((x) => g.occurrences.has(x)));
      const covered = new Set(views.flatMap(([, oc]) => [...oc]));
      if (views.length && same(g.occurrences, covered)) {
        const kw = loc.path.split('/').slice(2);
        for (const [vf] of views) {
          const ve: ReimportEdit = { ...edit, id: nid(), placement: 'view', file: vf, path: [joinElement(joinKey('', 'allOf'), '@1'), 'properties', loc.field, ...kw].join('/'), automatic: true };
          if (applyEdit(s, ve)) applied.push(ve);
        }
        continue;
      }
    }
    edit.automatic = false;
    edit.question = `upstream changed ${g.occurrences.size} of the ${seen?.size ?? '?'} places that share ${loc.file} ${loc.path}: override in those endpoints, change the view, or change the entity?`;
    decisions.push(edit);
    const decision: Decision = opts.decide ? await opts.decide(edit) : 'skip';
    if (decision === 'skip') continue;
    if (decision === 'override') { for (const k of edit.endpoints) applyOverride(s, k, g, applied, nid); continue; }
    if (applyEdit(s, edit)) applied.push(edit);
  }
  refreshRootIndex(s);

  // 6. what still differs from the new contract
  const R = await resolvedOf(s);
  const remaining: string[] = [];
  for (const [k, e] of U1) {
    const r = R.get(k);
    const strip = (v: unknown) => { const c = comparableOperation(v) as Obj; delete c.operationId; return c; };
    if (!r || opDiff(strip(r.value), strip(e.value)).length) remaining.push(k);
  }
  return { state: s, applied, decisions, conflicts, differences, remaining: remaining.sort(codePointCompare) };
}

function entityFileOfView(viewFile: string): string | undefined {
  const m = /^(model\/(?:v\d+\/)?([^/]+))\/views\//.exec(viewFile);
  return m ? `${m[1]}/${m[2]}.yaml` : undefined;
}

function getSegs(v: unknown, segs: string[]): unknown {
  let cur = v;
  for (const s of segs) {
    if (s.startsWith('[') && Array.isArray(cur)) cur = cur.find((p) => paramId(p) === s);
    else if (s.startsWith('@') && Array.isArray(cur)) cur = cur[Number(s.slice(1))];
    else cur = isPlainObject(cur) ? cur[s] : undefined;
    if (cur === undefined) return undefined;
  }
  return cur;
}

function applyEdit(s: TreeState, e: ReimportEdit): boolean {
  const f = s.files.get(e.file!);
  if (!f) return false;
  const ctx = rootContextForKind(f.kind);
  const r = idSet(f.value, ctx, e.path!, e.remove ? undefined : clone(e.value));
  if (r.ok) { f.value = r.value; return true; }
  if (e.remove || r.reason !== 'missing-parent') return false;
  // create missing map parents (a keyword under a field the view did not state yet)
  const steps = splitIdPath(e.path!) as ({ key: string } | { id: string })[];
  for (let i = steps.length - 1; i > 0; i--) {
    const prefix = steps.slice(0, i).reduce((p, st) => 'key' in st ? joinKey(p, st.key) : joinElement(p, st.id), '');
    if (idGet(f.value, ctx, prefix) === undefined) continue;
    const rest = steps.slice(i);
    if (!rest.every((st) => 'key' in st)) return false;
    const [first, ...more] = rest as { key: string }[];
    const nested = more.reduceRight((acc: unknown, st) => ({ [st.key]: acc }), clone(e.value));
    const x = idSet(f.value, ctx, joinKey(prefix, first!.key), nested);
    if (!x.ok) return false;
    f.value = x.value;
    return true;
  }
  return false;
}

/** Override in one endpoint: the schema slot that references a view becomes `allOf: [view, {change}]`. */
function applyOverride(s: TreeState, endpoint: string, g: { loc: Located; after: unknown; remove: boolean }, applied: ReimportEdit[], nid: () => string): void {
  const o = operationsOf(s).get(endpoint);
  if (!o || !g.loc.viewFile || !g.loc.field) return;
  const f = s.files.get(o.file)!;
  const kw = g.loc.path.split('/').slice(g.loc.owner === 'entity' ? 2 : 4);
  let done = false;
  const walk = (v: unknown, file: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, file));
    if (!isPlainObject(v)) return v;
    if (typeof v.$ref === 'string' && resolveRef(file, v.$ref) === g.loc.viewFile && !done) {
      done = true;
      let prop: unknown = g.remove ? false : {};
      if (!g.remove) prop = kw.reduceRight((acc: unknown, k) => ({ [k]: acc }), clone(g.after));
      return { allOf: [{ $ref: v.$ref }, { properties: { [g.loc.field!]: g.remove ? false : (prop as Obj) } }] };
    }
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, file)]));
  };
  f.value = walk(f.value, o.file);
  if (done) applied.push({ id: nid(), placement: 'override', file: o.file, endpoints: [endpoint], automatic: false, value: g.after });
}

