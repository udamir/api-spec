/**
 * Entity, field, relation and view operations (Migrations design §4.1; EMD §3).
 */
import { posix } from 'node:path';
import { clone, codePointCompare, isPlainObject } from '../../util/canon.ts';
import type { TreeState } from '../../change/state.ts';
import { classifyModel } from '../../layout/tree.ts';
import { excludeInProjection, isRouteArg, projectionSites } from '../inline.ts';
import {
  copyWithRefs, endpointFor, endpointsOf, entitiesOf, entityDirFor, entityFileFor, referrers, relRef, resolvedEndpointsOf, rewriteRefsAfterMoves, viewFileFor, viewRefOf, viewsOfEntity,
} from '../model.ts';
import {
  applyPartial, entityOf, obj, OpError, optStr, overrideOf, props, renameKeyInPlace, resolveSymbols, restorePartial, str, strList, tidyView, viewFile, type ChangeSpec, type OpCtx, type OpDef,
} from './base.ts';

const ent = (a: Record<string, unknown>) => str(a, 'entity');

function fieldSchema(ctx: OpCtx, entity: string, field: string): { file: string; value: Record<string, unknown>; fields: Record<string, unknown> } {
  const e = entityOf(ctx, entity);
  const value = ctx.get(e.file) as Record<string, unknown>;
  const fields = props(value);
  if (!(field in fields)) throw new OpError('missing', `field ${entity}.${field} does not exist`, { file: e.file, path: `properties/${field}` });
  return { file: e.file, value, fields };
}

function stateFields(s: TreeState, entity: string): Record<string, unknown> {
  const e = entitiesOf(s).get(entity);
  const v = e ? s.files.get(e.file)?.value : undefined;
  return isPlainObject(v) && isPlainObject(v.properties) ? (v.properties as Record<string, unknown>) : {};
}

function viewOver(s: TreeState, file: string): Record<string, unknown> {
  const v = s.files.get(file)?.value;
  const o = isPlainObject(v) && Array.isArray(v.allOf) ? v.allOf[1] : undefined;
  return isPlainObject(o) ? o : {};
}

/** Whether a view lets a field through (not excluded; listed when the view is closed). */
export function viewExposes(s: TreeState, viewFile: string, field: string): boolean {
  const o = viewOver(s, viewFile);
  const p = isPlainObject(o.properties) ? o.properties : {};
  if (p[field] === false) return false;
  if (o.unevaluatedProperties === false) return field in p;
  return true;
}

/** Views (and inline projections) of an entity that reach an endpoint. */
function usedViews(s: TreeState, entity: string): string[] {
  const res = resolvedEndpointsOf(s);
  return viewsOfEntity(s, entity).filter((v) => [...res.values()].some((r) => r.closure.has(v)));
}

// ---------------------------------------------------------------------------------------------------------------
// entity

const createEntity: OpDef = {
  name: 'createEntity', area: 'entity', required: ['entity', 'schema'], optional: ['views', 'examples'],
  target: (a) => `entity:${a.entity}`,
  apply(ctx, a) {
    const name = ent(a);
    const file = entityFileFor(name);
    if (ctx.has(file)) throw new OpError('exists', `entity ${name} already exists`, { file, path: '' });
    const schema = resolveSymbols(ctx.s, file, obj(a, 'schema')) as Record<string, unknown>;
    if ('required' in schema) throw new OpError('invalid', 'an entity has no required list (EMD §3.2)');
    ctx.put(file, { 'x-aspec-entity': { name: posix.basename(entityDirFor(name)) }, ...schema });
    const views = a.views === undefined ? {} : obj(a, 'views');
    for (const [v, spec] of Object.entries(views)) createView.apply(ctx, { view: `${name}/${v}`, ...(isPlainObject(spec) ? spec : {}) });
    if (a.examples !== undefined) ctx.put(`${entityDirFor(name)}/examples.yaml`, clone(obj(a, 'examples')));
  },
  inverse: (a) => [{ op: 'deleteEntity', args: { entity: a.entity } }],
};

