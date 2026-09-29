/** Hand-written OpenAPI fixtures for E-10 (and reused by E-11). */
import { isPlainObject } from '../../src/util/canon.ts';
import { childContext, nodeKind } from '../../src/oas/context.ts';
import type { PlannedChange } from '../../src/compare/types.ts';

type Doc = Record<string, unknown>;
const info = { title: 'Fixture', version: '1.0.0' };
const json = (schema: unknown) => ({ content: { 'application/json': { schema } } });
const ok = (schema: unknown) => ({ '200': { description: 'ok', ...json(schema) } });

/** TC-E10-12: an input document and the document split would produce from it, with the planned change list. */
export function plannedPair(): { before: Doc; after: Doc; planned: PlannedChange[] } {
  const before: Doc = {
    openapi: '3.1.0', info,
    paths: {
      '/a': { get: { operationId: 'getA', responses: ok({ type: 'object', properties: { customer: { $ref: '#/components/schemas/Customer' }, order: { $ref: '#/components/schemas/Order' } } }) } },
      '/b': {
        parameters: [{ $ref: '#/components/parameters/Limit' }],
        get: {
          responses: ok({
            type: 'object',
            properties: {
              customer: { $ref: '#/components/schemas/Customer' },
              status: { $ref: '#/components/schemas/Order/properties/status' },
              body: { type: 'object', properties: { x: { type: 'string' } } },
            },
          }),
        },
      },
    },
    components: {
      schemas: {
        Customer: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } },
        Order: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'closed'] } } },
        Legacy: { type: 'object', properties: { at: { type: 'string', format: 'date-time' } } },
      },
      parameters: {
        Limit: { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } },
        Unused: { name: 'u', in: 'query', schema: { type: 'string' } },
      },
    },
  };
  const after: Doc = {
    openapi: '3.1.0', info,
    paths: {
      '/a': { get: { operationId: 'getA', responses: ok({ type: 'object', properties: { customer: { $ref: '#/components/schemas/GetACustomer' }, order: { $ref: '#/components/schemas/Order' } } }) } },
      '/b': {
        get: {
          operationId: 'getB',
          parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } }],
          responses: ok({
            type: 'object',
            properties: {
              customer: { $ref: '#/components/schemas/GetBCustomer' },
              status: { $ref: '#/components/schemas/GetBStatus' },
              body: { $ref: '#/components/schemas/GetBBody' },
            },
          }),
        },
      },
    },
    components: {
      schemas: {
        GetACustomer: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } },
        GetBCustomer: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } },
        GetBBody: { type: 'object', properties: { x: { type: 'string' } } },
        GetBStatus: { type: 'string', enum: ['open', 'closed'] },
        LegacyRecord: { type: 'object', properties: { at: { type: 'string', format: 'date-time' } } },
        Order: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'closed'] } } },
      },
    },
  };
  const planned: PlannedChange[] = [
    { type: 'copy', component: 'Customer', copies: [{ operationId: 'getA', name: 'GetACustomer', file: 'api/operations/getA/schemas/GetACustomer.yaml' }, { operationId: 'getB', name: 'GetBCustomer', file: 'api/operations/getB/schemas/GetBCustomer.yaml' }] },
    { type: 'rename', kind: 'schema', from: 'Legacy', to: 'LegacyRecord' },
    { type: 'promotion', source: { file: '<input>', pointer: '/components/schemas/Order/properties/status' }, name: 'GetBStatus', file: 'api/operations/getB/schemas/GetBStatus.yaml' },
    { type: 'extraction', source: { file: '<input>', pointer: '/paths/~1b/get/responses/200/content/application~1json/schema/properties/body' }, name: 'GetBBody', file: 'api/operations/getB/schemas/GetBBody.yaml' },
    { type: 'generated-operation-id', route: 'GET /b', operationId: 'getB' },
    { type: 'removal', component: 'Unused', componentKind: 'parameters' },
  ];
  return { before, after, planned };
}

/** Recursive schemas (self and mutual) used by one operation, with configurable component names. */
export function recursiveDoc(names: { node: string; a: string; b: string }): Doc {
  const r = (n: string) => ({ $ref: `#/components/schemas/${n}` });
  return {
    openapi: '3.1.0', info,
    paths: { '/tree': { get: { operationId: 'getTree', responses: ok({ type: 'object', properties: { root: r(names.node), pair: r(names.a) } }) } } },
    components: {
      schemas: {
        [names.node]: { type: 'object', properties: { value: { type: 'string' }, children: { type: 'array', items: r(names.node) }, parent: r(names.node) } },
        [names.a]: { type: 'object', properties: { b: r(names.b), label: { type: 'string' } } },
        [names.b]: { type: 'object', properties: { a: r(names.a), next: r(names.b), count: { type: 'integer' } } },
      },
    },
  };
}

