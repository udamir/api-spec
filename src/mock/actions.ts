/**
 * Stateful mock (EMD §8, POC E-49): which entity and action each operation is, inferred from the normalized
 * generator bundle (method, path shape, the entity of the body's view) and overridden by `x-aspec-action`.
 */
import { codePointCompare, isPlainObject } from '../util/canon.ts';
import { HTTP_METHODS } from '../oas/tables.ts';
import type { EntityIndex, EntityInfo } from '../entity/model.ts';
import type { NormalizedComponent, ViewAnnotation } from '../entity/normalize.ts';
import { entityOfSchema } from '../entity/examples.ts';

type Obj = Record<string, unknown>;
export type ActionKind = 'list' | 'create' | 'get' | 'update' | 'replace' | 'delete' | 'singleton' | 'export' | 'action';

export interface MockOperation {
  operationId: string;
  method: string;
  /** path template, e.g. `/api/v1/lps/{lp_id}/symbols` */
  path: string;
  /** path matcher */
  regex: RegExp;
  params: string[];
  op: Obj;
  kind: ActionKind;
  entity?: string;
  /** path parameter holding the entity ID */
  idParam?: string;
  /** parent scoping: path parameter → entity field */
  parents: { param: string; field: string }[];
  /** envelope array property of a list response */
  items?: string;
  /** success status and media schema */
  status: string;
  responseSchema?: unknown;
  responseMedia?: string;
  requestSchema?: unknown;
  /** columns of an export (view properties) */
  columns?: string[];
  /** how the action was decided */
  source: 'inferred' | 'x-aspec-action' | 'none';
}

/** The entity model as seen from a bundle: entity components (`x-aspec-entity`) and view components (`x-aspec-view`). */
export function modelFromDoc(doc: Obj): { index: EntityIndex; components: Map<string, NormalizedComponent> } {
  const schemas = (isPlainObject(doc.components) && isPlainObject((doc.components as Obj).schemas) ? (doc.components as Obj).schemas : {}) as Obj;
  const entities = new Map<string, EntityInfo>();
  const components = new Map<string, NormalizedComponent>();
  for (const name of Object.keys(schemas).sort(codePointCompare)) {
    const s = schemas[name];
    if (!isPlainObject(s)) continue;
    if (isPlainObject(s['x-aspec-entity'])) {
      const fields = (isPlainObject(s.properties) ? s.properties : {}) as Obj;
      const relations: Record<string, string> = {};
      const readOnly: string[] = []; const writeOnly: string[] = [];
      for (const [k, f] of Object.entries(fields)) {
        if (!isPlainObject(f)) continue;
        if (typeof f['x-aspec-relation'] === 'string') relations[k] = f['x-aspec-relation'];
        if (f.readOnly === true) readOnly.push(k);
        if (f.writeOnly === true) writeOnly.push(k);
      }
      entities.set(name, { name, file: '', dir: '', fields, relations, readOnly, writeOnly, views: new Map(), fragments: [] });
      components.set(name, { name, source: name, kind: 'entity', annotation: { entity: name, excluded: [], filtered: [], required: [], tightened: {}, embedded: {}, added: [] } });
    } else if (isPlainObject(s['x-aspec-view']) && typeof (s['x-aspec-view'] as Obj).entity === 'string') {
      const a = s['x-aspec-view'] as Obj;
      const annotation: ViewAnnotation = {
        entity: a.entity as string, excluded: (a.excluded as string[]) ?? [], filtered: (a.filtered as string[]) ?? [], required: (a.required as string[]) ?? [],
        tightened: (a.tightened as ViewAnnotation['tightened']) ?? {}, embedded: (a.embedded as Record<string, string>) ?? {}, added: (a.added as string[]) ?? [],
        ...(typeof a.view === 'string' ? { view: a.view } : {}), ...(typeof a.base === 'string' ? { base: a.base } : {}), ...(a.position === 'request' || a.position === 'response' ? { position: a.position } : {}),
      };
      components.set(name, { name, source: name, kind: a.view ? 'view' : 'projection', annotation });
    }
  }
  return { index: { entities, views: new Map(), entityByFile: new Map(), viewByFile: new Map() }, components };
}

const camel = (s: string) => s.replace(/[-_]+([a-z0-9])/g, (_, c: string) => c.toUpperCase());

