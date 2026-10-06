/**
 * Entity scaffolding (EMD §3, §3.5; E-43): new endpoints over views, new views, new entities, endpoint overrides, field
 * additions with a per-view exposure decision, field deprecation and removal, renames of entities, views and fields,
 * deletions with reference checks, and templates for entity and view files. Works in both layouts (`folders` and
 * `paths`; the v1.8 `new` and `move` support `folders` only). Every planner returns file writes; `executeScaffold`
 * runs them as one fix transaction with the requested gate (`additive` for additions).
 */
import { posix } from 'node:path';
import { codePointCompare, isPlainObject } from '../util/canon.ts';
import { rootContextForKind } from '../oas/context.ts';
import { serializeValue } from '../yaml/serialize.ts';
import { parseYaml, toValue } from '../yaml/parse.ts';
import { applyPatchToText } from '../txn/astPatch.ts';
import { classifyFor, routeKey, type Route, type Tree } from '../layout/tree.ts';
import { pathOperationId } from '../layout/naming.ts';
import { relocate } from '../graph/relocate.ts';
import { buildGraph } from '../graph/graph.ts';
import { makeFinding, type Finding, type JsonPatchOp } from '../report/types.ts';
import type { PlannedChange, GateMode } from '../compare/types.ts';
import type { RepoPath } from '../store/store.ts';
import { entityIndex, type EntityInfo } from '../entity/model.ts';
import { buildTxnPlan } from '../txn/plan.ts';
import { runTransaction, type TxnResult } from '../txn/transaction.ts';
import { runCheck } from '../lint/check.ts';
import { REV_KEY } from '../workflow/rev.ts';

export interface ScaffoldPlan {
  ok: boolean;
  /** repository path → new content (null deletes) */
  writes: Map<RepoPath, string | null>;
  findings: Finding[];
  planned: PlannedChange[];
  /** informational results (unused views after a deletion, files moved, …) */
  info: Record<string, unknown>;
}

const T: Record<string, string> = {
  'exists': 'The file to create already exists.',
  'unknown-entity': 'The entity does not exist.',
  'unknown-view': 'The view does not exist.',
  'unknown-field': 'The field does not exist in the entity.',
  'field-exists': 'The field already exists in the entity.',
  'route-collision': 'Another operation already has this route.',
  'route-form': 'The route is not "<METHOD> /path".',
  'referenced': 'The element is still referenced; remove the references first.',
  'unused-view': 'A view is no longer used by any endpoint, payload or other view.',
};
const bad = (template: string, actual?: unknown, level: 'E' | 'I' = 'E'): Finding => makeFinding({ rule: 'SC-E43', level, template, text: T[template] ?? template, ...(actual !== undefined ? { actual } : {}), action: level === 'E' ? 'Nothing was written.' : 'Informational.' });

function plan(): ScaffoldPlan { return { ok: true, writes: new Map(), findings: [], planned: [], info: {} }; }
function fail(p: ScaffoldPlan, f: Finding): ScaffoldPlan { p.ok = false; p.writes.clear(); p.findings.push(f); return p; }