const deleteEntity: OpDef = {
  name: 'deleteEntity', area: 'entity', required: ['entity'], refs: { entity: ['entity'] },
  target: (a) => `entity:${a.entity}`,
  apply(ctx, a) {
    const e = entityOf(ctx, ent(a));
    const own = [...ctx.s.files.keys()].filter((f) => f.startsWith(e.dir + '/'));
    const outside = own.flatMap((f) => referrers(ctx.s, f)).filter((r) => !r.startsWith(e.dir + '/'));
    if (outside.length) throw new OpError('unsafe', `entity ${e.name} is still referenced`, { file: outside[0]!, path: '' });
    for (const f of own) ctx.del(f);
  },
  inverse(a, before) {
    const e = entitiesOf(before).get(String(a.entity));
    if (!e) return undefined;
    const value = clone(before.files.get(e.file)!.value) as Record<string, unknown>;
    delete value['x-aspec-entity'];
    delete value['x-aspec-rev'];
    const views: Record<string, unknown> = {};
    for (const vf of viewsOfEntity(before, e.name)) views[viewRefOf(vf)!.split('/').slice(1).join('/')] = { schema: clone(before.files.get(vf)!.value) };
    const ex = before.files.get(`${e.dir}/examples.yaml`)?.value;
    return [{ op: 'createEntity', args: { entity: e.name, schema: value, ...(Object.keys(views).length ? { views } : {}), ...(ex !== undefined ? { examples: clone(ex) } : {}) } }];
  },
};

function moveDir(ctx: OpCtx, fromDir: string, toDir: string, fromBase: string, toBase: string, copy: boolean): Map<string, string> {
  const moves = new Map<string, string>();
  for (const f of [...ctx.s.files.keys()].sort(codePointCompare)) {
    if (!f.startsWith(fromDir + '/')) continue;
    let rest = f.slice(fromDir.length + 1);
    if (rest === `${fromBase}.yaml`) rest = `${toBase}.yaml`;
    moves.set(f, `${toDir}/${rest}`);
  }
  for (const to of moves.values()) if (ctx.has(to)) throw new OpError('exists', `target ${to} already exists`, { file: to, path: '' });
  if (copy) {
    for (const [from, to] of moves) ctx.put(to, copyWithRefs(ctx.s.files.get(from)!.value, from, to, moves));
  } else {
    const values = new Map([...moves].map(([from]) => [from, ctx.s.files.get(from)!.value]));
    for (const from of moves.keys()) ctx.del(from);
    for (const [from, to] of moves) ctx.put(to, values.get(from));
    rewriteRefsAfterMoves(ctx.s, moves, (f, v) => ctx.put(f, v));
  }
  return moves;
}

const renameEntity: OpDef = {
  name: 'renameEntity', area: 'entity', required: ['from', 'to'], refs: { entity: ['from'] },
  target: (a) => `entity:${a.from}`,
  apply(ctx, a) {
    const from = str(a, 'from');
    const to = str(a, 'to');
    const e = entityOf(ctx, from);
    if (entitiesOf(ctx.s).has(to)) throw new OpError('exists', `entity ${to} already exists`, { file: entityFileFor(to), path: '' });
    const toDir = posix.join(posix.dirname(e.dir), to);
    const moves = moveDir(ctx, e.dir, toDir, posix.basename(e.dir), to, false);
    const newFile = moves.get(e.file)!;
    const v = ctx.get(newFile) as Record<string, unknown>;
    v['x-aspec-entity'] = { ...(isPlainObject(v['x-aspec-entity']) ? v['x-aspec-entity'] : {}), name: to };
    ctx.put(newFile, v);
    // relations name entities
    for (const [rel, f] of ctx.s.files) {
      if (f.kind !== 'entity') continue;
      const ev = f.value as Record<string, unknown>;
      if (!isPlainObject(ev.properties) || !Object.values(ev.properties).some((p) => isPlainObject(p) && p['x-aspec-relation'] === from)) continue;
      const nv = clone(ev);
      for (const p of Object.values(nv.properties as Record<string, unknown>)) if (isPlainObject(p) && p['x-aspec-relation'] === from) p['x-aspec-relation'] = to;
      ctx.put(rel, nv);
    }
    ctx.intents.push({ kind: 'rename-entity', from, to });
    for (const [f, t] of moves) ctx.intents.push({ kind: 'move-file', from: f, to: t });
  },
  inverse: (a) => [{ op: 'renameEntity', args: { from: a.to, to: a.from } }],
};

