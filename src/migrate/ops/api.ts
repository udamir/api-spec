/**
 * Endpoint, non-entity payload, shared, example and root operations (Migrations design §4.1).
 */
import { posix } from 'node:path';
import { canonicalJson, clone, codePointCompare, isPlainObject, parsePointer, pointerOf } from '../../util/canon.ts';
import { parseRoute } from '../../layout/tree.ts';
import type { TreeState } from '../../change/state.ts';
import { versionEndpoint as versionEndpointR } from '../../entity/version.ts';
import {
  copyWithRefs, endpointFor, endpointsOf, entitiesOf, normalizeRouteText, operationFileFor, referrers, refsOf, resolveRef, rewriteRefsAfterMoves, schemaFileFor, type EndpointRef,
} from '../model.ts';
import { applyPartial, entityOf, obj, OpError, optStr, resolveSymbols, restorePartial, str, type ChangeSpec, type OpCtx, type OpDef } from './base.ts';

function endpointOf(ctx: OpCtx, route: string): EndpointRef {
  const e = endpointFor(ctx.s, route);
  if (!e) throw new OpError('missing', `endpoint ${route} does not exist`);
  return e;
}

/** Folder-local files of an operation (`_schemas/`, `_examples/` in the paths layout; the operation folder otherwise). */
function localFiles(s: TreeState, opFile: string): string[] {
  const dir = posix.dirname(opFile);
  const local = (f: string) => s.manifest.layout.style === 'paths' ? f.startsWith(`${dir}/_schemas/`) || f.startsWith(`${dir}/_examples/`) : f.startsWith(`${dir}/`) && f !== opFile;
  const seen = new Set<string>();
  const work = [opFile];
  while (work.length) {
    const f = work.pop()!;
    const v = s.files.get(f)?.value;
    if (v === undefined) continue;
    for (const r of refsOf(v)) {
      const t = resolveRef(f, r.ref)?.file;
      if (t && local(t) && !seen.has(t)) { seen.add(t); work.push(t); }
    }
  }
  return [...seen].sort(codePointCompare);
}

/** Other operations of the same folder that still reference a local file. */
function sharedLocal(s: TreeState, opFile: string, local: string): boolean {
  return referrers(s, local).some((r) => r !== opFile && s.files.get(r)?.kind === 'operation');
}

function newOperationId(route: string): string {
  const r = parseRoute({ 'x-aspec-route': route });
  if (!r || r.kind !== 'path') throw new OpError('invalid', `invalid route: ${route}`);
  const segs = r.path.split('/').slice(1).map((x) => { const m = /^\{(.+)\}$/.exec(x); const w = (m ? m[1]! : x).split(/[^A-Za-z0-9]+/).filter(Boolean).map((y) => y[0]!.toUpperCase() + y.slice(1)).join(''); return m ? `By${w}` : w; });
  return r.method.toLowerCase() + segs.join('');
}

const createEndpoint: OpDef = {
  name: 'createEndpoint', area: 'endpoint', required: ['route', 'operation'], optional: ['operationId', 'schemas'],
  target: (a) => `endpoint:${a.route}`,
  apply(ctx, a) {
    const route = normalizeRouteText(str(a, 'route'));
    if (endpointFor(ctx.s, route)) throw new OpError('exists', `endpoint ${route} already exists`);
    const opId = optStr(a, 'operationId') ?? newOperationId(route);
    const file = operationFileFor(ctx.s, route, opId);
    if (ctx.has(file)) throw new OpError('exists', `file ${file} already exists`, { file, path: '' });
    const dir = posix.dirname(file);
    if (a.schemas !== undefined) {
      for (const [n, v] of Object.entries(obj(a, 'schemas'))) {
        const sf = ctx.s.manifest.layout.style === 'paths' ? `${dir}/_schemas/${n}.yaml` : `${dir}/schemas/${n}.yaml`;
        if (!ctx.has(sf)) ctx.put(sf, resolveSymbols(ctx.s, sf, v));
      }
    }
    const op = resolveSymbols(ctx.s, file, obj(a, 'operation')) as Record<string, unknown>;
    ctx.put(file, { 'x-aspec-route': route, ...op });
  },
  inverse: (a) => [{ op: 'removeEndpoint', args: { endpoint: a.route, force: true } }],
};