function textOf(tree: Tree, p: ScaffoldPlan, path: RepoPath): string | undefined {
  if (p.writes.has(path)) return p.writes.get(path) ?? undefined;
  return tree.file(path)?.text;
}
function valueOfText(text: string): unknown { return toValue(parseYaml(text)); }
function kindOf(tree: Tree, path: RepoPath) { return classifyFor(tree.relOf(path), tree.manifest.layout).kind; }
function serialize(tree: Tree, path: RepoPath, value: unknown): string { return serializeValue(value, rootContextForKind(kindOf(tree, path)), {}); }
function patch(tree: Tree, p: ScaffoldPlan, path: RepoPath, ops: JsonPatchOp[]): void {
  const text = textOf(tree, p, path);
  if (text === undefined) throw new Error(`no file ${path}`);
  p.writes.set(path, applyPatchToText(text, rootContextForKind(kindOf(tree, path)), ops));
}
const esc = (s: string) => s.replace(/~/g, '~0').replace(/\//g, '~1');
function rel(from: RepoPath, to: RepoPath): string { const r = posix.relative(posix.dirname(from), to); return r.startsWith('.') ? r : `./${r}`; }

function modelDir(tree: Tree, entity: string, version?: number): RepoPath { return tree.repo(`model/${version ? `v${version}/` : ''}${entity}`); }
function entityOf(tree: Tree, name: string): EntityInfo | undefined { return entityIndex(tree).entities.get(name); }
function viewFile(tree: Tree, entity: string, view: string): RepoPath | undefined {
  const e = entityOf(tree, entity);
  if (!e) return undefined;
  const want = `${e.dir}/views/${view}.yaml`;
  return [...e.views.values()].find((v) => v.file === want)?.file;
}

/** Repository path of a new operation file for a route, in the tree's layout. */
export function operationPath(tree: Tree, route: Route, operationId: string): RepoPath {
  const l = tree.manifest.layout;
  if (l.style !== 'paths') return tree.repo(`operations/${operationId}/operation.yaml`);
  let path = route.kind === 'path' ? route.path : `/webhooks/${route.name}`;
  if (l.stripPathPrefix && path.startsWith(l.stripPathPrefix)) path = path.slice(l.stripPathPrefix.length);
  const segs = path.split('/').filter((s) => s && !/^\{.*\}$/.test(s));
  return tree.repo(posix.join(l.pathsDir, ...segs, `${operationId}.yaml`));
}

// ---------------------------------------------------------------------------------------------------------------
// templates (TC-E43-10)

export const DEFAULT_ENTITY_TEMPLATE = { 'x-aspec-entity': { name: '{{Entity}}' }, title: '{{Entity}}', type: 'object', properties: { id: { type: 'integer', minimum: 1, readOnly: true } } };
export const DEFAULT_VIEW_TEMPLATE = { allOf: [{ $ref: '../{{Entity}}.yaml' }, { required: ['id'] }] };

/** A tree template `templates/<entity|view>/<file>.yaml` or the built-in default, with `{{Entity}}` / `{{view}}` substituted. */
export function modelTemplate(tree: Tree, kind: 'entity' | 'view', vars: { Entity: string; view?: string }): unknown {
  const prefix = tree.repo(`${tree.manifest.layout.templates}/${kind}/`);
  const f = [...tree.files.values()].filter((x) => x.path.startsWith(prefix)).sort((a, b) => codePointCompare(a.path, b.path))[0];
  const raw = f ? valueOfText(f.text) : structuredClone(kind === 'entity' ? DEFAULT_ENTITY_TEMPLATE : DEFAULT_VIEW_TEMPLATE);
  const sub = (v: unknown): unknown => {
    if (typeof v === 'string') return v.replace(/\{\{Entity\}\}/g, vars.Entity).replace(/\{\{view\}\}/g, vars.view ?? '');
    if (Array.isArray(v)) return v.map(sub);
    if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'x-aspec-template').map(([k, x]) => [sub(k) as string, sub(x)]));
    return v;
  };
  return sub(raw);
}

// ---------------------------------------------------------------------------------------------------------------
// additions

export interface ViewSpecInput { required?: string[]; exclude?: string[]; tighten?: Record<string, Record<string, unknown>>; embed?: Record<string, string>; closed?: boolean; keep?: string[]; version?: number }