const forkEntity: OpDef = {
  name: 'forkEntity', area: 'entity', required: ['entity', 'to'], refs: { entity: ['entity'] },
  target: (a) => `entity:${a.entity}`,
  apply(ctx, a) {
    const e = entityOf(ctx, ent(a));
    const m = /^v(\d+)$/.exec(str(a, 'to'));
    if (!m) throw new OpError('invalid', 'argument to must be v<n>');
    const base = posix.basename(e.dir);
    const toDir = `model/v${m[1]}/${base}`;
    moveDir(ctx, e.dir, toDir, base, base, true);
    const nf = `${toDir}/${base}.yaml`;
    const v = ctx.get(nf) as Record<string, unknown>;
    delete v['x-aspec-rev'];
    ctx.put(nf, v);
    ctx.intents.push({ kind: 'fork-entity', from: e.name, to: `${base}V${m[1]}` });
  },
  inverse: (a, before) => { const e = entitiesOf(before).get(String(a.entity)); return e ? [{ op: 'deleteEntity', args: { entity: `${posix.basename(e.dir)}V${String(a.to).slice(1)}` } }] : undefined; },
};

const setEntityMeta: OpDef = {
  name: 'setEntityMeta', area: 'entity', required: ['entity'], optional: ['title', 'description', 'unique'], refs: { entity: ['entity'] },
  target: (a) => `entity:${a.entity}`,
  apply(ctx, a) {
    const e = entityOf(ctx, ent(a));
    const v = ctx.get(e.file) as Record<string, unknown>;
    const set: Record<string, unknown> = {};
    if ('title' in a) set.title = a.title;
    if ('description' in a) set.description = a.description;
    if ('unique' in a) set['x-aspec-unique'] = a.unique;
    applyPartial(v, set);
    ctx.put(e.file, v);
  },
  inverse(a, before) {
    const e = entitiesOf(before).get(String(a.entity));
    const v = e ? before.files.get(e.file)!.value as Record<string, unknown> : {};
    const out: Record<string, unknown> = { entity: a.entity };
    if ('title' in a) out.title = v.title ?? null;
    if ('description' in a) out.description = v.description ?? null;
    if ('unique' in a) out.unique = v['x-aspec-unique'] ?? null;
    return [{ op: 'setEntityMeta', args: out }];
  },
};

// ---------------------------------------------------------------------------------------------------------------
// field

const fieldRefs = { entity: ['entity'], field: [['entity', 'field']] as [string, string][] };

function excludeIn(ctx: OpCtx, viewF: string, field: string): void {
  const v = ctx.get(viewF) as Record<string, unknown>;
  const o = overrideOf(v);
  if (o.unevaluatedProperties === false) { if (isPlainObject(o.properties)) delete o.properties[field]; }
  else { const p = props(o); p[field] = false; }
  if (Array.isArray(o.required)) o.required = o.required.filter((x) => x !== field);
  tidyView(v);
  ctx.put(viewF, v);
}

const addField: OpDef = {
  name: 'addField', area: 'field', required: ['entity', 'field', 'schema'], optional: ['in'], refs: { entity: ['entity'] },
  target: (a) => `field:${a.entity}.${a.field}`,
  valueArg: (a, s) => { const e = entitiesOf(s).get(String(a.entity)); return e ? { file: e.file, path: `properties/${a.field}`, arg: 'schema' } : undefined; },
  apply(ctx, a) {
    const e = entityOf(ctx, ent(a));
    const field = str(a, 'field');
    const v = ctx.get(e.file) as Record<string, unknown>;
    const fields = props(v);
    if (field in fields) throw new OpError('exists', `field ${e.name}.${field} already exists`, { file: e.file, path: `properties/${field}` });
    fields[field] = resolveSymbols(ctx.s, e.file, obj(a, 'schema'));
    ctx.put(e.file, v);
    const inList = strList(a, 'in');
    if (inList) {
      // `in` names views (`Entity/view`, `view`) and endpoints (`POST /api/v1/x`) whose inline projections keep the field
      const inViews = inList.filter((x) => !isRouteArg(x));
      const keepFiles = new Set(inList.filter(isRouteArg).map((x) => { const ep = endpointFor(ctx.s, x); if (!ep) throw new OpError('missing', `endpoint ${x} does not exist`); return ep.file; }));
      for (const site of projectionSites(ctx.s, e.file)) if (!keepFiles.has(site.file)) excludeInProjection(ctx, site, field);
      const keep = new Set(inViews.map((x) => viewFile(ctx, x.includes('/') ? x : `${e.name}/${x}`)));
      for (const vf of viewsOfEntity(ctx.s, e.name)) {
        if (keep.has(vf)) {
          const vv = ctx.get(vf) as Record<string, unknown>;
          const o = overrideOf(vv);
          if (o.unevaluatedProperties === false) { props(o)[field] = {}; ctx.put(vf, vv); }
        } else if (viewExposes(ctx.s, vf, field)) excludeIn(ctx, vf, field);
      }
    }
  },
  inverse: (a) => [{ op: 'removeField', args: { entity: a.entity, field: a.field } }],
};