const removeEndpoint: OpDef = {
  name: 'removeEndpoint', area: 'endpoint', required: ['endpoint'], optional: ['force'], refs: { endpoint: ['endpoint'] },
  target: (a) => `endpoint:${a.endpoint}`,
  apply(ctx, a) {
    const e = endpointOf(ctx, str(a, 'endpoint'));
    const v = ctx.get(e.file) as Record<string, unknown>;
    const succ = v['x-aspec-superseded-by'];
    const live = typeof succ === 'string' && [...endpointsOf(ctx.s).values()].some((x) => x.operationId === succ);
    if (a.force !== true && !(v.deprecated === true && live)) throw new OpError('unsafe', `endpoint ${e.key} is not deprecated with a successor`, { file: e.file, path: '' });
    for (const lf of localFiles(ctx.s, e.file)) if (!sharedLocal(ctx.s, e.file, lf)) ctx.del(lf);
    ctx.del(e.file);
  },
  inverse(a, before) {
    const e = endpointFor(before, String(a.endpoint));
    if (!e) return undefined;
    const op = clone(before.files.get(e.file)!.value) as Record<string, unknown>;
    const route = op['x-aspec-route'];
    delete op['x-aspec-route'];
    delete op['x-aspec-rev'];
    const schemas: Record<string, unknown> = {};
    for (const lf of localFiles(before, e.file)) if (!sharedLocal(before, e.file, lf) && /\/_?schemas\//.test(lf)) schemas[posix.basename(lf, '.yaml')] = clone(before.files.get(lf)!.value);
    return [{ op: 'createEndpoint', args: { route, operationId: e.operationId, operation: op, ...(Object.keys(schemas).length ? { schemas } : {}) } }];
  },
};

const moveEndpoint: OpDef = {
  name: 'moveEndpoint', area: 'endpoint', required: ['endpoint', 'to'], optional: ['operationId'], refs: { endpoint: ['endpoint'] },
  target: (a) => `endpoint:${a.endpoint}`,
  apply(ctx, a) {
    const e = endpointOf(ctx, str(a, 'endpoint'));
    const to = normalizeRouteText(str(a, 'to'));
    if (endpointFor(ctx.s, to)) throw new OpError('exists', `endpoint ${to} already exists`);
    const opId = optStr(a, 'operationId') ?? e.operationId;
    const file = operationFileFor(ctx.s, to, opId);
    if (file !== e.file && ctx.has(file)) throw new OpError('exists', `file ${file} already exists`, { file, path: '' });
    const oldDir = posix.dirname(e.file), newDir = posix.dirname(file);
    const moves = new Map<string, string>();
    const copies = new Map<string, string>();
    if (oldDir !== newDir) {
      for (const lf of localFiles(ctx.s, e.file)) {
        let rest = lf.slice(oldDir.length + 1);
        if (rest === `_examples/${e.operationId}.yaml`) rest = `_examples/${opId}.yaml`;
        const dest = `${newDir}/${rest}`;
        if (ctx.has(dest)) throw new OpError('exists', `file ${dest} already exists`, { file: dest, path: '' });
        (sharedLocal(ctx.s, e.file, lf) ? copies : moves).set(lf, dest);
      }
    }
    const all = new Map([...moves, ...copies, [e.file, file]]);
    const opValue = copyWithRefs(ctx.s.files.get(e.file)!.value, e.file, file, all) as Record<string, unknown>;
    opValue['x-aspec-route'] = to;
    if (typeof opValue.operationId === 'string') opValue.operationId = opId;
    for (const [from, dest] of copies) ctx.put(dest, copyWithRefs(ctx.s.files.get(from)!.value, from, dest, all));
    const moved = new Map([...moves].map(([from, dest]) => [from, copyWithRefs(ctx.s.files.get(from)!.value, from, dest, all)]));
    for (const from of moves.keys()) ctx.del(from);
    if (file !== e.file) ctx.del(e.file);
    for (const [from, v] of moved) ctx.put(moves.get(from)!, v);
    ctx.put(file, opValue);
    const others = new Map([...moves, [e.file, file]]);
    rewriteRefsAfterMoves(ctx.s, others, (f, v) => ctx.put(f, v), new Set([...moves.values(), ...copies.values(), file]));
    ctx.intents.push({ kind: 'move-endpoint', from: e.key, to, fromFile: e.file, toFile: file, fromOp: e.operationId, toOp: opId });
    for (const [f, t] of others) ctx.intents.push({ kind: 'move-file', from: f, to: t });
  },
  inverse(a, before) {
    const e = endpointFor(before, String(a.endpoint));
    return e ? [{ op: 'moveEndpoint', args: { endpoint: a.to, to: e.key, operationId: e.operationId } }] : undefined;
  },
};

const deprecateEndpoint: OpDef = {
  name: 'deprecateEndpoint', area: 'endpoint', required: ['endpoint'], optional: ['deprecated'], refs: { endpoint: ['endpoint'] },
  target: (a) => `endpoint:${a.endpoint}`,
  apply(ctx, a) {
    const e = endpointOf(ctx, str(a, 'endpoint'));
    const v = ctx.get(e.file) as Record<string, unknown>;
    if (a.deprecated === false) { delete v.deprecated; delete v['x-aspec-superseded-by']; } else v.deprecated = true;
    ctx.put(e.file, v);
  },
  inverse: (a, before) => { const e = endpointFor(before, String(a.endpoint)); const v = e ? before.files.get(e.file)!.value as Record<string, unknown> : {}; return [{ op: 'deprecateEndpoint', args: { endpoint: a.endpoint, deprecated: v.deprecated === true } }]; },
};

/** `versionEndpoint` (EMD §13.4 as an intent): track R's copy-and-link, with the target `v<n>`. */
const versionEndpoint: OpDef = {
  name: 'versionEndpoint', area: 'endpoint', required: ['endpoint'], optional: ['to'], refs: { endpoint: ['endpoint'] },
  target: (a) => `endpoint:${a.endpoint}`,
  async apply(ctx, a) {
    const e = endpointOf(ctx, str(a, 'endpoint'));
    const toArg = optStr(a, 'to');
    const m = toArg ? /^v?(\d+)$/.exec(toArg) : undefined;
    if (toArg && !m) throw new OpError('invalid', 'argument to must be v<n>');
    const r = await versionEndpointR(ctx.s, e.key, m ? { to: Number(m[1]) } : {});
    const f = r.findings[0];
    if (f) {
      if (f.code === 'target-exists') throw new OpError('exists', `the successor of ${e.key} already exists`);
      throw new OpError(f.code === 'unknown-endpoint' ? 'missing' : 'invalid', `${f.detail}${f.hint ? ` (${f.hint})` : ''}`);
    }
    for (const [file, x] of r.state.files) if (!ctx.has(file) || canonicalJson(ctx.s.files.get(file)!.value) !== canonicalJson(x.value)) ctx.put(file, x.value);
    for (const file of [...ctx.s.files.keys()]) if (!r.state.files.has(file)) ctx.del(file);
    for (const v of r.endpoints) ctx.intents.push({ kind: 'version-endpoint', from: v.from, to: v.to, fromFile: v.fromFile, toFile: v.file, fromOp: v.fromOperationId, toOp: v.toOperationId });
  },
  inverse(a, before) {
    const e = endpointFor(before, String(a.endpoint));
    if (!e) return undefined;
    const v = before.files.get(e.file)!.value as Record<string, unknown>;
    // the successor's route is known only after applying; `revert` fills it from the recorded intent
    return [{ op: 'removeEndpoint', args: { endpoint: `@successor:${e.key}`, force: true } }, { op: 'deprecateEndpoint', args: { endpoint: e.key, deprecated: v.deprecated === true } }];
  },
};

// ---------------------------------------------------------------------------------------------------------------
// changeEndpoint sub-operations

type Sub = Record<string, unknown>;
const SUB_OPS = ['setSummary', 'setDescription', 'setTags', 'setOperationId', 'addParameter', 'removeParameter', 'changeParameter', 'addResponse', 'removeResponse', 'changeResponse', 'setResponseDoc', 'setRequestBody', 'removeRequestBody', 'setSecurity'] as const;

function subName(sub: Sub): string {
  const k = Object.keys(sub);
  if (k.length !== 1 || !(SUB_OPS as readonly string[]).includes(k[0]!)) throw new OpError('invalid', `unknown changeEndpoint sub-operation: ${k.join(',')}`);
  return k[0]!;
}

function paramIndex(op: Record<string, unknown>, inn: string, name: string): number {
  const ps = Array.isArray(op.parameters) ? op.parameters : [];
  return ps.findIndex((p) => isPlainObject(p) && p.in === inn && p.name === name);
}

function applySub(ctx: OpCtx, file: string, op: Record<string, unknown>, sub: Sub): void {
  const n = subName(sub);
  const a = sub[n];
  const rec = isPlainObject(a) ? a : {};
  const resp = () => { if (!isPlainObject(op.responses)) op.responses = {}; return op.responses as Record<string, unknown>; };
  switch (n) {
    case 'setSummary': applyPartial(op, { summary: a as unknown }); break;
    case 'setDescription': applyPartial(op, { description: a as unknown }); break;
    case 'setTags': op.tags = clone(a); break;
    case 'setOperationId': applyPartial(op, { operationId: a as unknown }); break;
    case 'setSecurity': applyPartial(op, { security: a as unknown }); break;
    case 'addParameter': {
      const p = resolveSymbols(ctx.s, file, rec) as Record<string, unknown>;
      if (paramIndex(op, String(p.in), String(p.name)) >= 0) throw new OpError('exists', `parameter ${p.in}:${p.name} already exists`, { file, path: `parameters[${p.in}:${p.name}]` });
      op.parameters = [...(Array.isArray(op.parameters) ? op.parameters : []), p];
      break;
    }
    case 'removeParameter': case 'changeParameter': {
      const i = paramIndex(op, String(rec.in), String(rec.name));
      if (i < 0) throw new OpError('missing', `parameter ${rec.in}:${rec.name} does not exist`, { file, path: `parameters[${rec.in}:${rec.name}]` });
      const ps = op.parameters as Record<string, unknown>[];
      if (n === 'removeParameter') { ps.splice(i, 1); if (!ps.length) delete op.parameters; }
      else {
        const set = isPlainObject(rec.set) ? rec.set : {};
        const p = ps[i]!;
        for (const [k, v] of Object.entries(set)) {
          if (k === 'schema' && isPlainObject(v) && isPlainObject(p.schema)) applyPartial(p.schema, v);
          else applyPartial(p, { [k]: v });
        }
      }
      break;
    }
    case 'addResponse': {
      const st = String(rec.status);
      if (st in resp()) throw new OpError('exists', `response ${st} already exists`, { file, path: `responses/${st}` });
      resp()[st] = resolveSymbols(ctx.s, file, rec.response);
      break;
    }
    case 'removeResponse': {
      const st = String(isPlainObject(a) ? rec.status : a);
      if (!(st in resp())) throw new OpError('missing', `response ${st} does not exist`, { file, path: `responses/${st}` });
      delete resp()[st];
      break;
    }
    case 'changeResponse': {
      const st = String(rec.status);
      if (!(st in resp())) throw new OpError('missing', `response ${st} does not exist`, { file, path: `responses/${st}` });
      resp()[st] = resolveSymbols(ctx.s, file, rec.response);
      break;
    }
    case 'setResponseDoc': {
      const st = String(rec.status);
      const r = resp()[st];
      if (!isPlainObject(r)) throw new OpError('missing', `response ${st} does not exist`, { file, path: `responses/${st}` });
      r.description = rec.description;
      break;
    }
    case 'setRequestBody': op.requestBody = resolveSymbols(ctx.s, file, a); break;
    case 'removeRequestBody': if (!('requestBody' in op)) throw new OpError('missing', 'no request body', { file, path: 'requestBody' }); delete op.requestBody; break;
  }
}

function invertSub(op: Record<string, unknown>, sub: Sub): Sub | undefined {
  const n = subName(sub);
  const a = sub[n];
  const rec = isPlainObject(a) ? a : {};
  const resp = isPlainObject(op.responses) ? op.responses : {};
  switch (n) {
    case 'setSummary': return { setSummary: op.summary ?? null };
    case 'setDescription': return { setDescription: op.description ?? null };
    case 'setTags': return op.tags === undefined ? undefined : { setTags: clone(op.tags) };
    case 'setOperationId': return { setOperationId: op.operationId ?? null };
    case 'setSecurity': return { setSecurity: op.security ?? null };
    case 'addParameter': return { removeParameter: { in: rec.in, name: rec.name } };
    case 'removeParameter': { const i = paramIndex(op, String(rec.in), String(rec.name)); return i < 0 ? undefined : { addParameter: clone((op.parameters as unknown[])[i]) }; }
    case 'changeParameter': {
      const i = paramIndex(op, String(rec.in), String(rec.name));
      if (i < 0) return undefined;
      const p = (op.parameters as Record<string, unknown>[])[i]!;
      const set: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(isPlainObject(rec.set) ? rec.set : {})) set[k] = k === 'schema' && isPlainObject(v) && isPlainObject(p.schema) ? restorePartial(p.schema, v) : (k in p ? clone(p[k]) : null);
      return { changeParameter: { in: rec.in, name: rec.name, set } };
    }
    case 'addResponse': return { removeResponse: { status: rec.status } };
    case 'removeResponse': { const st = String(isPlainObject(a) ? rec.status : a); return st in resp ? { addResponse: { status: st, response: clone(resp[st]) } } : undefined; }
    case 'changeResponse': return String(rec.status) in resp ? { changeResponse: { status: rec.status, response: clone(resp[String(rec.status)]) } } : undefined;
    case 'setResponseDoc': { const r = resp[String(rec.status)]; return isPlainObject(r) ? { setResponseDoc: { status: rec.status, description: r.description } } : undefined; }
    case 'setRequestBody': return op.requestBody === undefined ? { removeRequestBody: true } : { setRequestBody: clone(op.requestBody) };
    case 'removeRequestBody': return op.requestBody === undefined ? undefined : { setRequestBody: clone(op.requestBody) };
  }
  return undefined;
}