function successResponse(op: Obj): { status: string; media?: string; schema?: unknown } {
  const rs = isPlainObject(op.responses) ? op.responses as Obj : {};
  const codes = Object.keys(rs).filter((c) => /^2/.test(c)).sort(codePointCompare);
  const status = codes[0] ?? 'default';
  const r = rs[status];
  const content = isPlainObject(r) && isPlainObject(r.content) ? r.content as Obj : undefined;
  if (!content) return { status };
  const media = Object.keys(content).sort((a, b) => Number(!/json/.test(a)) - Number(!/json/.test(b)) || codePointCompare(a, b))[0]!;
  const mt = content[media];
  return { status, media, schema: isPlainObject(mt) ? mt.schema : undefined };
}

function requestSchema(op: Obj): unknown {
  const c = isPlainObject(op.requestBody) && isPlainObject((op.requestBody as Obj).content) ? (op.requestBody as Obj).content as Obj : undefined;
  if (!c) return undefined;
  const m = Object.keys(c).find((k) => /json/.test(k));
  return m && isPlainObject(c[m]) ? (c[m] as Obj).schema : undefined;
}

/** Envelope array property whose items are a view of an entity. */
function envelopeItems(doc: Obj, components: Map<string, NormalizedComponent>, schema: unknown): { items: string; entity: string } | undefined {
  let s = schema;
  if (isPlainObject(s) && typeof s.$ref === 'string') s = (((doc.components as Obj).schemas as Obj)[s.$ref.split('/').pop()!]);
  if (!isPlainObject(s) || !isPlainObject(s.properties)) return undefined;
  const arr = Object.entries(s.properties).map(([k, p]) => [k, entityOfSchema({ doc, components }, p)] as const).filter(([, e]) => e?.array);
  return arr.length === 1 ? { items: arr[0]![0], entity: arr[0]![1]!.entity } : undefined;
}