const removeField: OpDef = {
  name: 'removeField', area: 'field', required: ['entity', 'field'], optional: ['force'], refs: fieldRefs,
  target: (a) => `field:${a.entity}.${a.field}`,
  apply(ctx, a) {
    const { file, value, fields } = fieldSchema(ctx, ent(a), str(a, 'field'));
    const field = str(a, 'field');
    if (a.force !== true) {
      const exposing = usedViews(ctx.s, ent(a)).filter((vf) => viewExposes(ctx.s, vf, field));
      if (exposing.length) throw new OpError('unsafe', `field ${ent(a)}.${field} is exposed by a view used by an endpoint`, { file: exposing[0]!, path: '' });
    }
    delete fields[field];
    ctx.put(file, value);
    for (const vf of viewsOfEntity(ctx.s, ent(a))) {
      const vv = ctx.get(vf) as Record<string, unknown>;
      const o = isPlainObject(vv) && Array.isArray(vv.allOf) && isPlainObject(vv.allOf[1]) ? vv.allOf[1] : undefined;
      if (!o) continue;
      let ch = false;
      if (isPlainObject(o.properties) && field in o.properties) { delete o.properties[field]; ch = true; }
      if (Array.isArray(o.required) && o.required.includes(field)) { o.required = o.required.filter((x) => x !== field); ch = true; }
      if (ch) { tidyView(vv); ctx.put(vf, vv); }
    }
  },
  inverse(a, before) {
    const f = stateFields(before, String(a.entity))[String(a.field)];
    if (f === undefined) return undefined;
    const views = viewsOfEntity(before, String(a.entity));
    const exposed = views.filter((vf) => viewExposes(before, vf, String(a.field))).map((vf) => viewRefOf(vf)!);
    const out: ChangeSpec[] = [{ op: 'addField', args: { entity: a.entity, field: a.field, schema: clone(f), ...(exposed.length < views.length ? { in: exposed } : {}) } }];
    for (const vf of views) {
      const o = viewOver(before, vf);
      if (isPlainObject(o.properties) && isPlainObject(o.properties[String(a.field)])) out.push({ op: 'tightenInView', args: { view: viewRefOf(vf), field: a.field, set: clone(o.properties[String(a.field)]) } });
      if (Array.isArray(o.required) && o.required.includes(a.field)) out.push({ op: 'requireField', args: { view: viewRefOf(vf), field: a.field } });
    }
    return out;
  },
};