const changeEndpoint: OpDef = {
  name: 'changeEndpoint', area: 'endpoint', required: ['endpoint', 'ops'], refs: { endpoint: ['endpoint'] },
  target: (a) => `endpoint:${a.endpoint}`,
  apply(ctx, a) {
    const e = endpointOf(ctx, str(a, 'endpoint'));
    if (!Array.isArray(a.ops) || !a.ops.length) throw new OpError('invalid', 'argument ops must be a non-empty list');
    const v = ctx.get(e.file) as Record<string, unknown>;
    for (const sub of a.ops) { if (!isPlainObject(sub)) throw new OpError('invalid', 'a sub-operation must be a mapping'); applySub(ctx, e.file, v, sub); }
    ctx.put(e.file, v);
  },
  inverse(a, before) {
    const e = endpointFor(before, String(a.endpoint));
    if (!e || !Array.isArray(a.ops)) return undefined;
    // invert each sub-operation on the state it was applied to, then reverse
    const v = clone(before.files.get(e.file)!.value) as Record<string, unknown>;
    const inv: Sub[] = [];
    const ctx = { s: before } as unknown as OpCtx;
    for (const sub of a.ops as Sub[]) {
      const i = invertSub(v, sub);
      if (!i) return undefined;
      inv.unshift(i);
      try { applySub(ctx, e.file, v, clone(sub)); } catch { return undefined; }
    }
    return [{ op: 'changeEndpoint', args: { endpoint: a.endpoint, ops: inv } }];
  },
};

