/**
 * Stateful mock server prototype (EMD §8, POC E-49): in-memory stores per tenant and entity, generic handlers per
 * action kind, request validation against the request views, responses projected from the stored full records through
 * the response views (the projection `bundle` uses for examples), referential integrity on relation IDs, a stateless
 * fallback (examples, then schema-generated data) for every other operation. Input: the normalized generator bundle.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { canonicalJson, clone, codePointCompare, isPlainObject } from '../util/canon.ts';
import { openApiAjv, type ValidateFunction } from '../util/ajv.ts';
import { loadModelRecords, projectRecord, idField, type ProjectContext } from '../entity/examples.ts';
import type { Tree } from '../layout/tree.ts';
import { inferActions, modelFromDoc, type MockOperation } from './actions.ts';
import { errorBody, synthesize } from './data.ts';

type Obj = Record<string, unknown>;

export interface MockOptions {
  /** seed records from `model/<E>/examples.yaml` of this tree */
  tree?: Tree;
  /** seed records: entity → records (used instead of, or in addition to, the tree's) */
  seed?: Record<string, Obj[]>;
  /** header that partitions the stores (EMD §8 "Tenants"); default `tenant-id` */
  tenantHeader?: string;
  /** list query parameters (once per API, EMD §8); defaults are cBridge's */
  list?: { limit?: string; skip?: string; sort?: string; search?: string };
  /** clock for server-filled time fields (deterministic default: a counter) */
  now?: () => number;
}

export interface MockRequest { method: string; path: string; headers?: Record<string, string | undefined>; body?: unknown }
export interface MockResponse { status: number; headers: Record<string, string>; body: unknown; operationId?: string; handler?: string }

export interface Mock {
  operations: MockOperation[];
  handle(req: MockRequest): Promise<MockResponse>;
  listen(port?: number): Promise<{ url: string; close(): Promise<void> }>;
  /** the live store of one tenant and entity (id → full record) */
  store(tenant: string, entity: string): Map<string, Obj>;
  /** response-required fields the mock had to generate because the request did not carry them */
  filled: { operationId: string; field: string }[];
}

const json = (status: number, body: unknown, extra: Partial<MockResponse> = {}): MockResponse => ({ status, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body, ...extra });