const renameField: OpDef = {
  name: 'renameField', area: 'field', required: ['entity', 'from', 'to'], refs: { entity: ['entity'], field: [['entity', 'from']] },
  target: (a) => `field:${a.entity}.${a.from}`,
  apply(ctx, a) {
    const from = str(a, 'from');
    const to = str(a, 'to');
    const { file, value, fields } = fieldSchema(ctx, ent(a), from);
    if (to in fields) throw new OpError('exists', `field ${ent(a)}.${to} already exists`, { file, path: `properties/${to}` });
    value.properties = renameKeyInPlace(fields, from, to);
    ctx.put(file, value);
    for (const vf of viewsOfEntity(ctx.s, ent(a))) {
      const vv = ctx.get(vf) as Record<string, unknown>;
      const o = isPlainObject(vv) && Array.isArray(vv.allOf) && isPlainObject(vv.allOf[1]) ? vv.allOf[1] : undefined;
      if (!o) continue;
      let ch = false;
      if (isPlainObject(o.properties) && from in o.properties) { o.properties = renameKeyInPlace(o.properties, from, to); ch = true; }
      if (Array.isArray(o.required) && o.required.includes(from)) { o.required = o.required.map((x) => x === from ? to : x); ch = true; }
      if (ch) ctx.put(vf, vv);
    }
    const exf = `${posix.dirname(file)}/examples.yaml`;
    const ex = ctx.get(exf);
    if (isPlainObject(ex)) {
      let ch = false;
      for (const [k, r] of Object.entries(ex)) if (isPlainObject(r) && from in r) { ex[k] = renameKeyInPlace(r, from, to); ch = true; }
      if (ch) ctx.put(exf, ex);
    }
    ctx.intents.push({ kind: 'rename-field', entity: ent(a), from, to });
  },
  inverse: (a) => [{ op: 'renameField', args: { entity: a.entity, from: a.to, to: a.from } }],
};

const changeField: OpDef = {
  name: 'changeField', area: 'field', required: ['entity', 'field', 'schema'], refs: fieldRefs,
  target: (a) => `field:${a.entity}.${a.field}`,
  valueArg: (a, s) => { const e = entitiesOf(s).get(String(a.entity)); return e ? { file: e.file, path: `properties/${a.field}`, arg: 'schema' } : undefined; },
  apply(ctx, a) {
    const { file, value, fields } = fieldSchema(ctx, ent(a), str(a, 'field'));
    fields[str(a, 'field')] = resolveSymbols(ctx.s, file, obj(a, 'schema'));
    ctx.put(file, value);
  },
  inverse: (a, before) => { const f = stateFields(before, String(a.entity))[String(a.field)]; return f === undefined ? undefined : [{ op: 'changeField', args: { entity: a.entity, field: a.field, schema: clone(f) } }]; },
};

function keywordOp(name: 'loosenField' | 'tightenField', inv: 'loosenField' | 'tightenField'): OpDef {
  return {
    name, area: 'field', required: ['entity', 'field', 'set'], refs: fieldRefs,
    target: (a) => `field:${a.entity}.${a.field}`,
    apply(ctx, a) {
      const { file, value, fields } = fieldSchema(ctx, ent(a), str(a, 'field'));
      const f = fields[str(a, 'field')];
      if (!isPlainObject(f)) throw new OpError('invalid', 'the field schema is not a mapping');
      applyPartial(f, obj(a, 'set'));
      ctx.put(file, value);
    },
    inverse: (a, before) => {
      const f = stateFields(before, String(a.entity))[String(a.field)];
      return isPlainObject(f) && isPlainObject(a.set) ? [{ op: inv, args: { entity: a.entity, field: a.field, set: restorePartial(f, a.set) } }] : undefined;
    },
  };
}

const deprecateField: OpDef = {
  name: 'deprecateField', area: 'field', required: ['entity', 'field'], optional: ['deprecated'], refs: fieldRefs,
  target: (a) => `field:${a.entity}.${a.field}`,
  apply(ctx, a) {
    const { file, value, fields } = fieldSchema(ctx, ent(a), str(a, 'field'));
    const f = fields[str(a, 'field')] as Record<string, unknown>;
    if (a.deprecated === false) delete f.deprecated; else f.deprecated = true;
    ctx.put(file, value);
  },
  inverse: (a, before) => { const f = stateFields(before, String(a.entity))[String(a.field)]; return [{ op: 'deprecateField', args: { entity: a.entity, field: a.field, deprecated: isPlainObject(f) && f.deprecated === true } }]; },
};

const setFieldDoc: OpDef = {
  name: 'setFieldDoc', area: 'field', required: ['entity', 'field', 'description'], refs: fieldRefs,
  target: (a) => `field:${a.entity}.${a.field}`,
  valueArg: (a, s) => { const e = entitiesOf(s).get(String(a.entity)); return e ? { file: e.file, path: `properties/${a.field}/description`, arg: 'description' } : undefined; },
  apply(ctx, a) {
    const { file, value, fields } = fieldSchema(ctx, ent(a), str(a, 'field'));
    applyPartial(fields[str(a, 'field')] as Record<string, unknown>, { description: a.description === null ? null : str(a, 'description') });
    ctx.put(file, value);
  },
  inverse: (a, before) => { const f = stateFields(before, String(a.entity))[String(a.field)]; return [{ op: 'setFieldDoc', args: { entity: a.entity, field: a.field, description: isPlainObject(f) && typeof f.description === 'string' ? f.description : null } }]; },
};