// ---------------------------------------------------------------------------------------------------------------
// non-entity payloads

function schemaFile(ctx: OpCtx, a: Record<string, unknown>): string {
  const n = str(a, 'schema');
  const f = schemaFileFor(ctx.s, n);
  if (!f) throw new OpError('missing', `schema ${n} does not exist`);
  return f;
}

const createSchema: OpDef = {
  name: 'createSchema', area: 'schema', required: ['endpoint', 'name', 'value'],
  target: (a) => `schema:${a.name}`,
  apply(ctx, a) {
    const e = endpointOf(ctx, str(a, 'endpoint'));
    const dir = posix.dirname(e.file);
    const file = ctx.s.manifest.layout.style === 'paths' ? `${dir}/_schemas/${str(a, 'name')}.yaml` : `${dir}/schemas/${str(a, 'name')}.yaml`;
    if (ctx.has(file) || schemaFileFor(ctx.s, str(a, 'name'))) throw new OpError('exists', `schema ${a.name} already exists`, { file, path: '' });
    ctx.put(file, resolveSymbols(ctx.s, file, obj(a, 'value')));
  },
  inverse: (a) => [{ op: 'deleteSchema', args: { schema: a.name } }],
};

const changeSchema: OpDef = {
  name: 'changeSchema', area: 'schema', required: ['schema', 'value'],
  target: (a) => `schema:${a.schema}`,
  valueArg: (a, s) => { const f = schemaFileFor(s, String(a.schema)); return f ? { file: f, path: '', arg: 'value' } : undefined; },
  apply(ctx, a) { const f = schemaFile(ctx, a); ctx.put(f, resolveSymbols(ctx.s, f, obj(a, 'value'))); },
  inverse: (a, before) => { const f = schemaFileFor(before, String(a.schema)); return f ? [{ op: 'changeSchema', args: { schema: a.schema, value: clone(before.files.get(f)!.value) } }] : undefined; },
};