/** Discriminator fixtures (TC-E10-14): implicit mapping; `cat` names the Cat component. */
export function petDoc(cat: string, mapping?: Record<string, string>): Doc {
  return {
    openapi: '3.1.0', info,
    paths: { '/pets': { get: { operationId: 'listPets', responses: ok({ $ref: '#/components/schemas/Pet' }) } } },
    components: {
      schemas: {
        Pet: { oneOf: [{ $ref: `#/components/schemas/${cat}` }, { $ref: '#/components/schemas/Dog' }], discriminator: { propertyName: 'petType', ...(mapping ? { mapping } : {}) } },
        [cat]: { type: 'object', required: ['petType'], properties: { petType: { type: 'string' }, meows: { type: 'boolean' } } },
        Dog: { type: 'object', required: ['petType'], properties: { petType: { type: 'string' }, barks: { type: 'boolean' } } },
      },
    },
  };
}

/** TC-E10-16: a diamond of `depth` levels (2^depth reference paths). */
export function diamondDoc(depth: number): Doc {
  const schemas: Record<string, unknown> = {};
  for (let i = 0; i < depth; i++) {
    const next = { $ref: `#/components/schemas/S${i + 1}` };
    schemas[`S${i}`] = { type: 'object', properties: { left: next, right: next } };
  }
  schemas[`S${depth}`] = { type: 'string', maxLength: 10 };
  return { openapi: '3.1.0', info, paths: { '/d': { get: { operationId: 'diamond', responses: ok({ $ref: '#/components/schemas/S0' }) } } }, components: { schemas } };
}

/** Synthetic document: `ops` operations over `models` shared models with nesting, enums and errors (largest-contract proxy). */
export function syntheticDoc(ops: number, models: number, bigScc = false): Doc {
  const schemas: Record<string, unknown> = {
    Error: { type: 'object', required: ['code'], properties: { code: { $ref: '#/components/schemas/Code' }, message: { type: 'string' } } },
    Code: { type: 'string', enum: ['a', 'b', 'c'] },
  };
  for (let m = 0; m < models; m++) {
    const props: Record<string, unknown> = { id: { type: 'string', format: 'uuid' }, name: { type: 'string', maxLength: 100 }, code: { $ref: '#/components/schemas/Code' } };
    if (m > 0) props.parent = { $ref: `#/components/schemas/M${Math.floor(m / 2)}` };
    if (m > 1) props.sibling = { $ref: `#/components/schemas/M${m - 1}` };
    props.tags = { type: 'array', items: { type: 'string' } };
    // every model reaches M0 through `parent`; M0 → last closes one SCC over all models
    if (bigScc && m === 0) props.last = { $ref: `#/components/schemas/M${models - 1}` };
    schemas[`M${m}`] = { type: 'object', required: ['id'], properties: props };
  }
  const paths: Record<string, unknown> = {};
  for (let o = 0; o < ops; o++) {
    const model = { $ref: `#/components/schemas/M${(o * 7) % models}` };
    paths[`/r${o}/{id}`] = {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      get: { operationId: `get${o}`, responses: { ...ok(model), default: { description: 'err', ...json({ $ref: '#/components/schemas/Error' }) } } },
      put: { operationId: `put${o}`, requestBody: { required: true, ...json(model) }, responses: { '204': { description: 'done' }, default: { description: 'err', ...json({ $ref: '#/components/schemas/Error' }) } } },
    };
  }
  return { openapi: '3.1.0', info, security: [{ key: [] }], paths, components: { schemas, securitySchemes: { key: { type: 'apiKey', in: 'header', name: 'X-Key' } } } };
}

/** Deterministic PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(xs: T[], rnd: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}

/** Randomly reorder every non-protected map (key order), set and keyed array of a document (TC-E10-17). */
export function reorderCanonical(v: unknown, ctx: string, rnd: () => number, parentCtx = '', key: string | number = ''): unknown {
  const kind = parentCtx ? nodeKind(parentCtx, key, ctx, v) : 'map';
  if (Array.isArray(v)) {
    const els = v.map((x, i) => {
      const c = ctx.startsWith('list<') ? childContext(ctx, i, x) : 'Opaque';
      return reorderCanonical(x, c, rnd, ctx, i);
    });
    return kind === 'set' || kind === 'keyed-array' ? shuffle(els, rnd) : els;
  }
  if (!isPlainObject(v)) return v;
  if (ctx === 'Opaque' && kind === 'opaque') {
    // opaque JSON (example values, x-* payloads): object key order is not significant in JSON either
    const ks = shuffle(Object.keys(v), rnd);
    return Object.fromEntries(ks.map((k) => [k, reorderCanonical(v[k], 'Opaque', rnd, 'Opaque', k)]));
  }
  const entries = Object.entries(v).map(([k, c]) => {
    const cc = childContext(ctx, k, c);
    return [k, reorderCanonical(c, cc === 'Reference' ? 'Opaque' : cc, rnd, ctx, k)] as [string, unknown];
  });
  return Object.fromEntries(kind === 'ordered-map' ? entries : shuffle(entries, rnd));
}