// ---------------------------------------------------------------------------------------------------------------
// relation

const addRelation: OpDef = {
  name: 'addRelation', area: 'relation', required: ['entity', 'field', 'to'], optional: ['schema'], refs: { entity: ['entity', 'to'] },
  target: (a) => `field:${a.entity}.${a.field}`,
  apply(ctx, a) {
    const e = entityOf(ctx, ent(a));
    entityOf(ctx, str(a, 'to'));
    const v = ctx.get(e.file) as Record<string, unknown>;
    const fields = props(v);
    const field = str(a, 'field');
    if (!(field in fields)) fields[field] = a.schema !== undefined ? clone(obj(a, 'schema')) : { type: 'integer', minimum: 1 };
    const f = fields[field];
    if (!isPlainObject(f)) throw new OpError('invalid', 'the field schema is not a mapping');
    if (f['x-aspec-relation'] === a.to) throw new OpError('exists', 'the relation already exists', { file: e.file, path: `properties/${field}/x-aspec-relation` });
    f['x-aspec-relation'] = a.to;
    ctx.put(e.file, v);
  },
  inverse: (a, before) => (String(a.field) in stateFields(before, String(a.entity)) ? [{ op: 'removeRelation', args: { entity: a.entity, field: a.field } }] : [{ op: 'removeField', args: { entity: a.entity, field: a.field, force: true } }]),
};

const removeRelation: OpDef = {
  name: 'removeRelation', area: 'relation', required: ['entity', 'field'], refs: fieldRefs,
  target: (a) => `field:${a.entity}.${a.field}`,
  apply(ctx, a) {
    const { file, value, fields } = fieldSchema(ctx, ent(a), str(a, 'field'));
    const f = fields[str(a, 'field')] as Record<string, unknown>;
    if (!('x-aspec-relation' in f)) throw new OpError('missing', 'the field has no relation', { file, path: `properties/${a.field}/x-aspec-relation` });
    delete f['x-aspec-relation'];
    ctx.put(file, value);
  },
  inverse: (a, before) => { const f = stateFields(before, String(a.entity))[String(a.field)]; return isPlainObject(f) ? [{ op: 'addRelation', args: { entity: a.entity, field: a.field, to: f['x-aspec-relation'] } }] : undefined; },
};

// ---------------------------------------------------------------------------------------------------------------
// view

function viewEntity(ctx: OpCtx, view: string): string {
  const f = viewFile(ctx, view, false);
  const c = classifyModel(f);
  if (!c.entity) throw new OpError('invalid', `not a view reference: ${view}`);
  return c.entity;
}

const createView: OpDef = {
  name: 'createView', area: 'view', required: ['view'], optional: ['required', 'properties', 'exclude', 'closed', 'schema'],
  target: (a) => `view:${a.view}`,
  apply(ctx, a) {
    const view = str(a, 'view');
    const f = viewFile(ctx, view, false);
    if (ctx.has(f)) throw new OpError('exists', `view ${view} already exists`, { file: f, path: '' });
    const e = entityOf(ctx, viewEntity(ctx, view));
    if (a.schema !== undefined) { ctx.put(f, resolveSymbols(ctx.s, f, obj(a, 'schema'))); return; }
    const over: Record<string, unknown> = {};
    const req = strList(a, 'required');
    if (req?.length) over.required = req;
    const p: Record<string, unknown> = a.properties !== undefined ? resolveSymbols(ctx.s, f, obj(a, 'properties')) as Record<string, unknown> : {};
    for (const x of strList(a, 'exclude') ?? []) p[x] = false;
    if (Object.keys(p).length) over.properties = p;
    if (a.closed === true) over.unevaluatedProperties = false;
    ctx.put(f, { allOf: [{ $ref: relRef(f, e.file) }, ...(Object.keys(over).length ? [over] : [])] });
  },
  inverse: (a) => [{ op: 'deleteView', args: { view: a.view } }],
};