/** `aspec new view <Entity> <name>` (UC-05). `embed`: property → `<Entity>/<view>` of a related entity. */
export function planNewView(tree: Tree, entity: string, name: string, s: ViewSpecInput = {}): ScaffoldPlan {
  const p = plan();
  const e = entityOf(tree, entity);
  if (!e) return fail(p, bad('unknown-entity', entity));
  const file = `${e.dir}/views/${s.version ? `v${s.version}/` : ''}${name}.yaml`;
  if (tree.file(file)) return fail(p, bad('exists', file));
  const tpl = modelTemplate(tree, 'view', { Entity: e.dir.slice(e.dir.lastIndexOf('/') + 1), view: name }) as { allOf: unknown[] };
  const over: Record<string, unknown> = isPlainObject(tpl.allOf?.[1]) ? { ...(tpl.allOf[1] as object) } : {};
  const props: Record<string, unknown> = {};
  for (const x of s.exclude ?? []) props[x] = false;
  for (const [k, v] of Object.entries(s.tighten ?? {})) props[k] = v;
  for (const [k, target] of Object.entries(s.embed ?? {})) {
    const vf = viewFile(tree, target.slice(0, target.indexOf('/')), target.slice(target.indexOf('/') + 1));
    if (!vf) return fail(p, bad('unknown-view', target));
    props[k] = { $ref: rel(file, vf) };
  }
  for (const k of s.keep ?? []) if (!(k in props)) props[k] = {};
  if (s.required) over.required = s.required;
  if (Object.keys(props).length) over.properties = props;
  if (s.closed) over.unevaluatedProperties = false;
  const entityRef = rel(file, e.file);
  p.writes.set(file, serialize(tree, file, { allOf: [{ $ref: entityRef }, ...(Object.keys(over).length ? [over] : [])] }));
  return p;
}

/** `aspec new entity <Name>` (UC-06): entity file (template), optional views and example records. */
export function planNewEntity(tree: Tree, name: string, o: { fields: Record<string, unknown>; title?: string; views?: Record<string, ViewSpecInput>; examples?: Record<string, Record<string, unknown>>; version?: number }): ScaffoldPlan {
  const p = plan();
  if (entityOf(tree, name)) return fail(p, bad('exists', name));
  const dir = modelDir(tree, name, o.version);
  const file = `${dir}/${name}.yaml`;
  const tpl = modelTemplate(tree, 'entity', { Entity: name }) as Record<string, unknown>;
  const value = { ...tpl, ...(o.title ? { title: o.title } : {}), properties: { ...(isPlainObject(tpl.properties) ? tpl.properties : {}), ...o.fields } };
  p.writes.set(file, serialize(tree, file, value));
  if (o.examples) p.writes.set(`${dir}/examples.yaml`, serialize(tree, `${dir}/examples.yaml`, o.examples));
  for (const [vn, spec] of Object.entries(o.views ?? {})) {
    const vf = `${dir}/views/${vn}.yaml`;
    const over: Record<string, unknown> = {};
    if (spec.required) over.required = spec.required;
    const props: Record<string, unknown> = {};
    for (const x of spec.exclude ?? []) props[x] = false;
    for (const [k, v] of Object.entries(spec.tighten ?? {})) props[k] = v;
    if (Object.keys(props).length) over.properties = props;
    p.writes.set(vf, serialize(tree, vf, { allOf: [{ $ref: `../${name}.yaml` }, ...(Object.keys(over).length ? [over] : [])] }));
  }
  return p;
}

export interface EndpointInput {
  route: string;
  operationId?: string;
  summary?: string;
  tags?: string[];
  parameters?: unknown[];
  /** request body view `<Entity>/<view>` */
  request?: string;
  /** status → `<Entity>/<view>` (`[]` suffix for an array) or `null` for no body */
  responses: Record<string, { view?: string; description: string }>;
}