const deleteSchema: OpDef = {
  name: 'deleteSchema', area: 'schema', required: ['schema'],
  target: (a) => `schema:${a.schema}`,
  apply(ctx, a) {
    const f = schemaFile(ctx, a);
    const users = referrers(ctx.s, f);
    if (users.length) throw new OpError('unsafe', `schema ${a.schema} is still referenced`, { file: users[0]!, path: '' });
    ctx.del(f);
  },
  inverse(a, before) {
    const f = schemaFileFor(before, String(a.schema));
    if (!f) return undefined;
    const holder = [...endpointsOf(before).values()].find((e) => posix.dirname(e.file) === posix.dirname(posix.dirname(f)));
    return holder ? [{ op: 'createSchema', args: { endpoint: holder.key, name: a.schema, value: clone(before.files.get(f)!.value) } }] : undefined;
  },
};

// ---------------------------------------------------------------------------------------------------------------
// shared

function sharedFile(ctx: OpCtx, folder: string, name: string, mustExist = true): string {
  const f = `shared/${folder}/${name}.yaml`;
  if (mustExist && !ctx.has(f)) throw new OpError('missing', `shared ${folder} ${name} does not exist`, { file: f, path: '' });
  return f;
}

const addEnumValue: OpDef = {
  name: 'addEnumValue', area: 'shared', required: ['enum', 'value'],
  target: (a) => `enum:${a.enum}`,
  apply(ctx, a) {
    const f = sharedFile(ctx, 'enums', str(a, 'enum'));
    const v = ctx.get(f) as Record<string, unknown>;
    const list = Array.isArray(v.enum) ? v.enum : [];
    if (list.some((x) => canonicalJson(x) === canonicalJson(a.value))) throw new OpError('exists', 'the enum value already exists', { file: f, path: `enum[v:${canonicalJson(a.value)}]` });
    v.enum = [...list, clone(a.value)];
    ctx.put(f, v);
  },
  inverse: (a) => [{ op: 'removeEnumValue', args: { enum: a.enum, value: a.value } }],
};