const deleteView: OpDef = {
  name: 'deleteView', area: 'view', required: ['view'], refs: { view: ['view'] },
  target: (a) => `view:${a.view}`,
  apply(ctx, a) {
    const f = viewFile(ctx, str(a, 'view'));
    const users = referrers(ctx.s, f);
    if (users.length) throw new OpError('unsafe', `view ${a.view} is still referenced`, { file: users[0]!, path: '' });
    ctx.del(f);
  },
  inverse: (a, before) => { const f = viewFileFor(before, String(a.view)); const v = f ? before.files.get(f)?.value : undefined; return v === undefined ? undefined : [{ op: 'createView', args: { view: a.view, schema: clone(v) } }]; },
};

function viewEdit(name: string, fn: (ctx: OpCtx, view: string, o: Record<string, unknown>, a: Record<string, unknown>, entity: string) => void, inverse: OpDef['inverse'], extra: string[] = []): OpDef {
  return {
    name, area: 'view', required: ['view', 'field', ...extra], refs: { view: ['view'] },
    target: (a) => `view:${a.view}`,
    apply(ctx, a) {
      const f = viewFile(ctx, str(a, 'view'));
      const v = ctx.get(f) as Record<string, unknown>;
      const o = overrideOf(v);
      fn(ctx, str(a, 'view'), o, a, viewEntity(ctx, str(a, 'view')));
      tidyView(v);
      ctx.put(f, v);
    },
    inverse,
  };
}

function needField(ctx: OpCtx, entity: string, field: string): void {
  const e = entityOf(ctx, entity);
  const fields = props(ctx.get(e.file));
  if (!(field in fields)) throw new OpError('missing', `field ${entity}.${field} does not exist`, { file: e.file, path: `properties/${field}` });
}

const exposeField = viewEdit('exposeField', (ctx, view, o, a, entity) => {
  const field = str(a, 'field');
  needField(ctx, entity, field);
  const p = isPlainObject(o.properties) ? o.properties : undefined;
  if (p?.[field] === false) delete p[field];
  else if (o.unevaluatedProperties === false && !(p && field in p)) props(o)[field] = {};
  else throw new OpError('exists', `view ${view} already exposes ${field}`, { file: viewFileFor(ctx.s, view)!, path: `allOf[i:1]/properties/${field}` });
}, (a) => [{ op: 'excludeField', args: { view: a.view, field: a.field } }]);

const excludeField = viewEdit('excludeField', (ctx, view, o, a) => {
  const field = str(a, 'field');
  const p = isPlainObject(o.properties) ? o.properties : undefined;
  if (o.unevaluatedProperties === false) {
    if (!p || !(field in p)) throw new OpError('exists', `view ${view} already excludes ${field}`);
    delete p[field];
  } else {
    if (p?.[field] === false) throw new OpError('exists', `view ${view} already excludes ${field}`, { file: viewFileFor(ctx.s, view)!, path: `allOf[i:1]/properties/${field}` });
    props(o)[field] = false;
  }
  if (Array.isArray(o.required)) o.required = o.required.filter((x) => x !== field);
}, (a, before) => {
  const f = viewFileFor(before, String(a.view));
  const o = f ? viewOver(before, f) : {};
  const out: ChangeSpec[] = [];
  const p = isPlainObject(o.properties) ? o.properties[String(a.field)] : undefined;
  out.push(isPlainObject(p) && Object.keys(p).length ? { op: 'tightenInView', args: { view: a.view, field: a.field, set: clone(p) } } : { op: 'exposeField', args: { view: a.view, field: a.field } });
  if (Array.isArray(o.required) && o.required.includes(a.field)) out.push({ op: 'requireField', args: { view: a.view, field: a.field } });
  return out;
});

const requireField = viewEdit('requireField', (ctx, view, o, a) => {
  const field = str(a, 'field');
  const req = Array.isArray(o.required) ? o.required : [];
  if (req.includes(field)) throw new OpError('exists', `view ${view} already requires ${field}`, { file: viewFileFor(ctx.s, view)!, path: `allOf[i:1]/required` });
  o.required = [...req, field];
}, (a) => [{ op: 'unrequireField', args: { view: a.view, field: a.field } }]);