/** `aspec new <operationId> --route … --request <E>/<view> --response 200=<E>/<view>` (UC-04), both layouts. */
export function planNewEndpoint(tree: Tree, o: EndpointInput): ScaffoldPlan {
  const p = plan();
  const m = /^([A-Z]+) (\/.*)$/.exec(o.route);
  if (!m) return fail(p, bad('route-form', o.route));
  const route: Route = { kind: 'path', method: m[1]!, path: m[2]! };
  for (const op of tree.operations.values()) if (op.route && routeKey(op.route) === routeKey(route)) return fail(p, bad('route-collision', o.route));
  const operationId = o.operationId ?? pathOperationId(route.method, route.path);
  const file = operationPath(tree, route, operationId);
  if (tree.file(file)) return fail(p, bad('exists', file));
  const body = (spec: string) => {
    const arr = spec.endsWith('[]');
    const sp = spec.replace(/\[\]$/, '');
    const vf = viewFile(tree, sp.slice(0, sp.indexOf('/')), sp.slice(sp.indexOf('/') + 1));
    if (!vf) return undefined;
    const ref = { $ref: rel(file, vf) };
    return { 'application/json': { schema: arr ? { type: 'array', items: ref } : ref } };
  };
  const value: Record<string, unknown> = { 'x-aspec-route': o.route, ...(o.summary ? { summary: o.summary } : {}), ...(o.tags ? { tags: o.tags } : {}), ...(o.parameters ? { parameters: o.parameters } : {}) };
  if (o.request) { const c = body(o.request); if (!c) return fail(p, bad('unknown-view', o.request)); value.requestBody = { required: true, content: c }; }
  const responses: Record<string, unknown> = {};
  for (const [st, r] of Object.entries(o.responses)) {
    if (!r.view) { responses[st] = { description: r.description }; continue; }
    const c = body(r.view);
    if (!c) return fail(p, bad('unknown-view', r.view));
    responses[st] = { description: r.description, content: c };
  }
  value.responses = responses;
  p.writes.set(file, serialize(tree, file, value));
  p.planned.push({ type: 'new-operation', route: o.route, operationId, names: [] });
  p.info.file = file;
  p.info.operationId = operationId;
  return p;
}

/** Endpoint override (UC-07): replace the `$ref` at `pointer` (a schema slot) with `allOf: [{$ref}, override]`. */
export function planOverride(tree: Tree, operationId: string, pointer: string, override: Record<string, unknown>): ScaffoldPlan {
  const p = plan();
  const file = tree.operations.get(operationId)?.file;
  if (!file) return fail(p, bad('unknown-view', operationId));
  const segs = pointer.split('/').slice(1).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur: unknown = tree.file(file)!.value;
  for (const s of segs) cur = isPlainObject(cur) ? cur[s] : Array.isArray(cur) ? cur[Number(s)] : undefined;
  if (!isPlainObject(cur) || typeof cur.$ref !== 'string') return fail(p, bad('unknown-view', pointer));
  patch(tree, p, file, [{ op: 'replace', path: pointer, value: { allOf: [{ $ref: cur.$ref }, override] } }]);
  return p;
}

/**
 * Add a field to an entity and expose it only in the named views (UC-09, the E-38 TC-01 remedy): every other open view
 * of the entity gets `field: false`, closed views in `exposeIn` keep it explicitly; an example record gets the value.
 */
export function planAddField(tree: Tree, entity: string, field: string, schema: Record<string, unknown>, o: { exposeIn: string[]; example?: { record: string; value: unknown } }): ScaffoldPlan {
  const p = plan();
  const e = entityOf(tree, entity);
  if (!e) return fail(p, bad('unknown-entity', entity));
  if (field in e.fields) return fail(p, bad('field-exists', field));
  patch(tree, p, e.file, [{ op: 'add', path: `/properties/${esc(field)}`, value: schema }]);
  const exposed: string[] = [];
  const hidden: string[] = [];
  for (const v of [...e.views.values()].sort((a, b) => codePointCompare(a.file, b.file))) {
    const short = posix.basename(v.file, '.yaml');
    const val = tree.file(v.file)!.value as { allOf: unknown[] };
    const want = o.exposeIn.includes(short);
    if (v.closed) {
      if (want) { patch(tree, p, v.file, [{ op: 'add', path: `/allOf/1/properties/${esc(field)}`, value: {} }]); exposed.push(v.name); }
      else hidden.push(v.name);
      continue;
    }
    if (want) { exposed.push(v.name); continue; }
    const over = val.allOf[1];
    if (!isPlainObject(over)) patch(tree, p, v.file, [{ op: 'add', path: '/allOf/1', value: { properties: { [field]: false } } }]);
    else if (!isPlainObject(over.properties)) patch(tree, p, v.file, [{ op: 'add', path: '/allOf/1/properties', value: { [field]: false } }]);
    else patch(tree, p, v.file, [{ op: 'add', path: `/allOf/1/properties/${esc(field)}`, value: false }]);
    hidden.push(v.name);
  }
  if (o.example && e.examplesFile) patch(tree, p, e.examplesFile, [{ op: 'add', path: `/${esc(o.example.record)}/${esc(field)}`, value: o.example.value }]);
  p.info = { exposed, hidden };
  return p;
}