/** Infer the action of every operation of a bundled document. */
export function inferActions(doc: Obj, model = modelFromDoc(doc)): MockOperation[] {
  const out: MockOperation[] = [];
  const ctx = { doc, components: model.components };
  const paths = isPlainObject(doc.paths) ? doc.paths as Obj : {};
  const byCollection = new Map<string, string>();
  const pending: MockOperation[] = [];
  for (const p of Object.keys(paths).sort(codePointCompare)) {
    const item = paths[p];
    if (!isPlainObject(item)) continue;
    const params = [...p.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!);
    const regex = new RegExp('^' + p.split(/\{[^}]+\}/).map((x) => x.replace(/[.*+?^$()|[\]\\]/g, '\\$&')).join('([^/]+)') + '/?$');
    const segs = p.split('/').filter(Boolean);
    const itemPath = /^\{.+\}$/.test(segs[segs.length - 1] ?? '');
    for (const m of HTTP_METHODS) {
      const op = item[m];
      if (!isPlainObject(op)) continue;
      const succ = successResponse(op);
      const req = requestSchema(op);
      const respEnt = succ.schema !== undefined ? entityOfSchema(ctx, succ.schema) : undefined;
      const env = !respEnt && succ.schema !== undefined ? envelopeItems(doc, model.components, succ.schema) : undefined;
      const reqEnt = req !== undefined ? entityOfSchema(ctx, req) : undefined;
      const entity = respEnt?.entity ?? env?.entity ?? reqEnt?.entity;
      const base: MockOperation = {
        operationId: String(op.operationId ?? `${m}${p}`), method: m.toUpperCase(), path: p, regex, params, op, kind: 'action', parents: [], status: succ.status,
        ...(succ.schema !== undefined ? { responseSchema: succ.schema } : {}), ...(succ.media ? { responseMedia: succ.media } : {}), ...(req !== undefined ? { requestSchema: req } : {}), source: 'none',
      };
      const explicit = isPlainObject(op['x-aspec-action']) ? op['x-aspec-action'] as Obj : undefined;
      if (explicit) {
        base.source = 'x-aspec-action';
        base.kind = (explicit.kind as ActionKind) ?? 'action';
        if (typeof explicit.entity === 'string') base.entity = explicit.entity;
        if (typeof explicit.id === 'string') base.idParam = explicit.id;
        if (typeof explicit.items === 'string') base.items = explicit.items;
        if (isPlainObject(explicit.parent)) base.parents.push({ param: String(explicit.parent.param), field: String(explicit.parent.field) });
        if (typeof explicit.view === 'string') {
          const v = ((doc.components as Obj).schemas as Obj)[explicit.view];
          if (isPlainObject(v) && isPlainObject(v.properties)) base.columns = Object.keys(v.properties);
        }
      } else if (entity) {
        base.source = 'inferred';
        base.entity = entity;
        if (m === 'get' && !itemPath && (respEnt?.array || env)) base.kind = 'list';
        else if (m === 'post' && !itemPath && reqEnt) base.kind = 'create';
        else if (m === 'get' && itemPath && respEnt && !respEnt.array) base.kind = 'get';
        else if ((m === 'put' || m === 'patch') && itemPath) base.kind = m === 'put' ? 'replace' : 'update';
        else if (m === 'delete' && itemPath) base.kind = 'delete';
        else if ((m === 'put' || m === 'patch') && !itemPath && reqEnt && !(respEnt?.array)) base.kind = 'singleton';
        else { base.kind = 'action'; base.source = 'none'; delete base.entity; }
        if (env) base.items = env.items;
      }
      if (base.entity && base.kind !== 'action') {
        const fields = model.index.entities.get(base.entity)?.fields ?? {};
        const idField = 'id' in fields ? 'id' : model.index.entities.get(base.entity)?.readOnly[0];
        if (itemPath && !base.idParam && ['get', 'update', 'replace', 'delete'].includes(base.kind)) base.idParam = params[params.length - 1];
        for (const prm of params) {
          if (prm === base.idParam || base.parents.some((x) => x.param === prm)) continue;
          const f = camel(prm);
          if (f in fields && f !== idField) base.parents.push({ param: prm, field: f });
        }
        if (base.kind === 'list' && !itemPath) byCollection.set(p, base.entity);
      }
      // CSV export of a collection: `<collection>/export` answering text/csv
      if (base.kind === 'action' && m === 'get' && succ.media && /csv/.test(succ.media)) pending.push(base);
      out.push(base);
    }
  }
  // operations without a body (DELETE, GET of a CSV): the entity of a sibling operation on the same path, or of the collection
  for (const b of out) {
    if (b.entity || b.source === 'x-aspec-action') continue;
    const segs = b.path.split('/').filter(Boolean);
    const itemPath = /^\{.+\}$/.test(segs[segs.length - 1] ?? '');
    const sib = out.find((o) => o !== b && o.entity && o.path === b.path) ?? (itemPath ? out.find((o) => o.entity && o.path === b.path.replace(/\/\{[^}]+\}$/, '') && o.kind === 'list') : undefined);
    if (!sib || b.method !== 'DELETE' || !itemPath) continue;
    b.entity = sib.entity; b.kind = 'delete'; b.source = 'inferred';
    b.idParam = b.params[b.params.length - 1];
    const fields = model.index.entities.get(b.entity!)?.fields ?? {};
    for (const prm of b.params.slice(0, -1)) { const f = camel(prm); if (f in fields) b.parents.push({ param: prm, field: f }); }
  }
  for (const b of pending) {
    const coll = b.path.replace(/\/[^/]+$/, '');
    const e = byCollection.get(coll);
    if (!e) continue;
    const list = out.find((o) => o.path === coll && o.kind === 'list');
    b.kind = 'export'; b.entity = e; b.source = 'inferred';
    b.parents = list?.parents ?? [];
    if (!b.columns && list?.responseSchema !== undefined) {
      const ent = entityOfSchema(ctx, list.responseSchema) ?? (() => { const env = envelopeItems(doc, model.components, list.responseSchema); return env ? { entity: env.entity, component: '', array: true } : undefined; })();
      const comp = ent?.component || (list.items ? (() => {
        let s = list.responseSchema as Obj;
        if (typeof s.$ref === 'string') s = ((doc.components as Obj).schemas as Obj)[s.$ref.split('/').pop()!] as Obj;
        const it = ((s.properties as Obj)[list.items!] as Obj).items as Obj;
        return String(it.$ref).split('/').pop()!;
      })() : '');
      const v = comp ? ((doc.components as Obj).schemas as Obj)[comp] : undefined;
      if (isPlainObject(v) && isPlainObject(v.properties)) b.columns = Object.keys(v.properties);
    }
  }
  return out;
}

/**
 * Shape-only classification of an operation (method, path, last segment), for contracts without an entity model:
 * what EMD §8 counted on cBridge (CRUD shapes vs actions).
 */
export function shapeOf(method: string, path: string): ActionKind {
  const segs = path.split('/').filter(Boolean);
  const last = segs[segs.length - 1] ?? '';
  const item = /^\{.+\}$/.test(last);
  const m = method.toLowerCase();
  if (/^(export|exports|csv)$/i.test(last) || /export/i.test(last)) return 'export';
  if (/^(import|imports|validate|validation|token|reset-password|default|login|logout|refresh)$/i.test(last) || /import|validat/i.test(last)) return 'action';
  if (m === 'get') return item ? 'get' : 'list';
  if (m === 'post') return item ? 'action' : 'create';
  if (m === 'put' || m === 'patch') return item ? 'update' : 'singleton';
  if (m === 'delete') return item ? 'delete' : 'singleton';
  return 'action';
}