const removeEnumValue: OpDef = {
  name: 'removeEnumValue', area: 'shared', required: ['enum', 'value'],
  target: (a) => `enum:${a.enum}`,
  apply(ctx, a) {
    const f = sharedFile(ctx, 'enums', str(a, 'enum'));
    const v = ctx.get(f) as Record<string, unknown>;
    const list = Array.isArray(v.enum) ? v.enum : [];
    const i = list.findIndex((x) => canonicalJson(x) === canonicalJson(a.value));
    if (i < 0) throw new OpError('missing', 'the enum value does not exist', { file: f, path: `enum[v:${canonicalJson(a.value)}]` });
    list.splice(i, 1);
    ctx.put(f, v);
  },
  inverse: (a) => [{ op: 'addEnumValue', args: { enum: a.enum, value: a.value } }],
};

function sharedReplace(name: string, folder: string, key: string): OpDef {
  return {
    name, area: 'shared', required: [key, 'schema'],
    target: (a) => `${folder}:${a[key]}`,
    valueArg: (a) => ({ file: `shared/${folder}/${a[key]}.yaml`, path: '', arg: 'schema' }),
    apply(ctx, a) { const f = sharedFile(ctx, folder, str(a, key)); ctx.put(f, resolveSymbols(ctx.s, f, obj(a, 'schema'))); },
    inverse: (a, before) => { const v = before.files.get(`shared/${folder}/${a[key]}.yaml`)?.value; return v === undefined ? undefined : [{ op: name, args: { [key]: a[key], schema: clone(v) } }]; },
  };
}