export function createMock(doc: Obj, opts: MockOptions = {}): Mock {
  const model = modelFromDoc(doc);
  const operations = inferActions(doc, model);
  const ordered = [...operations].sort((a, b) => a.params.length - b.params.length || b.path.length - a.path.length || codePointCompare(a.path, b.path));
  const tenantHeader = (opts.tenantHeader ?? 'tenant-id').toLowerCase();
  const lq = { limit: 'limit', skip: 'skip', sort: 'sort', search: 'search', ...(opts.list ?? {}) };
  let clock = 1_760_000_000;
  const now = opts.now ?? (() => ++clock);
  const ajv = openApiAjv();
  const validators = new Map<string, ValidateFunction>();
  const validate = (schema: unknown, v: unknown) => {
    const k = canonicalJson(schema);
    let f = validators.get(k);
    if (!f) { f = ajv.compile({ ...(isPlainObject(schema) ? schema : {}), components: doc.components } as object); validators.set(k, f); }
    return { ok: f(v) as boolean, errors: f.errors ?? [] };
  };

  // seed
  const seed = new Map<string, Obj[]>();
  if (opts.tree) for (const [e, recs] of loadModelRecords(opts.tree).byEntity) seed.set(e, [...recs.values()]);
  for (const [e, recs] of Object.entries(opts.seed ?? {})) seed.set(e, [...(seed.get(e) ?? []), ...recs]);
  const stores = new Map<string, Map<string, Obj>>();
  const idOf = (entity: string) => idField(model.index, entity);
  const key = (v: unknown) => canonicalJson(v);
  const store = (tenant: string, entity: string): Map<string, Obj> => {
    const k = `${tenant}\0${entity}`;
    let s = stores.get(k);
    if (!s) {
      s = new Map();
      const f = idOf(entity);
      for (const r of seed.get(entity) ?? []) s.set(key(f ? r[f] : s.size + 1), clone(r));
      stores.set(k, s);
    }
    return s;
  };
  const fieldType = (entity: string, field: string): string | undefined => {
    const f = model.index.entities.get(entity)?.fields[field];
    return isPlainObject(f) ? (Array.isArray(f.type) ? (f.type as string[])[0] : f.type as string | undefined) : undefined;
  };
  const coerce = (entity: string, field: string, raw: string): unknown => {
    const t = fieldType(entity, field);
    return t === 'integer' || t === 'number' ? Number(raw) : raw;
  };
  const projectCtx = (tenant: string): ProjectContext => ({
    doc, components: model.components, records: { index: model.index, byEntity: new Map(), files: new Map() },
    lookup: (e, id) => store(tenant, e).get(key(id)),
  });
  const errorSchema = (op: MockOperation, status: number): unknown => {
    const r = isPlainObject(op.op.responses) ? (op.op.responses as Obj)[String(status)] : undefined;
    const c = isPlainObject(r) && isPlainObject(r.content) ? r.content as Obj : undefined;
    const m = c ? Object.keys(c).find((x) => /json/.test(x)) : undefined;
    return m && isPlainObject(c![m]) ? (c![m] as Obj).schema : undefined;
  };
  const fail = (op: MockOperation, status: number, code: string, message: string, params?: Record<string, string>): MockResponse => {
    const s = errorSchema(op, status);
    return json(status, s ? errorBody(doc, s, { code, message, ...(params ? { params } : {}) }) : { code, message, ...(params ? { params } : {}) }, { operationId: op.operationId, handler: op.kind });
  };

  const stateless = (op: MockOperation): MockResponse => {
    const status = /^\d+$/.test(op.status) ? Number(op.status) : 200;
    const r = isPlainObject(op.op.responses) ? (op.op.responses as Obj)[op.status] : undefined;
    const c = isPlainObject(r) && isPlainObject(r.content) ? r.content as Obj : undefined;
    if (!c || !op.responseMedia) return { status, headers: {}, body: undefined, operationId: op.operationId, handler: 'stateless' };
    const mt = c[op.responseMedia] as Obj;
    let body: unknown;
    if (isPlainObject(mt.examples)) { const first = Object.values(mt.examples)[0]; if (isPlainObject(first) && 'value' in first) body = first.value; }
    if (body === undefined && 'example' in mt) body = mt.example;
    if (body === undefined) body = synthesize(doc, mt.schema);
    return { status, headers: { 'content-type': op.responseMedia }, body, operationId: op.operationId, handler: 'stateless' };
  };

  const checkRequest = (op: MockOperation, body: unknown): MockResponse | undefined => {
    if (op.requestSchema === undefined) return undefined;
    const v = validate(op.requestSchema, body);
    if (v.ok) return undefined;
    const req = v.errors.find((e) => e.keyword === 'required');
    if (req) return fail(op, 400, 'CpFieldRequired', 'A required field is missing.', { field: String((req.params as Obj).missingProperty) });
    const e = v.errors[0]!;
    return fail(op, 400, 'CpInvalidRequest', 'The request does not match the schema.', { field: e.instancePath.replace(/^\//, '') || '/', reason: e.message ?? e.keyword });
  };
  const checkRelations = (op: MockOperation, tenant: string, rec: Obj): MockResponse | undefined => {
    const e = model.index.entities.get(op.entity!);
    for (const [f, related] of Object.entries(e?.relations ?? {}).sort((a, b) => codePointCompare(a[0], b[0]))) {
      if (rec[f] === undefined || rec[f] === null) continue;
      const ids = Array.isArray(rec[f]) ? rec[f] as unknown[] : [rec[f]];
      for (const id of ids) if (!store(tenant, related).has(key(id))) return fail(op, op.op.responses && (op.op.responses as Obj)['404'] && !(op.op.responses as Obj)['400'] ? 404 : 400, 'CpEntityNotFound', 'A related entity does not exist.', { field: f, id: String(id) });
    }
    return undefined;
  };
  const checkUnique = (op: MockOperation, scope: Obj[], rec: Obj, self?: string): MockResponse | undefined => {
    const ent = ((doc.components as Obj).schemas as Obj)[op.entity!] as Obj | undefined;
    const uniq = Array.isArray(ent?.['x-aspec-unique']) ? ent!['x-aspec-unique'] as string[] : [];
    const f = idOf(op.entity!);
    for (const u of uniq) {
      if (rec[u] === undefined) continue;
      const norm = (x: unknown) => (typeof x === 'string' ? x.toLowerCase() : x);
      if (scope.some((r) => (f ? key(r[f]) !== self : true) && norm(r[u]) === norm(rec[u]))) return fail(op, (op.op.responses as Obj)?.['409'] ? 409 : 400, 'CpDuplicate', 'A unique field repeats another record.', { field: u });
    }
    return undefined;
  };
  const fillServerFields = (entity: string, rec: Obj, isNew: boolean, all: Map<string, Obj>) => {
    const e = model.index.entities.get(entity);
    const f = idOf(entity);
    if (isNew && f && rec[f] === undefined) {
      if (fieldType(entity, f) === 'string') rec[f] = `${entity.toLowerCase()}-${all.size + 1}`;
      else rec[f] = Math.max(0, ...[...all.values()].map((r) => (typeof r[f] === 'number' ? r[f] as number : 0))) + 1;
    }
    for (const ro of e?.readOnly ?? []) {
      if (ro === f) continue;
      if (/At$|Time$|Date$/.test(ro) && (fieldType(entity, ro) === 'integer' || fieldType(entity, ro) === 'number')) rec[ro] = now();
      else if (/At$|Time$/.test(ro) && fieldType(entity, ro) === 'string') rec[ro] = new Date(now() * 1000).toISOString();
    }
  };
  /**
   * A response view may require a field the request view leaves optional (CoreSymbol read requires symbolGroup, create
   * does not): the stored record gets a schema-generated value so every response validates (reported as `filled`).
   */
  const filled: { operationId: string; field: string }[] = [];
  const fillResponseRequired = (op: MockOperation, rec: Obj) => {
    let s = op.responseSchema;
    for (let i = 0; i < 8 && isPlainObject(s) && typeof s.$ref === 'string'; i++) s = ((doc.components as Obj).schemas as Obj)[(s.$ref as string).split('/').pop()!];
    if (!isPlainObject(s) || !Array.isArray(s.required) || !isPlainObject(s.properties)) return;
    for (const r of s.required as string[]) if (rec[r] === undefined && (s.properties as Obj)[r] !== undefined) { rec[r] = synthesize(doc, (s.properties as Obj)[r]); filled.push({ operationId: op.operationId, field: r }); }
  };
  const respond = (op: MockOperation, tenant: string, rec: Obj | Obj[] | undefined, status = Number(op.status) || 200, extra?: Obj): MockResponse => {
    if (op.responseSchema === undefined || rec === undefined) return { status, headers: {}, body: undefined, operationId: op.operationId, handler: op.kind };
    const ctx = projectCtx(tenant);
    if (Array.isArray(rec)) {
      const s = op.responseSchema as Obj;
      if (op.items) {
        let env = s;
        if (typeof env.$ref === 'string') env = ((doc.components as Obj).schemas as Obj)[env.$ref.split('/').pop()!] as Obj;
        const props = (env.properties ?? {}) as Obj;
        const out: Obj = {};
        for (const [k, p] of Object.entries(props)) {
          if (k === op.items) out[k] = rec.map((r) => projectRecord(ctx, (p as Obj).items, r, op.entity));
          else if (isPlainObject(p) && p.type === 'integer') out[k] = /filtered/i.test(k) ? extra?.filtered ?? rec.length : extra?.total ?? rec.length;
        }
        return json(status, out, { operationId: op.operationId, handler: op.kind });
      }
      return json(status, rec.map((r) => projectRecord(ctx, s.items, r, op.entity)), { operationId: op.operationId, handler: op.kind });
    }
    return json(status, projectRecord(ctx, op.responseSchema, rec, op.entity), { operationId: op.operationId, handler: op.kind });
  };

  const handle = async (req: MockRequest): Promise<MockResponse> => {
    const [pathname, qs] = req.path.split('?', 2) as [string, string | undefined];
    const query = new URLSearchParams(qs ?? '');
    const method = req.method.toUpperCase();
    const headers = Object.fromEntries(Object.entries(req.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    let op: MockOperation | undefined; let m: RegExpExecArray | null = null;
    for (const o of ordered) if (o.method === method && (m = o.regex.exec(pathname))) { op = o; break; }
    if (!op || !m) return json(404, { code: 'NotFound', message: 'No operation matches the request.' });
    const pv: Record<string, string> = {};
    op.params.forEach((p, i) => { pv[p] = decodeURIComponent(m![i + 1]!); });
    if (!op.entity || op.kind === 'action') return stateless(op);
    const tenant = headers[tenantHeader] ?? 'default';
    const entity = op.entity;
    const all = store(tenant, entity);
    const scope = [...all.values()].filter((r) => op!.parents.every((p) => key(r[p.field]) === key(coerce(entity, p.field, pv[p.param]!))));
    const idf = idOf(entity);
    const target = op.idParam && idf ? all.get(key(coerce(entity, idf, pv[op.idParam]!))) : undefined;
    const inScope = target && scope.includes(target);
    const body = isPlainObject(req.body) ? clone(req.body) as Obj : req.body;
    switch (op.kind) {
      case 'list': case 'export': {
        let rows = scope;
        const search = query.get(lq.search);
        if (search) rows = rows.filter((r) => Object.values(r).some((v) => typeof v === 'string' && v.toLowerCase().includes(search.toLowerCase())));
        const filtered = rows.length;
        const sort = query.get(lq.sort);
        if (sort) {
          const desc = sort.startsWith('-');
          const f = sort.replace(/^[-+]/, '');
          rows = [...rows].sort((a, b) => { const x = a[f]; const y = b[f]; const c = typeof x === 'number' && typeof y === 'number' ? x - y : codePointCompare(String(x ?? ''), String(y ?? '')); return desc ? -c : c; });
        }
        const skip = Number(query.get(lq.skip) ?? 0);
        const limit = query.get(lq.limit) !== null ? Number(query.get(lq.limit)) : undefined;
        rows = rows.slice(skip, limit !== undefined ? skip + limit : undefined);
        if (op.kind === 'export') {
          const cols = op.columns ?? Object.keys(model.index.entities.get(entity)?.fields ?? {});
          const cell = (v: unknown) => { const s = v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
          const text = [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n') + '\n';
          return { status: 200, headers: { 'content-type': op.responseMedia ?? 'text/csv' }, body: text, operationId: op.operationId, handler: 'export' };
        }
        return respond(op, tenant, rows, undefined, { total: scope.length, filtered });
      }
      case 'get':
        if (!inScope) return fail(op, 404, 'CpEntityNotFound', 'The entity does not exist.', { id: String(op.idParam ? pv[op.idParam] : '') });
        return respond(op, tenant, target);
      case 'delete':
        if (!inScope) return fail(op, 404, 'CpEntityNotFound', 'The entity does not exist.', { id: String(op.idParam ? pv[op.idParam] : '') });
        all.delete(key(target![idf!]));
        return respond(op, tenant, op.responseSchema !== undefined ? target : undefined);
      case 'create': {
        const bad = checkRequest(op, body);
        if (bad) return bad;
        const rec = clone(body) as Obj;
        for (const ro of model.index.entities.get(entity)?.readOnly ?? []) delete rec[ro];
        for (const p of op.parents) rec[p.field] = coerce(entity, p.field, pv[p.param]!);
        const rel = checkRelations(op, tenant, rec) ?? checkUnique(op, scope, rec);
        if (rel) return rel;
        fillServerFields(entity, rec, true, all);
        fillResponseRequired(op, rec);
        all.set(key(rec[idf!]), rec);
        return respond(op, tenant, rec);
      }
      case 'update': case 'replace': case 'singleton': {
        let cur = target;
        if (op.kind === 'singleton') cur = scope[0] ?? (() => { const r: Obj = {}; for (const p of op!.parents) r[p.field] = coerce(entity, p.field, pv[p.param]!); fillServerFields(entity, r, true, all); all.set(key(r[idf!]), r); return r; })();
        else if (!inScope) return fail(op, 404, 'CpEntityNotFound', 'The entity does not exist.', { id: String(op.idParam ? pv[op.idParam] : '') });
        const bad = checkRequest(op, body);
        if (bad) return bad;
        const incoming = clone(body) as Obj;
        const ro = new Set([...(model.index.entities.get(entity)?.readOnly ?? []), ...op.parents.map((p) => p.field)]);
        for (const r of ro) delete incoming[r];
        const next: Obj = op.kind === 'replace' ? Object.fromEntries(Object.entries(cur!).filter(([k]) => ro.has(k))) : clone(cur!);
        Object.assign(next, incoming);
        const rel = checkRelations(op, tenant, next) ?? checkUnique(op, scope, next, key(cur![idf!]));
        if (rel) return rel;
        fillServerFields(entity, next, false, all);
        fillResponseRequired(op, next);
        all.set(key(next[idf!]), next);
        return respond(op, tenant, next);
      }
      default: return stateless(op);
    }
  };

  const listen = (port = 0) => new Promise<{ url: string; close(): Promise<void> }>((resolve) => {
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let body: unknown;
        try { body = raw ? JSON.parse(raw) : undefined; } catch { body = raw; }
        void handle({ method: req.method ?? 'GET', path: req.url ?? '/', headers: req.headers as Record<string, string>, body }).then((r) => {
          const text = r.body === undefined ? '' : typeof r.body === 'string' && !/json/.test(r.headers['content-type'] ?? '') ? r.body : JSON.stringify(r.body);
          res.writeHead(r.status, r.headers);
          res.end(text);
        });
      });
    });
    server.listen(port, '127.0.0.1', () => {
      const a = server.address();
      const p = typeof a === 'object' && a ? a.port : port;
      resolve({ url: `http://127.0.0.1:${p}`, close: () => new Promise<void>((r) => server.close(() => r())) });
    });
  });

  return { operations, handle, listen, store, filled };
}