/** Deprecate a field (UC-11 step 1): `deprecated: true` on the entity field. */
export function planDeprecateField(tree: Tree, entity: string, field: string): ScaffoldPlan {
  const p = plan();
  const e = entityOf(tree, entity);
  if (!e) return fail(p, bad('unknown-entity', entity));
  if (!(field in e.fields)) return fail(p, bad('unknown-field', field));
  patch(tree, p, e.file, [{ op: 'add', path: `/properties/${esc(field)}/deprecated`, value: true }]);
  return p;
}

/** Remove a field (UC-11 step 2): from the entity, from every view (exclusions, tightenings, required) and record. */
export function planRemoveField(tree: Tree, entity: string, field: string): ScaffoldPlan {
  const p = plan();
  const e = entityOf(tree, entity);
  if (!e) return fail(p, bad('unknown-entity', entity));
  if (!(field in e.fields)) return fail(p, bad('unknown-field', field));
  patch(tree, p, e.file, [{ op: 'remove', path: `/properties/${esc(field)}` }]);
  for (const v of e.views.values()) {
    const val = tree.file(v.file)!.value as { allOf: unknown[] };
    const ops: JsonPatchOp[] = [];
    val.allOf.forEach((m, i) => {
      if (!isPlainObject(m)) return;
      if (isPlainObject(m.properties) && field in m.properties) ops.push(Object.keys(m.properties).length === 1 ? { op: 'remove', path: `/allOf/${i}/properties` } : { op: 'remove', path: `/allOf/${i}/properties/${esc(field)}` });
      if (Array.isArray(m.required) && m.required.includes(field)) ops.push({ op: 'replace', path: `/allOf/${i}/required`, value: m.required.filter((x) => x !== field) });
    });
    if (ops.length) patch(tree, p, v.file, ops);
  }
  if (e.examplesFile) {
    const recs = tree.file(e.examplesFile)!.value;
    const ops: JsonPatchOp[] = [];
    if (isPlainObject(recs)) for (const [rn, r] of Object.entries(recs)) if (isPlainObject(r) && field in r) ops.push({ op: 'remove', path: `/${esc(rn)}/${esc(field)}` });
    if (ops.length) patch(tree, p, e.examplesFile, ops);
  }
  return p;
}

// ---------------------------------------------------------------------------------------------------------------
// renames (UC-12)

/** Rename a field everywhere: entity, views (properties, required), example records. */
export function planRenameField(tree: Tree, entity: string, from: string, to: string): ScaffoldPlan {
  const p = plan();
  const e = entityOf(tree, entity);
  if (!e) return fail(p, bad('unknown-entity', entity));
  if (!(from in e.fields)) return fail(p, bad('unknown-field', from));
  if (to in e.fields) return fail(p, bad('field-exists', to));
  const renameKey = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k === from ? to : k, v]));
  const ev = tree.file(e.file)!.value as Record<string, unknown>;
  patch(tree, p, e.file, [{ op: 'replace', path: '/properties', value: renameKey(ev.properties as Record<string, unknown>) }]);
  for (const v of e.views.values()) {
    const val = tree.file(v.file)!.value as { allOf: unknown[] };
    const ops: JsonPatchOp[] = [];
    val.allOf.forEach((m, i) => {
      if (!isPlainObject(m)) return;
      if (isPlainObject(m.properties) && from in m.properties) ops.push({ op: 'replace', path: `/allOf/${i}/properties`, value: renameKey(m.properties) });
      if (Array.isArray(m.required) && m.required.includes(from)) ops.push({ op: 'replace', path: `/allOf/${i}/required`, value: m.required.map((x) => (x === from ? to : x)) });
    });
    if (ops.length) patch(tree, p, v.file, ops);
  }
  if (e.examplesFile) {
    const recs = tree.file(e.examplesFile)!.value;
    if (isPlainObject(recs)) {
      const ops: JsonPatchOp[] = Object.entries(recs).filter(([, r]) => isPlainObject(r) && from in r).map(([k, r]) => ({ op: 'replace' as const, path: `/${esc(k)}`, value: renameKey(r as Record<string, unknown>) }));
      if (ops.length) patch(tree, p, e.examplesFile, ops);
    }
  }
  return p;
}