const addSecurityScheme: OpDef = {
  name: 'addSecurityScheme', area: 'shared', required: ['name', 'scheme'],
  target: (a) => `security:${a.name}`,
  apply(ctx, a) {
    const f = sharedFile(ctx, 'securitySchemes', str(a, 'name'), false);
    if (ctx.has(f)) throw new OpError('exists', `security scheme ${a.name} already exists`, { file: f, path: '' });
    ctx.put(f, clone(obj(a, 'scheme')));
  },
  inverse: (a) => [{ op: 'removeSecurityScheme', args: { name: a.name } }],
};

const removeSecurityScheme: OpDef = {
  name: 'removeSecurityScheme', area: 'shared', required: ['name'],
  target: (a) => `security:${a.name}`,
  apply(ctx, a) { ctx.del(sharedFile(ctx, 'securitySchemes', str(a, 'name'))); },
  inverse: (a, before) => { const v = before.files.get(`shared/securitySchemes/${a.name}.yaml`)?.value; return v === undefined ? undefined : [{ op: 'addSecurityScheme', args: { name: a.name, scheme: clone(v) } }]; },
};

// ---------------------------------------------------------------------------------------------------------------
// examples

function setPointer(root: unknown, pointer: string, value: unknown): unknown {
  const segs = parsePointer(pointer);
  if (!segs.length) return clone(value);
  const top = clone(root) ?? {};
  let cur = top as Record<string, unknown>;
  for (const s of segs.slice(0, -1)) {
    if (!isPlainObject(cur[s]) && !Array.isArray(cur[s])) cur[s] = {};
    cur = cur[s] as Record<string, unknown>;
  }
  const last = segs[segs.length - 1]!;
  if (value === undefined || value === null) delete cur[last]; else cur[last] = clone(value);
  return top;
}

function getPointer(root: unknown, pointer: string): unknown {
  let cur = root;
  for (const s of parsePointer(pointer)) cur = isPlainObject(cur) ? cur[s] : Array.isArray(cur) ? cur[Number(s)] : undefined;
  return cur;
}

const setExample: OpDef = {
  name: 'setExample', area: 'examples', required: ['entity', 'record'], optional: ['path', 'value'], refs: { entity: ['entity'] },
  target: (a) => `example:${a.entity}.${a.record}${a.path ?? ''}`,
  valueArg: (a, s) => { const e = entitiesOf(s).get(String(a.entity)); return e && a.path === undefined ? { file: `${posix.dirname(e.file)}/examples.yaml`, path: String(a.record).replace(/[~/[\]]/g, (c) => ({ '~': '~0', '/': '~1', '[': '~2', ']': '~3' })[c]!), arg: 'value' } : undefined; },
  apply(ctx, a) {
    const e = entityOf(ctx, str(a, 'entity'));
    const f = `${posix.dirname(e.file)}/examples.yaml`;
    const v = (ctx.get(f) ?? {}) as Record<string, unknown>;
    const rec = str(a, 'record');
    const path = optStr(a, 'path');
    if (path) {
      if (!isPlainObject(v[rec])) throw new OpError('missing', `example record ${rec} does not exist`, { file: f, path: rec });
      v[rec] = setPointer(v[rec], path, a.value);
    } else {
      if (!isPlainObject(a.value)) throw new OpError('invalid', 'argument value must be a mapping (the full record)');
      v[rec] = clone(a.value);
    }
    ctx.put(f, v);
  },
  inverse(a, before) {
    const e = entitiesOf(before).get(String(a.entity));
    const ex = e ? before.files.get(`${posix.dirname(e.file)}/examples.yaml`)?.value : undefined;
    const r = isPlainObject(ex) ? ex[String(a.record)] : undefined;
    if (a.path !== undefined) return r === undefined ? undefined : [{ op: 'setExample', args: { entity: a.entity, record: a.record, path: a.path, value: getPointer(r, String(a.path)) ?? null } }];
    return r === undefined ? [{ op: 'removeExample', args: { entity: a.entity, record: a.record } }] : [{ op: 'setExample', args: { entity: a.entity, record: a.record, value: clone(r) } }];
  },
};