const unrequireField = viewEdit('unrequireField', (ctx, view, o, a) => {
  const field = str(a, 'field');
  if (!Array.isArray(o.required) || !o.required.includes(field)) throw new OpError('missing', `view ${view} does not require ${field}`, { file: viewFileFor(ctx.s, view)!, path: `allOf[i:1]/required` });
  o.required = o.required.filter((x) => x !== field);
}, (a) => [{ op: 'requireField', args: { view: a.view, field: a.field } }]);

const tightenInView = viewEdit('tightenInView', (ctx, view, o, a, entity) => {
  const field = str(a, 'field');
  needField(ctx, entity, field);
  const p = props(o);
  const cur = isPlainObject(p[field]) ? p[field] as Record<string, unknown> : {};
  applyPartial(cur, obj(a, 'set'));
  if (Object.keys(cur).length) p[field] = cur; else delete p[field];
}, (a, before) => {
  const f = viewFileFor(before, String(a.view));
  const o = f ? viewOver(before, f) : {};
  const p = isPlainObject(o.properties) && isPlainObject(o.properties[String(a.field)]) ? o.properties[String(a.field)] as Record<string, unknown> : {};
  return [{ op: 'tightenInView', args: { view: a.view, field: a.field, set: restorePartial(p, a.set as Record<string, unknown>) } }];
}, ['set']);

const renameView: OpDef = {
  name: 'renameView', area: 'view', required: ['view', 'to'], refs: { view: ['view'] },
  target: (a) => `view:${a.view}`,
  apply(ctx, a) {
    const view = str(a, 'view');
    const f = viewFile(ctx, view);
    const to = str(a, 'to');
    if (!/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)?$/.test(to)) throw new OpError('invalid', 'argument to is a view name (optionally v<n>/name)');
    const nf = `${f.slice(0, f.indexOf('/views/'))}/views/${to}.yaml`;
    if (ctx.has(nf)) throw new OpError('exists', `view ${to} already exists`, { file: nf, path: '' });
    const v = ctx.get(f);
    ctx.del(f);
    const moves = new Map([[f, nf]]);
    ctx.put(nf, copyWithRefs(v, f, nf, moves));
    rewriteRefsAfterMoves(ctx.s, moves, (x, val) => ctx.put(x, val), new Set([nf]));
    ctx.intents.push({ kind: 'rename-view', from: view, to: viewRefOf(nf)! });
    ctx.intents.push({ kind: 'move-file', from: f, to: nf });
  },
  inverse: (a, before) => { const f = viewFileFor(before, String(a.view)); return f ? [{ op: 'renameView', args: { view: `${viewRefOf(f)!.split('/')[0]}/${a.to}`, to: viewRefOf(f)!.split('/').slice(1).join('/') } }] : undefined; },
};

const embedView: OpDef = {
  name: 'embedView', area: 'view', required: ['view', 'property', 'target'], optional: ['array', 'replaces', 'replace'], refs: { view: ['view', 'target'] },
  target: (a) => `view:${a.view}`,
  apply(ctx, a) {
    const f = viewFile(ctx, str(a, 'view'));
    const t = viewFile(ctx, str(a, 'target'));
    const v = ctx.get(f) as Record<string, unknown>;
    const o = overrideOf(v);
    const p = props(o);
    const prop = str(a, 'property');
    if (prop in p && a.replace !== true) throw new OpError('exists', `view ${a.view} already has ${prop}`, { file: f, path: `allOf[i:1]/properties/${prop}` });
    const ref = { $ref: relRef(f, t) };
    p[prop] = a.array === true ? { type: 'array', items: ref } : ref;
    const rep = optStr(a, 'replaces');
    if (rep) p[rep] = false;
    ctx.put(f, v);
  },
};

export const MODEL_OPS: OpDef[] = [
  createEntity, renameEntity, deleteEntity, forkEntity, setEntityMeta,
  addField, removeField, renameField, changeField, keywordOp('loosenField', 'tightenField'), keywordOp('tightenField', 'loosenField'), deprecateField, setFieldDoc,
  addRelation, removeRelation,
  createView, deleteView, renameView, exposeField, excludeField, requireField, unrequireField, tightenInView, embedView,
];

export { usedViews, endpointsOf };