function applyRelocation(tree: Tree, p: ScaffoldPlan, map: Map<RepoPath, RepoPath>): void {
  const r = relocate(tree, buildGraph(tree), map);
  for (const d of r.deletes) p.writes.set(d, null);
  for (const [path, content] of r.writes) p.writes.set(path, content);
  p.planned.push(...[...map].map(([from, to]) => ({ type: 'relocation' as const, from: { file: from, pointer: '' }, to: { file: to, pointer: '' } })));
}

/** Rename a view file (component name follows the file name); every reference is rewritten. */
export function planRenameView(tree: Tree, entity: string, from: string, to: string): ScaffoldPlan {
  const p = plan();
  const vf = viewFile(tree, entity, from);
  if (!vf) return fail(p, bad('unknown-view', `${entity}/${from}`));
  const dest = `${posix.dirname(vf)}/${to}.yaml`;
  if (tree.file(dest)) return fail(p, bad('exists', dest));
  applyRelocation(tree, p, new Map([[vf, dest]]));
  return p;
}

/**
 * Rename an entity: its folder and file, `x-aspec-entity.name`, `x-aspec-relation` values in other entities, and the
 * `uses` keys of every stamped operation (the revision history moves with the entity).
 */
export function planRenameEntity(tree: Tree, from: string, to: string): ScaffoldPlan {
  const p = plan();
  const e = entityOf(tree, from);
  if (!e) return fail(p, bad('unknown-entity', from));
  if (entityOf(tree, to)) return fail(p, bad('exists', to));
  const newDir = `${e.dir.slice(0, e.dir.lastIndexOf('/'))}/${to}`;
  const map = new Map<RepoPath, RepoPath>();
  for (const f of tree.files.values()) {
    if (!f.path.startsWith(e.dir + '/')) continue;
    const restPath = f.path.slice(e.dir.length + 1);
    map.set(f.path, `${newDir}/${restPath === `${from}.yaml` ? `${to}.yaml` : restPath}`);
  }
  applyRelocation(tree, p, map);
  const newFile = map.get(e.file)!;
  const cur = valueOfText(p.writes.get(newFile) ?? tree.file(e.file)!.text) as Record<string, unknown>;
  const ops: JsonPatchOp[] = [{ op: 'replace', path: '/x-aspec-entity', value: { ...(isPlainObject(cur['x-aspec-entity']) ? cur['x-aspec-entity'] : {}), name: to } }];
  if (cur.title === from) ops.push({ op: 'replace', path: '/title', value: to });
  p.writes.set(newFile, applyPatchToText(p.writes.get(newFile) ?? tree.file(e.file)!.text, rootContextForKind('entity'), ops));
  // relations naming the entity
  for (const other of entityIndex(tree).entities.values()) {
    if (other.name === from) continue;
    const rops: JsonPatchOp[] = Object.entries(other.relations).filter(([, t]) => t === from).map(([field]) => ({ op: 'replace', path: `/properties/${esc(field)}/x-aspec-relation`, value: to }));
    if (rops.length) patch(tree, p, other.file, rops);
  }
  // uses keys of stamped operations
  for (const op of tree.operationFiles()) {
    const v = op.value as Record<string, unknown>;
    const b = isPlainObject(v?.[REV_KEY]) ? (v[REV_KEY] as Record<string, unknown>) : undefined;
    if (!b || !isPlainObject(b.uses) || !(from in b.uses)) continue;
    const uses = Object.fromEntries(Object.entries(b.uses).map(([k, n]) => [k === from ? to : k, n]).sort((x, y) => codePointCompare(x[0] as string, y[0] as string)));
    const target = map.get(op.path) ?? op.path;
    const text = p.writes.get(target) ?? op.text;
    p.writes.set(target, applyPatchToText(text, rootContextForKind('operation'), [{ op: 'replace', path: `/${REV_KEY}/uses`, value: uses }]));
  }
  p.info.moved = Object.fromEntries(map);
  return p;
}