const removeExample: OpDef = {
  name: 'removeExample', area: 'examples', required: ['entity', 'record'], refs: { entity: ['entity'] },
  target: (a) => `example:${a.entity}.${a.record}`,
  apply(ctx, a) {
    const e = entityOf(ctx, str(a, 'entity'));
    const f = `${posix.dirname(e.file)}/examples.yaml`;
    const v = ctx.get(f) as Record<string, unknown> | undefined;
    if (!v || !(str(a, 'record') in v)) throw new OpError('missing', `example record ${a.record} does not exist`, { file: f, path: String(a.record) });
    delete v[str(a, 'record')];
    ctx.put(f, v);
  },
  inverse: (a, before) => {
    const e = entitiesOf(before).get(String(a.entity));
    const ex = e ? before.files.get(`${posix.dirname(e.file)}/examples.yaml`)?.value : undefined;
    return isPlainObject(ex) && isPlainObject(ex[String(a.record)]) ? [{ op: 'setExample', args: { entity: a.entity, record: a.record, value: clone(ex[String(a.record)]) } }] : undefined;
  },
};

const setExampleOverride: OpDef = {
  name: 'setExampleOverride', area: 'examples', required: ['endpoint', 'path', 'value'], optional: ['file'], refs: { endpoint: ['endpoint'] },
  target: (a) => `example-override:${a.endpoint}${a.path}`,
  apply(ctx, a) {
    const e = endpointOf(ctx, str(a, 'endpoint'));
    const dir = posix.dirname(e.file);
    const f = ctx.s.manifest.layout.style === 'paths' ? `${dir}/_examples/${optStr(a, 'file') ?? e.operationId}.yaml` : `${dir}/examples/${optStr(a, 'file') ?? 'examples'}.yaml`;
    ctx.put(f, setPointer(ctx.get(f) ?? {}, str(a, 'path'), a.value));
  },
};

// ---------------------------------------------------------------------------------------------------------------
// root

function rootOp(name: string, key: string, merge: boolean): OpDef {
  return {
    name, area: 'root', required: [key === 'x' ? 'key' : key], optional: key === 'x' ? ['value'] : [],
    target: () => `root:${key}`,
    apply(ctx, a) {
      const v = ctx.get('openapi.yaml') as Record<string, unknown>;
      if (!v) throw new OpError('missing', 'openapi.yaml does not exist');
      if (key === 'x') {
        const k = str(a, 'key');
        if (!k.startsWith('x-') || k.startsWith('x-aspec-')) throw new OpError('invalid', 'a root extension key starts with x- and is not reserved');
        applyPartial(v, { [k]: a.value ?? null });
      } else if (merge) {
        if (!isPlainObject(v[key])) v[key] = {};
        applyPartial(v[key] as Record<string, unknown>, obj(a, key));
      } else v[key] = clone(a[key]);
      ctx.put('openapi.yaml', v);
    },
    inverse(a, before) {
      const v = before.files.get('openapi.yaml')?.value as Record<string, unknown>;
      if (key === 'x') return [{ op: name, args: { key: a.key, value: v[String(a.key)] ?? null } }];
      if (merge) return [{ op: name, args: { [key]: restorePartial(isPlainObject(v[key]) ? v[key] : {}, a[key] as Record<string, unknown>) } }];
      return v[key] === undefined ? undefined : [{ op: name, args: { [key]: clone(v[key]) } }];
    },
  };
}

export const API_OPS: OpDef[] = [
  createEndpoint, changeEndpoint, deprecateEndpoint, versionEndpoint, removeEndpoint, moveEndpoint,
  createSchema, changeSchema, deleteSchema,
  addEnumValue, removeEnumValue, sharedReplace('changeType', 'types', 'type'), sharedReplace('changeErrorModel', 'errors', 'error'), addSecurityScheme, removeSecurityScheme,
  setExample, removeExample, setExampleOverride,
  rootOp('setInfo', 'info', true), rootOp('setServers', 'servers', false), rootOp('setTags', 'tags', false), rootOp('setRootExtension', 'x', false),
];

export { pointerOf, localFiles, newOperationId };
export type { ChangeSpec };