// ---------------------------------------------------------------------------------------------------------------
// deletions (UC-13)

/** Views no file outside the view itself references (after `writes` are applied). */
export function unusedViews(tree: Tree): string[] {
  const g = buildGraph(tree);
  const idx = entityIndex(tree);
  return [...idx.views.values()].filter((v) => !(g.inbound.get(v.file) ?? []).some((e) => e.from !== v.file)).map((v) => v.name).sort(codePointCompare);
}

export function planDeleteEndpoint(tree: Tree, operationId: string): ScaffoldPlan {
  const p = plan();
  const op = tree.operations.get(operationId);
  if (!op?.file) return fail(p, bad('unknown-view', operationId));
  p.writes.set(op.file, null);
  for (const ex of op.examples.values()) p.writes.set(ex, null);
  return p;
}

export function planDeleteView(tree: Tree, entity: string, view: string): ScaffoldPlan {
  const p = plan();
  const vf = viewFile(tree, entity, view);
  if (!vf) return fail(p, bad('unknown-view', `${entity}/${view}`));
  const users = (buildGraph(tree).inbound.get(vf) ?? []).filter((e) => e.from !== vf).map((e) => e.from);
  if (users.length) return fail(p, bad('referenced', [...new Set(users)].sort(codePointCompare)));
  p.writes.set(vf, null);
  return p;
}

/** Delete an entity with its views, fragments and records; refused while anything outside it references it. */
export function planDeleteEntity(tree: Tree, entity: string): ScaffoldPlan {
  const p = plan();
  const e = entityOf(tree, entity);
  if (!e) return fail(p, bad('unknown-entity', entity));
  const inside = (f: RepoPath) => f.startsWith(e.dir + '/');
  const g = buildGraph(tree);
  const users = new Set<RepoPath>();
  for (const f of tree.files.keys()) if (inside(f)) for (const ed of g.inbound.get(f) ?? []) if (!inside(ed.from)) users.add(ed.from);
  for (const other of entityIndex(tree).entities.values()) if (other.name !== entity && Object.values(other.relations).includes(entity)) users.add(other.file);
  if (users.size) return fail(p, bad('referenced', [...users].sort(codePointCompare)));
  for (const f of tree.files.keys()) if (inside(f)) p.writes.set(f, null);
  return p;
}

// ---------------------------------------------------------------------------------------------------------------
// execution

/** Apply a scaffold plan to a file map (tests, in-memory workflows). */
export function applyToFiles(files: Record<string, string>, p: ScaffoldPlan): Record<string, string> {
  const out = { ...files };
  for (const [path, c] of p.writes) { if (c === null) delete out[path]; else out[path] = c; }
  return out;
}

/** Run a scaffold plan as one fix transaction (gate `additive` for additions, `none` for deliberate API changes). */
export async function executeScaffold(o: { root: string; before: Tree; plan: ScaffoldPlan; gate: GateMode | 'none'; write?: boolean }): Promise<TxnResult> {
  const edits = [...o.plan.writes].map(([file, content]) => (content === null ? { kind: 'delete' as const, file } : { kind: 'write' as const, file, content }));
  const txn = await buildTxnPlan(o.before, o.before.store, [{ resolves: [], action: 'create', planned: o.plan.planned, edits }], o.gate);
  const check = (t: Tree) => runCheck(t, { engine: 'none' });
  const before = await check(o.before);
  return runTransaction({ root: o.root, command: 'new', plan: txn, before: o.before, beforeFindings: before.findings, check, write: o.write !== false });
}

