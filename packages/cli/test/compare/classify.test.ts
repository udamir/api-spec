import { describe, expect, it } from 'vite-plus/test';
import { ordersSource } from '../support/tree.ts';
import { patched } from '../support/patch.ts';
import type { JsonObject } from '../../src/util/index.ts';
import {
  classifyDocument,
  classifyEndpoints,
  classifySchemaChange,
  fileVersionMove,
  worstChange,
} from '../../src/compare/classify.ts';
import { buildModel } from '../../src/compare/model.ts';

function doc(operation: JsonObject, extra: JsonObject = {}): JsonObject {
  return {
    openapi: '3.1.0',
    info: { title: 't', version: '1' },
    paths: { '/items/{id}': { post: { operationId: 'postItem', ...operation } } },
    ...extra,
  };
}

function endpoint(before: JsonObject, after: JsonObject) {
  return classifyEndpoints(buildModel(before), buildModel(after));
}

function rows(before: JsonObject, after: JsonObject) {
  return endpoint(before, after).flatMap((item) =>
    item.changes.map((change) => [change.pointer, change.rule, change.class]),
  );
}

const body = (schema: JsonObject, extra: JsonObject = {}): JsonObject => ({
  requestBody: { content: { 'application/json': { schema } }, ...extra },
  responses: { '200': { description: 'ok' } },
});

const orderSchema = (extra: JsonObject): JsonObject => ({
  description: 'An order',
  type: 'object',
  properties: { id: { type: 'string' }, ...extra },
});

/** A document whose root security requires scheme `k` (or nothing), with `k` and `extra` defined. */
const schemed = (k: JsonObject, extra: JsonObject = {}): JsonObject =>
  doc({ responses: {} }, { security: [{ k: [] }, {}], components: { securitySchemes: { k, ...extra } } });

const anonymous = (k: JsonObject): JsonObject => ({ ...schemed(k), paths: { '/items': { get: { responses: {} } } } });

/** Components with a common base whose `name` has the given bound. */
const commonBase = (maxLength: number): JsonObject => ({
  components: {
    schemas: {
      Common: {
        type: 'object',
        properties: { name: { type: 'string', maxLength }, mode: { type: 'string' } },
      },
    },
  },
});

const withOrder = (schema: JsonObject): JsonObject => ({ components: { schemas: { Order: schema } } });

const orderRequest = (properties?: JsonObject): JsonObject =>
  body({ $ref: '#/components/schemas/Order', description: 'x', ...(properties ? { properties } : {}) });

const encoded = (encoding?: JsonObject): JsonObject => ({
  requestBody: { content: { 'multipart/form-data': { ...(encoding ? { encoding } : {}), example: 1 } } },
  responses: {},
});

const schemaless = (schema?: JsonObject): JsonObject => ({
  requestBody: { content: { 'application/json': schema ? { schema } : {} } },
  responses: {},
});

const response = (extra: JsonObject): JsonObject => ({
  responses: { '200': { description: 'ok', ...extra }, default: { description: 'e' } },
});

const jsonContent = (value: JsonObject): JsonObject => ({ content: { 'application/json': { schema: value } } });

const headers = (value: JsonObject): JsonObject => ({ headers: value });

const params = (list: JsonObject[]): JsonObject => ({ parameters: list, responses: {} });

const pathTwo = (a: string, b: string): JsonObject[] => [
  { name: a, in: 'path', required: true },
  { name: b, in: 'path', required: true },
];

const anonymousPath = { paths: { '/x': { get: { responses: {} } } } };

const callback = (schema: JsonObject, extra: JsonObject = {}): JsonObject => ({
  responses: {},
  callbacks: {
    done: {
      '{$request.body#/url}': {
        post: { requestBody: { content: { 'application/json': { schema } } }, responses: {} },
        ...extra,
      },
    },
  },
});

const webhook = (schema: JsonObject, extra: JsonObject = {}): JsonObject => ({
  openapi: '3.1.0',
  info: { title: 't', version: '1' },
  webhooks: {
    petCreated: {
      post: {
        operationId: 'petCreated',
        requestBody: { content: { 'application/json': { schema } } },
        responses: { '200': { description: 'ok' } },
        ...extra,
      },
    },
  },
});

const statusOf = (values: string[]): JsonObject => ({ type: 'string', enum: values });

const pet = (status: JsonObject, required: string[], noteLength?: number): JsonObject => ({
  type: 'object',
  required,
  properties: {
    id: { type: 'string' },
    status,
    note: { type: 'string', ...(noteLength === undefined ? {} : { maxLength: noteLength }) },
  },
});

const webhookReply = (schema: JsonObject): JsonObject => ({
  responses: { '200': { description: 'ok', content: { 'application/json': { schema } } } },
});

const media = (extra: JsonObject): JsonObject => ({
  requestBody: { content: { 'application/json': { schema: { type: 'object' } }, ...extra } },
  responses: {},
});

const anonymousDoc = (operation: JsonObject): JsonObject => ({
  openapi: '3.1.0',
  info: { title: 't', version: '1' },
  paths: { '/x': { get: operation } },
});

const orderBothWays = (properties: JsonObject, required: string[] = []): JsonObject =>
  doc(
    {
      requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } },
      responses: { '200': { description: 'ok', ...jsonContent({ $ref: '#/components/schemas/Order' }) } },
    },
    withOrder({ ...orderSchema(properties), required: ['id', ...required] }),
  );
const secretOrder = (required: string[]): JsonObject =>
  patched(
    orderBothWays({ token: { allOf: [{ allOf: [{ $ref: '#/components/schemas/Secret' }] }] } }, required),
    '/components/schemas/Secret',
    { type: 'string', writeOnly: true },
  );

const narrowedOrder = (required: string[]): JsonObject =>
  patched(
    orderBothWays({ code: { $ref: '#/components/schemas/Code', pattern: '^b' } }, required),
    '/components/schemas/Code',
    { type: 'string', pattern: '^a', readOnly: true },
  );

const request = '/requestBody/content/application~1json/schema';

const recursiveNodes = (node: JsonObject, projection: JsonObject = {}): JsonObject =>
  doc(
    {
      requestBody: {
        content: {
          'application/json': {
            schema: {
              $ref: '#/components/schemas/Node',
              description: 'A node to create',
              required: ['name', 'kind'],
              ...projection,
            },
          },
        },
      },
      responses: { '201': { description: 'ok', ...jsonContent({ $ref: '#/components/schemas/Node' }) } },
    },
    { components: { schemas: { Node: node } } },
  );
const recursiveNode = (extra: JsonObject = {}): JsonObject => ({
  type: 'object',
  required: ['name'],
  properties: {
    name: { type: 'string', maxLength: 50 },
    kind: { type: 'string' },
    children: { type: 'array', items: { $ref: '#/components/schemas/Node' } },
  },
  ...extra,
});
const cyclePerson = (extra: JsonObject = {}): JsonObject => ({
  type: 'object',
  properties: {
    name: { type: 'string', maxLength: 40 },
    employer: { $ref: '#/components/schemas/GetPersonCompany' },
  },
  ...extra,
});

const isolatedPersons = (getPersonPerson: JsonObject): JsonObject => ({
  openapi: '3.1.0',
  info: { title: 't', version: '1' },
  paths: {
    '/persons': {
      get: {
        operationId: 'getPerson',
        responses: {
          '200': { description: 'ok', ...jsonContent({ $ref: '#/components/schemas/GetPersonPerson' }) },
        },
      },
    },
    '/companies': {
      get: {
        operationId: 'getCompany',
        responses: {
          '200': { description: 'ok', ...jsonContent({ $ref: '#/components/schemas/GetCompanyCompany' }) },
        },
      },
    },
  },
  components: {
    schemas: {
      GetCompanyCompany: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          staff: { type: 'array', items: { $ref: '#/components/schemas/GetCompanyPerson' } },
        },
      },
      GetCompanyPerson: {
        type: 'object',
        properties: {
          name: { type: 'string', maxLength: 40 },
          employer: { $ref: '#/components/schemas/GetCompanyCompany' },
        },
      },
      GetPersonCompany: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          staff: { type: 'array', items: { $ref: '#/components/schemas/GetPersonPerson' } },
        },
      },
      GetPersonPerson: getPersonPerson,
    },
  },
});

const growingNode = (extra: JsonObject = {}): JsonObject => ({
  type: 'object',
  required: ['name'],
  properties: {
    name: { type: 'string' },
    children: { type: 'array', items: { $ref: '#/components/schemas/Node' } },
    ...extra,
  },
});

const growingTree = (schemas: JsonObject): JsonObject =>
  doc(
    { responses: { '200': { description: 'ok', ...jsonContent({ $ref: '#/components/schemas/Node' }) } } },
    { components: { schemas } },
  );

describe('classifyEndpoints', () => {
  it('reports added, removed and unchanged endpoints', () => {
    const a = doc({ responses: { '200': { description: 'ok' } } });
    const empty: JsonObject = { openapi: '3.1.0', info: { title: 't', version: '1' }, paths: {} };
    expect(endpoint(a, a)).toEqual([]);
    const added = endpoint(empty, a);
    expect(added.map((item) => [item.route, item.status, item.class, item.operationId])).toEqual([
      ['POST /items/{}', 'added', 'non-breaking', 'postItem'],
    ]);
    expect(endpoint(a, empty).map((item) => [item.status, item.class])).toEqual([['removed', 'breaking']]);
    expect(endpoint({ ...empty, ...anonymousPath }, empty)[0]?.operationId).toBeUndefined();
    expect(endpoint(empty, { ...empty, ...anonymousPath })[0]?.changes[0]?.context).toEqual({ route: 'GET /x' });
  });

  it('does not break a request that excludes a property the base schema gains (add-field with --in)', () => {
    const before = doc(orderRequest(), withOrder(orderSchema({})));
    const after = doc(orderRequest({ tracking: false }), withOrder(orderSchema({ tracking: { type: 'string' } })));
    const pointer = '/requestBody/content/application~1json/schema';
    expect(rows(before, after)).toEqual([[`${pointer}/properties/tracking`, 'property-exclusion', 'non-breaking']]);
    const exposed = doc(orderRequest(), withOrder(orderSchema({ tracking: { type: 'string' } })));
    expect(rows(exposed, after)).toEqual([[`${pointer}/properties/tracking`, 'property-exclusion', 'risky']]);
    expect(rows(after, exposed)).toEqual([[`${pointer}/properties/tracking`, 'property-exclusion', 'non-breaking']]);
  });

  it('classifies the siblings of a projection at the resolved schema, never under its $ref', () => {
    const pointer = '/requestBody/content/application~1json/schema';
    const base = withOrder(orderSchema({}));
    const described = doc(body({ $ref: '#/components/schemas/Order', description: 'y' }), base);
    expect(rows(doc(orderRequest(), base), described)).toEqual([
      [`${pointer}/description`, 'annotation', 'annotation'],
    ]);
    const tightened = doc(orderRequest({ id: { maxLength: 3 } }), base);
    expect(rows(doc(orderRequest(), base), tightened)).toEqual([
      [`${pointer}/properties/id/maxLength`, 'max-bound', 'breaking'],
    ]);
    const deprecated = doc(body({ $ref: '#/components/schemas/Order', description: 'x', deprecated: true }), base);
    expect(rows(doc(orderRequest(), base), deprecated)).toEqual([
      [`${pointer}/deprecated`, 'deprecated', 'deprecated'],
    ]);
    const baseEdit = doc(orderRequest(), withOrder({ ...orderSchema({}), title: 'Order' }));
    expect(rows(doc(orderRequest(), base), baseEdit)).toEqual([[`${pointer}/title`, 'annotation', 'annotation']]);
  });

  it('classifies an exclusion in a projection that stays unmerged by what its target declares', () => {
    const pointer = '/requestBody/content/application~1json/schema';
    const base = withOrder({ ...orderSchema({}), pattern: 'y' });
    const projected = (properties?: JsonObject): JsonObject =>
      doc(body({ $ref: '#/components/schemas/Order', pattern: 'x', ...(properties ? { properties } : {}) }), base);
    expect(buildModel(projected()).refSiblingConflicts.map((conflict) => conflict.keyword)).toEqual(['pattern']);
    expect(rows(projected({}), projected({ id: false }))).toEqual([
      [`${pointer}/properties/id`, 'property-exclusion', 'risky'],
    ]);
    expect(rows(projected({}), projected({ zip: false }))).toEqual([
      [`${pointer}/properties/zip`, 'property-exclusion', 'non-breaking'],
    ]);
  });

  it('leaves readOnly properties out of requests and writeOnly properties out of responses', () => {
    const reply = '/responses/200/content/application~1json/schema';
    const created = { type: 'string', readOnly: true };
    const secret = { type: 'string', writeOnly: true };
    expect(rows(orderBothWays({}), orderBothWays({ createdAt: created }))).toEqual([
      [`${reply}/properties/createdAt`, 'property', 'non-breaking'],
    ]);
    expect(rows(orderBothWays({}), orderBothWays({ password: secret }))).toEqual([
      [`${request}/properties/password`, 'property', 'non-breaking'],
    ]);
    expect(
      rows(orderBothWays({ createdAt: created }), orderBothWays({ createdAt: { ...created, maxLength: 3 } })),
    ).toEqual([[`${reply}/properties/createdAt/maxLength`, 'max-bound', 'non-breaking']]);
    expect(rows(orderBothWays({ createdAt: created }), orderBothWays({ createdAt: created }, ['createdAt']))).toEqual([
      [`${reply}/required/[=createdAt]`, 'required', 'non-breaking'],
    ]);
    expect(rows(orderBothWays({ password: secret }, ['password']), orderBothWays({ password: secret }))).toEqual([
      [`${request}/required/[=password]`, 'required', 'non-breaking'],
    ]);
    expect(rows(orderBothWays({ createdAt: { type: 'string' } }), orderBothWays({ createdAt: created }))).toEqual([
      [`${request}/properties/createdAt`, 'read-only', 'breaking'],
      [`${reply}/properties/createdAt/readOnly`, 'read-only', 'non-breaking'],
    ]);
    expect(rows(orderBothWays({ createdAt: created }), orderBothWays({ createdAt: { type: 'string' } }))).toEqual([
      [`${request}/properties/createdAt`, 'read-only', 'non-breaking'],
      [`${reply}/properties/createdAt/readOnly`, 'read-only', 'non-breaking'],
    ]);
    const ordered = (properties: JsonObject): JsonObject =>
      patched(orderBothWays({}), '/components/schemas/Order/properties', properties);
    const id = { type: 'string' };
    expect(rows(ordered({ id, createdAt: created }), ordered({ createdAt: created, id }))).toEqual([
      [`${reply}/properties`, 'properties-order', 'annotation'],
    ]);
  });

  it('sees readOnly and writeOnly set through allOf parts and referenced schemas, as the render merge does', () => {
    const reply = '/responses/200/content/application~1json/schema';
    const stamp = { allOf: [{ $ref: '#/components/schemas/Stamp' }], description: 'when' };
    const stamped = (required: string[] = []): JsonObject =>
      patched(orderBothWays({ created: stamp }, required), '/components/schemas/Stamp', {
        type: 'string',
        format: 'date-time',
        readOnly: true,
      });
    expect(rows(stamped(), stamped(['created']))).toEqual([
      [`${reply}/required/[=created]`, 'required', 'non-breaking'],
    ]);
    expect(rows(secretOrder(['token']), secretOrder([]))).toEqual([
      [`${request}/required/[=token]`, 'required', 'non-breaking'],
    ]);
    expect(rows(narrowedOrder([]), narrowedOrder(['code']))).toEqual([
      [`${reply}/required/[=code]`, 'required', 'non-breaking'],
    ]);
  });

  it.each([
    ['request', 'required added', { required: ['id'] }, ['/required/[=id]', 'required', 'breaking']],
    ['response', 'required added', { required: ['id'] }, ['/required/[=id]', 'required', 'non-breaking']],
    [
      'request',
      'exclusion of an existing property',
      { properties: { id: false } },
      ['/properties/id', 'property-exclusion', 'risky'],
    ],
    [
      'response',
      'exclusion of an existing property',
      { properties: { id: false } },
      ['/properties/id', 'property-exclusion', 'non-breaking'],
    ],
    [
      'request',
      'exclusion of an undeclared property',
      { properties: { zip: false } },
      ['/properties/zip', 'property-exclusion', 'non-breaking'],
    ],
    [
      'response',
      'exclusion of an undeclared property',
      { properties: { zip: false } },
      ['/properties/zip', 'property-exclusion', 'non-breaking'],
    ],
    [
      'request',
      'tightened constraint',
      { properties: { id: { maxLength: 3 } } },
      ['/properties/id/maxLength', 'max-bound', 'breaking'],
    ],
    [
      'response',
      'tightened constraint',
      { properties: { id: { maxLength: 3 } } },
      ['/properties/id/maxLength', 'max-bound', 'non-breaking'],
    ],
    [
      'request',
      'new constrained enum',
      { properties: { id: { enum: ['a'] } } },
      ['/properties/id/enum', 'enum-keyword', 'breaking'],
    ],
    [
      'response',
      'new constrained enum',
      { properties: { id: { enum: ['a'] } } },
      ['/properties/id/enum', 'enum-keyword', 'non-breaking'],
    ],
  ] as const)('classifies a %s projection: %s', (position, _name, siblings, expected) => {
    const prefix =
      position === 'request'
        ? '/requestBody/content/application~1json/schema'
        : '/responses/200/content/application~1json/schema';
    const projected = (extra: JsonObject): JsonObject => {
      const schema = { $ref: '#/components/schemas/Order', ...extra };
      const operation = position === 'request' ? body(schema) : response(jsonContent(schema));
      return doc(operation, withOrder(orderSchema({})));
    };
    const [pointer, rule, cls] = expected;
    expect(rows(projected({}), projected(siblings))).toEqual([[`${prefix}${pointer}`, rule, cls]]);
    const reverted = rows(projected(siblings), projected({})).map((row) => row[2]);
    expect(reverted).toHaveLength(1);
  });

  it('marks endpoints that become deprecated', () => {
    const a = doc({ responses: { '200': { description: 'ok' } } });
    const b = doc({ deprecated: true, responses: { '200': { description: 'ok' } } });
    const changes = endpoint(a, b);
    expect(changes.map((item) => [item.status, item.class])).toEqual([['deprecated', 'deprecated']]);
    expect(endpoint(b, a).map((item) => item.status)).toEqual(['changed']);
  });

  it('classifies request bodies with context', () => {
    const before = doc(body({ type: 'object', properties: { a: { type: 'string' } } }));
    const after = doc(body({ type: 'object', properties: { a: { type: 'string', maxLength: 3 } } }));
    const [item] = endpoint(before, after);
    expect(item?.changes).toEqual([
      {
        class: 'breaking',
        action: 'add',
        keyword: 'maxLength',
        rule: 'max-bound',
        pointer: '/requestBody/content/application~1json/schema/properties/a/maxLength',
        context: {
          endpoint: 'postItem',
          route: 'POST /items/{}',
          direction: 'request',
          mediaType: 'application/json',
          schemaPath: '/properties/a/maxLength',
        },
        after: 3,
      },
    ]);
    expect(rows(before, doc(body({ type: 'object' }, { required: true })))).toEqual([
      ['/requestBody/content/application~1json/schema/properties/a', 'property', 'risky'],
      ['/requestBody/required', 'body-required', 'breaking'],
    ]);
    expect(rows(doc(body({}, { required: true })), doc(body({})))).toEqual([
      ['/requestBody/required', 'body-required', 'non-breaking'],
    ]);
    expect(rows(doc({ responses: {} }), doc(body({})))).toEqual([
      ['/requestBody', 'request-body', 'non-breaking'],
      ['/responses/200', 'response', 'non-breaking'],
    ]);
    expect(rows(doc(body({})), doc({ responses: { '200': { description: 'ok' } } }))).toEqual([
      ['/requestBody', 'request-body', 'breaking'],
    ]);
    expect(rows(doc(body({}, { description: 'a' })), doc(body({}, { description: 'b', 'x-y': 1 })))).toEqual([
      ['/requestBody/description', 'annotation', 'annotation'],
      ['/requestBody/x-y', 'annotation', 'annotation'],
    ]);
    expect(rows(doc(body({}, { other: 1 })), doc(body({})))).toEqual([
      ['/requestBody/other', 'annotation', 'annotation'],
    ]);
  });

  it('classifies media types and encodings', () => {
    expect(rows(doc(media({})), doc(media({ 'text/plain': {} })))).toEqual([
      ['/requestBody/content/text~1plain', 'media-type', 'non-breaking'],
    ]);
    expect(rows(doc(media({ 'text/plain': {} })), doc(media({})))).toEqual([
      ['/requestBody/content/text~1plain', 'media-type', 'breaking'],
    ]);
    expect(rows(doc(encoded()), doc(encoded({ a: { contentType: 'x' } })))).toEqual([
      ['/requestBody/content/multipart~1form-data/encoding', 'encoding', 'breaking'],
    ]);
    expect(rows(doc(encoded({ a: {} })), doc(encoded()))).toEqual([
      ['/requestBody/content/multipart~1form-data/encoding', 'encoding', 'non-breaking'],
    ]);
    expect(rows(doc(schemaless()), doc(schemaless({ type: 'string' })))).toEqual([
      ['/requestBody/content/application~1json/schema', 'schema-presence', 'breaking'],
    ]);
  });

  it('classifies responses, response headers and links', () => {
    expect(rows(doc(response({})), doc({ responses: { '200': { description: 'ok' } } }))).toEqual([
      ['/responses/default', 'response', 'non-breaking'],
    ]);
    expect(rows(doc(response({})), doc(response({ description: 'x' })))).toEqual([
      ['/responses/200/description', 'annotation', 'annotation'],
    ]);
    expect(rows(doc({ responses: { 'x-a': 1 } }), doc({ responses: { 'x-a': 2 } }))).toEqual([
      ['/responses/x-a', 'annotation', 'annotation'],
    ]);
    const [item] = endpoint(
      doc(response(jsonContent({ type: 'string', maxLength: 3 }))),
      doc(response(jsonContent({ type: 'string', maxLength: 2 }))),
    );
    expect(item?.changes[0]?.class).toBe('non-breaking');
    expect(item?.changes[0]?.context).toMatchObject({ direction: 'response', status: '200' });
    expect(rows(doc(response(headers({}))), doc(response(headers({ X: { schema: { type: 'string' } } }))))).toEqual([
      ['/responses/200/headers/X', 'response-header', 'non-breaking'],
    ]);
    expect(
      rows(
        doc(response(headers({ X: { schema: { type: 'string' }, style: 'simple' } }))),
        doc(
          response(
            headers({
              X: { schema: { type: 'string', enum: ['a'] }, required: true, explode: true, description: 'd' },
            }),
          ),
        ),
      ),
    ).toEqual([
      ['/responses/200/headers/X/description', 'annotation', 'annotation'],
      ['/responses/200/headers/X/explode', 'parameter-style', 'breaking'],
      ['/responses/200/headers/X/required', 'body-required', 'non-breaking'],
      ['/responses/200/headers/X/schema/enum', 'enum-keyword', 'non-breaking'],
      ['/responses/200/headers/X/style', 'parameter-style', 'annotation'],
    ]);
    const rate = (required?: boolean): JsonObject =>
      doc(response(headers({ X: { schema: { type: 'integer' }, ...(required === undefined ? {} : { required }) } })));
    expect(rows(rate(true), rate(false))).toEqual([['/responses/200/headers/X/required', 'body-required', 'breaking']]);
    expect(rows(rate(true), rate())).toEqual([['/responses/200/headers/X/required', 'body-required', 'breaking']]);
    expect(rows(rate(false), rate(true))).toEqual([
      ['/responses/200/headers/X/required', 'body-required', 'non-breaking'],
    ]);
    expect(rows(rate(false), rate())).toEqual([['/responses/200/headers/X/required', 'body-required', 'non-breaking']]);
    const styled = (extra: JsonObject): JsonObject =>
      doc(response(headers({ X: { schema: { type: 'string' }, ...extra } })));
    expect(rows(styled({}), styled({ explode: false }))).toEqual([
      ['/responses/200/headers/X/explode', 'parameter-style', 'annotation'],
    ]);
    expect(rows(styled({}), styled({ style: 'form' }))).toEqual([
      ['/responses/200/headers/X/style', 'parameter-style', 'breaking'],
    ]);
    const [header] = endpoint(
      doc(response(headers({ X: { schema: { type: 'string' } } }))),
      doc(response(headers({ X: { schema: { type: 'string', maxLength: 1 } } }))),
    );
    expect(header?.changes[0]?.context.direction).toBe('header');
    expect(rows(doc(response({ links: { a: { operationId: 'x' } } })), doc(response({})))).toEqual([
      ['/responses/200/links/a', 'link', 'breaking'],
    ]);
    expect(rows(doc(response(jsonContent({}))), doc(response({ content: {} })))).toEqual([
      ['/responses/200/content/application~1json', 'media-type', 'breaking'],
    ]);
  });

  it('classifies parameters', () => {
    const id = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };
    const limit = { name: 'limit', in: 'query', schema: { type: 'integer' } };
    expect(rows(doc(params([id])), doc(params([id, limit])))).toEqual([
      ['/parameters/[in=query,name=limit]', 'parameter', 'non-breaking'],
    ]);
    expect(rows(doc(params([id])), doc(params([id, { ...limit, required: true }])))).toEqual([
      ['/parameters/[in=query,name=limit]', 'parameter', 'breaking'],
    ]);
    expect(
      rows(doc(params([id])), doc(params([id, { ...limit, required: true, schema: { type: 'integer', default: 1 } }]))),
    ).toEqual([['/parameters/[in=query,name=limit]', 'parameter', 'non-breaking']]);
    expect(rows(doc(params([id, limit])), doc(params([id])))).toEqual([
      ['/parameters/[in=query,name=limit]', 'parameter', 'breaking'],
    ]);
    expect(rows(doc(params([id, limit])), doc(params([id, { ...limit, required: true }])))).toEqual([
      ['/parameters/[in=query,name=limit]/required', 'parameter-required', 'breaking'],
    ]);
    expect(
      rows(
        doc(params([id, limit])),
        doc(params([id, { ...limit, required: true, schema: { type: 'integer', default: 2 } }])),
      ),
    ).toEqual([
      ['/parameters/[in=query,name=limit]/required', 'parameter-required', 'non-breaking'],
      ['/parameters/[in=query,name=limit]/schema/default', 'default', 'non-breaking'],
    ]);
    const [renamed] = endpoint(doc(params([id])), doc(params([{ ...id, name: 'itemId', description: 'd' }])));
    expect(renamed?.changes.map((change) => [change.pointer, change.rule, change.context.direction])).toEqual([
      ['/parameters/[in=path,name=itemId]/name', 'parameter-name', 'parameter'],
      ['/parameters/[in=path,name=itemId]/description', 'annotation', 'parameter'],
    ]);
    expect(rows(doc(params([limit])), doc(params([{ ...limit, style: 'form' }])))).toEqual([
      ['/parameters/[in=query,name=limit]/style', 'parameter-style', 'annotation'],
    ]);
    expect(rows(doc(params([limit])), doc(params([{ ...limit, style: 'deepObject' }])))).toEqual([
      ['/parameters/[in=query,name=limit]/style', 'parameter-style', 'breaking'],
    ]);
    expect(
      rows(doc(params([{ ...limit, style: 'form' }])), doc(params([{ ...limit, style: 'spaceDelimited' }]))),
    ).toEqual([['/parameters/[in=query,name=limit]/style', 'parameter-style', 'breaking']]);
    const tags = { name: 'tags', in: 'query', schema: { type: 'array', items: { type: 'string' } } };
    const ids = {
      name: 'id',
      in: 'path',
      required: true,
      schema: { type: ['array', 'null'], items: { type: 'string' } },
    };
    expect(rows(doc(params([limit])), doc(params([{ ...limit, explode: false }])))).toEqual([
      ['/parameters/[in=query,name=limit]/explode', 'parameter-style', 'annotation'],
    ]);
    expect(rows(doc(params([tags])), doc(params([{ ...tags, explode: false }])))).toEqual([
      ['/parameters/[in=query,name=tags]/explode', 'parameter-style', 'breaking'],
    ]);
    expect(rows(doc(params([tags])), doc(params([{ ...tags, explode: true }])))).toEqual([
      ['/parameters/[in=query,name=tags]/explode', 'parameter-style', 'annotation'],
    ]);
    expect(rows(doc(params([{ ...tags, explode: false }])), doc(params([tags])))).toEqual([
      ['/parameters/[in=query,name=tags]/explode', 'parameter-style', 'breaking'],
    ]);
    expect(rows(doc(params([ids])), doc(params([{ ...ids, explode: false }])))).toEqual([
      ['/parameters/[in=path,name=id]/explode', 'parameter-style', 'annotation'],
    ]);
    expect(rows(doc(params([ids])), doc(params([{ ...ids, explode: true }])))).toEqual([
      ['/parameters/[in=path,name=id]/explode', 'parameter-style', 'breaking'],
    ]);
    expect(
      rows(doc(params([{ name: 'x', in: 'query' }])), doc(params([{ name: 'x', in: 'query', explode: false }]))),
    ).toEqual([['/parameters/[in=query,name=x]/explode', 'parameter-style', 'breaking']]);
    expect(rows(doc(params([id])), doc(params([{ ...id, style: 'form' }])))).toEqual([
      ['/parameters/[in=path,name=id]/style', 'parameter-style', 'breaking'],
    ]);
    expect(rows(doc(params([limit])), doc(params([{ ...limit, style: 'simple' }])))).toEqual([
      ['/parameters/[in=query,name=limit]/style', 'parameter-style', 'breaking'],
    ]);
    expect(rows(doc(params([tags])), doc(params([{ ...tags, explode: 'no' }])))).toEqual([
      ['/parameters/[in=query,name=tags]/explode', 'parameter-style', 'breaking'],
    ]);
    expect(rows(doc(params([{ ...tags, explode: true }])), doc(params([{ ...tags, explode: false }])))).toEqual([
      ['/parameters/[in=query,name=tags]/explode', 'parameter-style', 'breaking'],
    ]);
    expect(rows(doc(params([limit])), doc(params([{ ...limit, schema: { type: 'integer', maximum: 9 } }])))).toEqual([
      ['/parameters/[in=query,name=limit]/schema/maximum', 'numeric-bound', 'breaking'],
    ]);
    const content = { name: 'q', in: 'query', content: { 'application/json': { schema: { type: 'object' } } } };
    expect(
      rows(
        doc(params([content])),
        doc(params([{ ...content, content: { 'application/json': { schema: { type: 'string' } } } }])),
      ),
    ).toEqual([['/parameters/[in=query,name=q]/content/application~1json/schema/type', 'type-keyword', 'breaking']]);
    expect(rows(doc(params([limit])), doc(params([{ ...limit, allowReserved: true }])))).toEqual([
      ['/parameters/[in=query,name=limit]/allowReserved', 'parameter-style', 'non-breaking'],
    ]);
    const first = { name: 'a', in: 'path', required: true };
    expect(rows(doc(params([first, { name: 'b', in: 'path', required: true }])), doc(params([first])))).toEqual([
      ['/parameters/[in=path,name=b]', 'parameter', 'breaking'],
    ]);
    expect(rows(doc({ responses: {} }), doc(params([limit])))).toEqual([
      ['/parameters/[in=query,name=limit]', 'parameter', 'non-breaking'],
    ]);
    expect(rows(doc(params([{ ...limit, style: 'form' }])), doc(params([limit])))).toEqual([
      ['/parameters/[in=query,name=limit]/style', 'parameter-style', 'annotation'],
    ]);
    expect(rows(doc(params([limit])), doc(params([{ ...limit, style: 1 }])))).toEqual([
      ['/parameters/[in=query,name=limit]/style', 'parameter-style', 'breaking'],
    ]);
    expect(rows(doc(params(pathTwo('a', 'b'))), doc(params(pathTwo('c', 'd')))).map((row) => row[1])).toEqual([
      'parameter-name',
      'parameter-name',
    ]);
    const odd = { in: 1 };
    expect(rows(doc(params([odd])), doc(params([]))).map((row) => row[1])).toEqual(['parameter']);
  });

  it('classifies anonymous operations and malformed structures', () => {
    const [item] = endpoint(
      anonymousDoc({ summary: 'a', responses: {} }),
      anonymousDoc({ summary: 'b', security: [{ a: [] }], responses: {} }),
    );
    expect(item?.operationId).toBeUndefined();
    expect(item?.changes.map((change) => change.context)).toEqual([{ route: 'GET /x' }, { route: 'GET /x' }]);
    const sameRoute: JsonObject = {
      openapi: '3.1.0',
      info: { title: 't', version: '1' },
      paths: { '/items/{id}': { post: { responses: {} } } },
    };
    const [dropped] = endpoint(doc({ responses: {} }), sameRoute);
    expect(dropped?.operationId).toBe('postItem');
    const renamed = endpoint(anonymousDoc({ operationId: 'a', responses: {} }), anonymousDoc({ responses: {} }));
    expect(renamed[0]?.operationId).toBe('a');
    expect(rows(doc({ responses: 1 }), doc({ responses: 2 }))).toEqual([['/responses', 'uncovered', 'breaking']]);
  });

  it('classifies operation fields', () => {
    const base = doc({ summary: 'a', responses: {} });
    expect(rows(base, doc({ summary: 'b', tags: ['t'], 'x-a': 1, responses: {} }))).toEqual([
      ['/summary', 'annotation', 'annotation'],
      ['/tags', 'annotation', 'annotation'],
      ['/x-a', 'annotation', 'annotation'],
    ]);
    const renamed = patched(base, '/paths/~1items~1{id}/post', { operationId: 'other', summary: 'a', responses: {} });
    expect(rows(base, renamed)).toEqual([['/operationId', 'operation-id', 'annotation']]);
    expect(rows(base, doc({ summary: 'a', responses: {}, weird: 1 }))).toEqual([
      ['/weird', 'annotation', 'annotation'],
    ]);
  });

  it('classifies effective security', () => {
    const scheme = { components: { securitySchemes: { a: { type: 'http', scheme: 'bearer' } } } };
    const secured = (security: JsonObject[] | undefined): JsonObject =>
      doc({ responses: {}, ...(security ? { security } : {}) }, scheme);
    const same = (left: JsonObject[] | undefined, right: JsonObject[] | undefined) =>
      rows(secured(left), secured(right));
    expect(same([{ a: [] }], [{ a: [] }, { b: [] }])).toEqual([['/security', 'security', 'non-breaking']]);
    expect(same([{ a: [] }, { b: [] }], [{ a: [] }])).toEqual([['/security', 'security', 'breaking']]);
    expect(same([{ a: ['x', 'y'] }], [{ a: ['x'] }])).toEqual([['/security', 'security', 'non-breaking']]);
    expect(same([{ a: ['x'] }], [{ a: ['x', 'y'] }])).toEqual([['/security', 'security', 'breaking']]);
    expect(same([{ a: [] }], [{}])).toEqual([['/security', 'security', 'non-breaking']]);
    expect(same([{ a: [] }], [])).toEqual([['/security', 'security', 'non-breaking']]);
    expect(same(undefined, [{ a: [] }])).toEqual([['/security', 'security', 'breaking']]);
    expect(same([], [{ a: [] }])).toEqual([['/security', 'security', 'breaking']]);
    expect(same([{}], [{ a: [] }])).toEqual([['/security', 'security', 'breaking']]);
    expect(same([{ a: [] }, {}], [{ a: [] }])).toEqual([['/security', 'security', 'breaking']]);
    expect(same([{}], [{ a: [] }, {}])).toEqual([['/security', 'security', 'non-breaking']]);
    expect(same([{ a: [] }], undefined)).toEqual([['/security', 'security', 'non-breaking']]);
    expect(same([{ a: ['x'] }], [{ a: [] }])).toEqual([['/security', 'security', 'non-breaking']]);
    const malformed = doc({ responses: {}, security: ['odd'] }, scheme);
    expect(rows(secured([{ a: [] }]), malformed)).toEqual([['/security', 'security', 'breaking']]);
  });

  it('resolves a changed security scheme into every endpoint that requires it', () => {
    const [unnamed] = endpoint(
      anonymous({ type: 'http', scheme: 'basic' }),
      anonymous({ type: 'http', scheme: 'bearer' }),
    );
    expect(unnamed?.changes[0]?.context).toEqual({ route: 'GET /items' });
    const header = { type: 'apiKey', in: 'header', name: 'X-K' };
    expect(rows(schemed(header), schemed({ ...header, name: 'X-Api-Key' }))).toEqual([
      ['/components/securitySchemes/k/name', 'security-scheme', 'breaking'],
    ]);
    const [item] = endpoint(schemed(header), schemed({ ...header, name: 'X-Api-Key' }));
    expect(item).toMatchObject({ route: 'POST /items/{}', status: 'changed', class: 'breaking' });
    expect(item?.changes[0]?.context).toEqual({ endpoint: 'postItem', route: 'POST /items/{}' });
    expect(rows(schemed(header), schemed({ ...header, description: 'The key' }))).toEqual([]);
    expect(rows(schemed(header), schemed(header, { other: { type: 'http', scheme: 'basic' } }))).toEqual([]);
  });

  it('classifies callbacks with swapped sides', () => {
    const [item] = endpoint(doc(callback({ type: 'string' })), doc(callback({ type: 'string', maxLength: 1 })));
    expect(item?.changes.map((change) => [change.class, change.context.direction])).toEqual([
      ['non-breaking', 'callback'],
    ]);
    expect(rows(doc(callback({}, {})), doc(callback({}, { summary: 's', get: { responses: {} }, odd: 1 })))).toEqual([
      ['/callbacks/done/{$request.body#~1url}/get', 'operation', 'non-breaking'],
      ['/callbacks/done/{$request.body#~1url}/odd', 'annotation', 'annotation'],
      ['/callbacks/done/{$request.body#~1url}/summary', 'annotation', 'annotation'],
    ]);
    expect(rows(doc(callback({}, { get: { responses: {} } })), doc(callback({})))).toEqual([
      ['/callbacks/done/{$request.body#~1url}/get', 'operation', 'breaking'],
    ]);
    expect(rows(doc({ responses: {} }), doc(callback({})))).toEqual([['/callbacks/done', 'callback', 'non-breaking']]);
    const extra = patched(callback({}), '/callbacks/more', {});
    expect(rows(doc(callback({})), doc(extra))).toEqual([['/callbacks/more', 'callback', 'non-breaking']]);
    const optionalBody = callback({ type: 'string' });
    const post = '/callbacks/done/{$request.body#~1url}/post';
    const requiredBody = patched(optionalBody, `${post}/requestBody/required`, true);
    expect(rows(doc(requiredBody), doc(optionalBody))).toEqual([
      [`${post}/requestBody/required`, 'body-required', 'breaking'],
    ]);
    expect(rows(doc(optionalBody), doc(requiredBody))).toEqual([
      [`${post}/requestBody/required`, 'body-required', 'non-breaking'],
    ]);
    const plain = callback({});
    const withResponse = patched(plain, post, {
      requestBody: { content: { 'application/json': { schema: {} } } },
      responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'string' } } } } },
    });
    const withTighter = patched(withResponse, `${post}/responses`, {
      '200': { description: 'ok', content: { 'application/json': { schema: { type: 'string', maxLength: 1 } } } },
    });
    const [inner] = endpoint(doc(withResponse), doc(withTighter));
    expect(inner?.changes.map((change) => [change.class, change.context.direction])).toEqual([
      ['breaking', 'callback'],
    ]);
  });

  it('classifies webhooks with swapped sides, like callbacks (the provider writes the request)', () => {
    const base = pet(statusOf(['available', 'sold']), ['id', 'status']);
    const classes = (after: JsonObject) =>
      endpoint(webhook(base), webhook(after)).flatMap((item) =>
        item.changes.map((change) => [change.rule, change.class, change.context.direction]),
      );
    expect(classes(pet(statusOf(['available', 'sold', 'archived']), ['id', 'status']))).toEqual([
      ['enum-value', 'risky', 'callback'],
    ]);
    expect(classes(pet(statusOf(['available', 'sold']), ['id']))).toEqual([['required', 'risky', 'callback']]);
    expect(classes(pet(statusOf(['available', 'sold']), ['id', 'status', 'note']))).toEqual([
      ['required', 'non-breaking', 'callback'],
    ]);
    expect(classes(pet(statusOf(['available', 'sold']), ['id', 'status'], 9))).toEqual([
      ['max-bound', 'non-breaking', 'callback'],
    ]);
    const [answer] = endpoint(
      webhook(base, webhookReply({ type: 'string' })),
      webhook(base, webhookReply({ type: 'string', maxLength: 1 })),
    );
    expect(answer?.route).toBe('webhook POST petCreated');
    expect(answer?.changes.map((change) => [change.class, change.context.direction])).toEqual([
      ['breaking', 'callback'],
    ]);
  });

  it('classifies the orders source against itself and a tightened copy', () => {
    const source = ordersSource();
    expect(classifyEndpoints(buildModel(source), buildModel(source))).toEqual([]);
    const changed = patched(source, '/components/schemas/Money/properties/currency', {
      type: 'string',
      minLength: 3,
      maxLength: 4,
    });
    const result = classifyEndpoints(buildModel(source), buildModel(changed));
    expect(result.map((item) => [item.route, item.class])).toEqual([
      ['GET /orders', 'breaking'],
      ['GET /orders/{}', 'breaking'],
      ['POST /orders', 'breaking'],
    ]);
    expect(worstChange(result.flatMap((item) => item.changes))).toBe('breaking');
  });

  it('sees no change when a payload inherits a common base with placeholders, and a base change through it', () => {
    const flat = doc(
      body({
        type: 'object',
        properties: { id: { type: 'integer' }, name: { type: 'string', maxLength: 64 }, mode: { type: 'string' } },
      }),
    );
    const inherited = (maxLength: number): JsonObject =>
      doc(
        body({
          properties: { id: { type: 'integer' }, name: {}, mode: {} },
          allOf: [{ $ref: '#/components/schemas/Common' }],
        }),
        commonBase(maxLength),
      );
    expect(endpoint(flat, inherited(64))).toEqual([]);
    expect(rows(inherited(64), inherited(32))).toEqual([
      ['/requestBody/content/application~1json/schema/properties/name/maxLength', 'max-bound', 'breaking'],
    ]);
  });

  it('cycles-01: classifies the nested recursive request nodes of a projection over a recursive base', () => {
    const requestClasses = (after: JsonObject) =>
      endpoint(recursiveNodes(recursiveNode()), after)
        .flatMap((item) => item.changes)
        .filter((change) => change.context.direction === 'request')
        .map((change) => change.class);
    expect(requestClasses(recursiveNodes(recursiveNode({ required: ['name', 'kind'] })))).toContain('breaking');
    expect(requestClasses(recursiveNodes(recursiveNode({ maxProperties: 5 }), { maxProperties: 3 }))).toContain(
      'breaking',
    );
    expect(
      endpoint(
        recursiveNodes(recursiveNode({ maxProperties: 10 }), { maxProperties: 3 }),
        recursiveNodes(recursiveNode({ maxProperties: 5 }), { maxProperties: 3 }),
      )
        .flatMap((item) => item.changes)
        .filter((change) => change.context.direction === 'request')
        .map((change) => change.class),
    ).toContain('breaking');
  });

  it('cycles-02: pairs isomorphic cycles entered at different members structurally, so an annotation stays one', () => {
    expect(rows(isolatedPersons(cyclePerson()), isolatedPersons(cyclePerson({ description: 'doc only' })))).toEqual([
      ['/responses/200/content/application~1json/schema/description', 'annotation', 'annotation'],
    ]);
    const optional = cyclePerson({
      properties: {
        name: { type: 'string', maxLength: 40 },
        employer: { $ref: '#/components/schemas/GetPersonCompany' },
        nick: { type: 'string' },
      },
    });
    expect(rows(isolatedPersons(cyclePerson()), isolatedPersons(optional))).toEqual([
      ['/responses/200/content/application~1json/schema/properties/nick', 'property', 'non-breaking'],
    ]);
  });

  it('cycles-03: classifies a member added to a reference cycle by the property that reaches it', () => {
    const grown = growingTree({
      Node: growingNode({ leaf: { $ref: '#/components/schemas/Leaf' } }),
      Leaf: { type: 'object', properties: { parent: { $ref: '#/components/schemas/Node' } } },
    });
    expect(rows(growingTree({ Node: growingNode() }), grown)).toEqual([
      ['/responses/200/content/application~1json/schema/properties/leaf', 'property', 'non-breaking'],
    ]);
    expect(rows(grown, growingTree({ Node: growingNode() }))).toEqual([
      ['/responses/200/content/application~1json/schema/properties/leaf', 'property', 'non-breaking'],
    ]);
  });

  it('pairs cycle members through lists of different lengths and stops at a nested cycle table', () => {
    const schema = { $ref: '#/components/schemas/A' };
    const nestedCycles = (c: JsonObject, branches: JsonObject[]): JsonObject =>
      doc(
        { requestBody: { content: { 'application/json': { schema } } }, responses: {} },
        {
          components: {
            schemas: {
              A: {
                anyOf: [
                  {
                    type: 'object',
                    properties: { b: { $ref: '#/components/schemas/B' }, c: { $ref: '#/components/schemas/C' } },
                  },
                  ...branches,
                ],
              },
              B: { type: 'object', properties: { a: { $ref: '#/components/schemas/A' } } },
              C: { type: 'object', properties: { self: { $ref: '#/components/schemas/C' }, ...c } },
            },
          },
        },
      );
    const string = { type: 'string' };
    expect(rows(nestedCycles({}, [string]), nestedCycles({}, []))).toEqual([
      ['/requestBody/content/application~1json/schema/anyOf/1', 'composition-member', 'breaking'],
    ]);
    expect(rows(nestedCycles({ x: string }, []), nestedCycles({ x: { type: 'string', maxLength: 1 } }, []))).toEqual([
      [
        '/requestBody/content/application~1json/schema/anyOf/0/properties/c/properties/x/maxLength',
        'max-bound',
        'breaking',
      ],
    ]);
  });

  it('classifies recursive schemas member by member', () => {
    const tree = (extra: JsonObject): JsonObject =>
      doc(
        {
          requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Node' } } } },
          responses: {},
        },
        {
          components: {
            schemas: {
              Node: { type: 'object', properties: { next: { $ref: '#/components/schemas/Leaf' } } },
              Leaf: { type: 'object', properties: { up: { $ref: '#/components/schemas/Node' }, ...extra } },
            },
          },
        },
      );
    expect(endpoint(tree({}), tree({}))).toEqual([]);
    const result = rows(tree({}), tree({ name: { type: 'string', maxLength: 1 } }));
    expect(result).toEqual([
      ['/requestBody/content/application~1json/schema/properties/next/properties/name', 'property', 'non-breaking'],
    ]);
    const self = (extra: JsonObject): JsonObject =>
      doc(
        {
          requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/A' } } } },
          responses: {},
        },
        {
          components: {
            schemas: { A: { type: 'object', properties: { a: { $ref: '#/components/schemas/A' }, ...extra } } },
          },
        },
      );
    expect(rows(self({}), self({ b: { type: 'string' } }))).toEqual([
      ['/requestBody/content/application~1json/schema/properties/b', 'property', 'non-breaking'],
    ]);
    const three = doc(
      {
        requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/A' } } } },
        responses: {},
      },
      {
        components: {
          schemas: {
            A: { type: 'object', properties: { b: { $ref: '#/components/schemas/B' } } },
            B: { type: 'object', properties: { c: { $ref: '#/components/schemas/C' } } },
            C: { type: 'object', properties: { a: { $ref: '#/components/schemas/A' } } },
          },
        },
      },
    );
    expect(rows(self({}), three).map((row) => [row[0], row[2]])).toEqual([
      ['/requestBody/content/application~1json/schema/properties/a', 'risky'],
      ['/requestBody/content/application~1json/schema/properties/b', 'non-breaking'],
    ]);
    expect(rows(three, self({})).map((row) => row[1])).toEqual(['property', 'property']);
    const retarget = (x: string): JsonObject =>
      doc(
        {
          requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/A' } } } },
          responses: {},
        },
        {
          components: {
            schemas: {
              A: { type: 'object', properties: { x: { $ref: x }, y: { $ref: '#/components/schemas/B' } } },
              B: { type: 'object', properties: { z: { $ref: '#/components/schemas/A' } } },
            },
          },
        },
      );
    expect(rows(retarget('#/components/schemas/A'), retarget('#/components/schemas/B'))).toEqual([
      ['/requestBody/content/application~1json/schema/properties/x', 'cycle-member', 'breaking'],
    ]);
    const pairOf = (description: string): JsonObject =>
      doc(
        {
          requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/A' } } } },
          responses: {},
        },
        {
          components: {
            schemas: {
              A: { type: 'object', description, properties: { b: { $ref: '#/components/schemas/B' } } },
              B: { type: 'object', properties: { a: { $ref: '#/components/schemas/A' } } },
            },
          },
        },
      );
    for (const description of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'])
      expect(new Set(rows(pairOf('x'), pairOf(description)).map((row) => row[2]))).toEqual(
        new Set(description === 'x' ? [] : ['annotation']),
      );
    const nested = (extra: JsonObject): JsonObject =>
      doc(
        {
          requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/N' } } } },
          responses: {},
        },
        {
          components: {
            schemas: {
              N: {
                type: 'object',
                properties: { b: { $ref: '#/components/schemas/N/$defs/B' } },
                $defs: { B: { type: 'object', properties: { up: { $ref: '#/components/schemas/N' }, ...extra } } },
              },
            },
          },
        },
      );
    expect(rows(nested({}), nested({ name: { type: 'string' } })).map((row) => row[0])).toEqual([
      '/requestBody/content/application~1json/schema/properties/b/properties/name',
    ]);
    const cycleToPlain = rows(self({}), doc(body({ type: 'object' })));
    expect(cycleToPlain.map((row) => row[1])).toContain('property');
  });
});

const card = (description: string): JsonObject => ({
  type: 'object',
  properties: { method: { type: 'string' }, amount: { type: 'number', description } },
});
const bank: JsonObject = { type: 'object', properties: { method: { type: 'string' }, iban: { type: 'string' } } };
const payment = (mapping: JsonObject): JsonObject => ({
  oneOf: [{ $ref: '#/components/schemas/Card' }, { $ref: '#/components/schemas/Bank' }],
  discriminator: { propertyName: 'method', mapping },
});
const MAPPING = { card: '#/components/schemas/Card', bank: '#/components/schemas/Bank' };
const shop = (schemas: { card: JsonObject; mapping?: JsonObject }) =>
  doc(body({ $ref: '#/components/schemas/Payment' }), {
    components: {
      schemas: { Payment: payment(schemas.mapping ?? MAPPING), Card: schemas.card, Bank: bank },
    },
  });

const other = (description: string): JsonObject => ({ ...card(description), title: 'Other' });

const pets = (bark: string, mapping: JsonObject = { dog: '#/components/schemas/Dog' }): JsonObject =>
  doc(body({ $ref: '#/components/schemas/Pet' }), {
    components: {
      schemas: {
        Pet: {
          type: 'object',
          required: ['kind'],
          properties: { kind: { type: 'string' } },
          discriminator: { propertyName: 'kind', mapping },
        },
        Dog: {
          allOf: [
            { $ref: '#/components/schemas/Pet' },
            { type: 'object', properties: { bark: { type: 'string', description: bark } } },
          ],
        },
        Cat: { allOf: [{ $ref: '#/components/schemas/Pet' }, { type: 'object' }] },
      },
    },
  });
const changed = rows(pets('Loud'), pets('Very loud'));

describe('discriminator mappings', () => {
  it('classifies a change inside a mapped member at the member, not as a discriminator change', () => {
    const before = shop({ card: card('Amount') });
    expect(rows(before, shop({ card: card('The amount') }))).toEqual([
      [
        '/requestBody/content/application~1json/schema/oneOf/0/properties/amount/description',
        'annotation',
        'annotation',
      ],
    ]);
  });

  it('keeps a retargeted or removed mapping value and a renamed property breaking, an added discriminator not (asd)', () => {
    const before = shop({ card: card('Amount') });
    const at = '/requestBody/content/application~1json/schema/discriminator';
    const breaking = (after: JsonObject) => rows(before, after).filter((row) => row[2] === 'breaking');
    const retargeted = { card: '#/components/schemas/Bank', bank: '#/components/schemas/Bank' };
    expect(breaking(shop({ card: card('Amount'), mapping: retargeted }))).toEqual([
      [`${at}/mapping/card`, 'discriminator', 'breaking'],
    ]);
    const fewer = { card: '#/components/schemas/Card' };
    expect(breaking(shop({ card: card('Amount'), mapping: fewer }))).toEqual([
      [`${at}/mapping/bank`, 'discriminator', 'breaking'],
    ]);
    const named = patched(before, '/components/schemas/Payment/discriminator/propertyName', 'kind');
    expect(rows(before, named)).toEqual([[`${at}/propertyName`, 'discriminator', 'breaking']]);
    const oneOf = [{ $ref: '#/components/schemas/Card' }, { $ref: '#/components/schemas/Bank' }];
    const none = patched(before, '/components/schemas/Payment', { oneOf });
    expect(rows(before, none)).toEqual([[at, 'discriminator', 'non-breaking']]);
    expect(rows(none, before)).toEqual([[at, 'discriminator', 'non-breaking']]);
    const extended = patched(before, '/components/schemas/Payment/discriminator/x-note', 'n');
    expect(rows(before, extended)).toEqual([[`${at}/x-note`, 'annotation', 'annotation']]);
    const defaulted = patched(
      before,
      '/components/schemas/Payment/discriminator/defaultMapping',
      '#/components/schemas/Bank',
    );
    expect(rows(before, defaulted)).toEqual([[`${at}/defaultMapping`, 'discriminator', 'non-breaking']]);
  });

  it('classifies a change inside a mapped schema outside the composition by position, a retarget as a discriminator change', () => {
    const mapped = { ...MAPPING, other: '#/components/schemas/Other' };
    const withOther = (description: string, mapping: JsonObject = mapped): JsonObject =>
      patched(shop({ card: card('Amount'), mapping }), '/components/schemas/Other', other(description));
    const pointer = '/requestBody/content/application~1json/schema/discriminator/mapping/other';
    expect(rows(withOther('Amount'), withOther('The amount'))).toEqual([
      [`${pointer}/properties/amount/description`, 'annotation', 'annotation'],
    ]);
    const tightened = patched(withOther('Amount'), '/components/schemas/Other/properties/amount/maximum', 5);
    expect(rows(withOther('Amount'), tightened)).toEqual([
      [`${pointer}/properties/amount/maximum`, 'numeric-bound', 'breaking'],
    ]);
    const retargeted = withOther('Amount', { ...MAPPING, other: '#/components/schemas/Bank' });
    expect(rows(withOther('Amount'), retargeted).filter((row) => row[2] === 'breaking')).toEqual([
      [pointer, 'discriminator', 'breaking'],
    ]);
  });

  it('classifies a change inside a subtype of an allOf hierarchy by position (mapping into a reference cycle)', () => {
    expect(changed.map((row) => row.slice(1))).toEqual([['annotation', 'annotation']]);
    const both = { dog: '#/components/schemas/Dog', cat: '#/components/schemas/Cat' };
    expect(
      rows(pets('Loud', both), pets('Loud', { dog: '#/components/schemas/Cat', cat: '#/components/schemas/Dog' })).map(
        (row) => row[1],
      ),
    ).toContain('discriminator');
  });
});

/**
 * An acyclic reference DAG of `n` schemas as the `deep-allof` load profile builds it: `next` → i+1, `skip` → i+2, every
 * fifth schema `allOf` over i+3 with its own edges; schema `i` is the request and response body of `POST /n<i>`. The
 * number of reference paths from `N0` to the last schema grows like the Fibonacci numbers.
 */
const nodeRef = (target: number): JsonObject => ({ $ref: `#/components/schemas/N${target}` });
const defRef = (target: number): JsonObject => ({ $ref: `#/$defs/N${target}` });

/** `Order` references `Address` from two properties; `extra` goes on `Address`'s `zip`. */
const twoAddresses = (extra: JsonObject = {}): JsonObject =>
  doc(body({ $ref: '#/components/schemas/Order' }), {
    components: {
      schemas: {
        Address: { type: 'object', properties: { zip: { type: 'string', ...extra } } },
        Order: {
          type: 'object',
          properties: {
            billing: { $ref: '#/components/schemas/Address' },
            shipping: { $ref: '#/components/schemas/Address' },
          },
        },
      },
    },
  });

function dagDocument(n: number, last: JsonObject = {}): JsonObject {
  const edges = (i: number): JsonObject => ({
    ...(i + 1 < n ? { next: nodeRef(i + 1) } : {}),
    ...(i + 2 < n ? { skip: nodeRef(i + 2) } : {}),
  });
  const node = (i: number): JsonObject => {
    const own: JsonObject = { type: 'object', properties: { v: { type: 'string' }, ...edges(i) } };
    if (i === n - 1) return { ...own, properties: { v: { type: 'string' }, ...last } };
    return i % 5 === 4 && i + 3 < n ? { allOf: [nodeRef(i + 3), own] } : own;
  };
  const schemas = Object.fromEntries(Array.from({ length: n }, (_, i) => [`N${i}`, node(i)]));
  const paths = Object.fromEntries(
    Array.from({ length: n }, (_, i) => [
      `/n${i}`,
      {
        post: {
          operationId: `post${i}`,
          requestBody: { content: { 'application/json': { schema: nodeRef(i) } } },
          responses: { '200': { description: 'ok', content: { 'application/json': { schema: nodeRef(i) } } } },
        },
      },
    ]),
  );
  return { openapi: '3.1.0', info: { title: 't', version: '1' }, paths, components: { schemas } };
}

describe('shared schemas (tests-01, performance-007)', () => {
  it('reports a change of a schema shared through many reference paths once per position, not once per path', () => {
    const n = 60;
    const result = endpoint(dagDocument(n), dagDocument(n, { note: { type: 'string' } }));
    expect(result).toHaveLength(n);
    const first = result.find((item) => item.route === 'POST /n0');
    expect(first?.changes.map((change) => [change.context.direction, change.class, change.context.schemaPath])).toEqual(
      [
        ['request', 'non-breaking', expect.stringMatching(/\/properties\/note$/)],
        ['response', 'non-breaking', expect.stringMatching(/\/properties\/note$/)],
      ],
    );
    expect(result.every((item) => item.changes.length === 2)).toBe(true);
  });

  it('names the change by the first path the walk reaches the shared schema on', () => {
    expect(rows(twoAddresses(), twoAddresses({ maxLength: 5 }))).toEqual([
      [
        '/requestBody/content/application~1json/schema/properties/billing/properties/zip/maxLength',
        'max-bound',
        'breaking',
      ],
    ]);
  });

  it('classifies a raw schema with a deep fragment reference DAG in linear size', () => {
    const n = 60;
    const raw = (last: JsonObject): JsonObject => {
      const defs = Object.fromEntries(
        Array.from({ length: n }, (_, i) => [
          `N${i}`,
          i === n - 1
            ? { type: 'object', properties: last }
            : { type: 'object', properties: { next: defRef(i + 1), ...(i + 2 < n ? { skip: defRef(i + 2) } : {}) } },
        ]),
      );
      return { $defs: defs, ...defRef(0) };
    };
    const changes = classifySchemaChange(raw({}), raw({ note: { type: 'string' } }), 'response');
    expect(changes.map((change) => [change.rule, change.class])).toEqual([['property', 'non-breaking']]);
  });
});

describe('classifyDocument', () => {
  it('classifies root fields and security schemes', () => {
    const before = doc(
      { responses: {} },
      {
        servers: [{ url: 'a' }],
        security: [{ a: [] }],
        components: {
          securitySchemes: { a: { type: 'http', scheme: 'basic' }, b: { type: 'apiKey', in: 'header', name: 'k' } },
        },
      },
    );
    const after = doc(
      { responses: {} },
      {
        servers: [{ url: 'b' }],
        weird: 1,
        'x-a': 1,
        components: {
          securitySchemes: {
            a: { type: 'http', scheme: 'basic', description: 'd' },
            b: { type: 'apiKey', in: 'query', name: 'k' },
            c: { type: 'http', scheme: 'bearer' },
          },
        },
      },
    );
    expect(classifyDocument(buildModel(before), buildModel(after)).map((item) => [item.pointer, item.class])).toEqual([
      ['/security', 'annotation'],
      ['/servers', 'annotation'],
      ['/weird', 'breaking'],
      ['/x-a', 'annotation'],
      ['/components/securitySchemes/a/description', 'annotation'],
      ['/components/securitySchemes/b/in', 'breaking'],
      ['/components/securitySchemes/c', 'non-breaking'],
    ]);
    const odd = (value: string): JsonObject =>
      doc({ responses: {} }, { components: { securitySchemes: { a: value } } });
    expect(classifyDocument(buildModel(odd('x')), buildModel(odd('y'))).map((item) => item.class)).toEqual([
      'breaking',
    ]);
    expect(classifyDocument(buildModel(after), buildModel(before)).at(-1)).toMatchObject({
      pointer: '/components/securitySchemes/c',
      class: 'non-breaking',
      action: 'remove',
    });
  });
});

describe('fileVersionMove', () => {
  it('moves a model file by its worst position', () => {
    const before = { type: 'object', properties: { n: { type: 'integer' } } };
    const tighter = { type: 'object', properties: { n: { type: 'integer', maximum: 9 } } };
    const move = fileVersionMove({ role: 'model', before, after: tighter });
    expect([move.move, move.allowed, move.breaking.map((item) => item.context.direction)]).toEqual([
      'major',
      true,
      ['request'],
    ]);
    const documented = { ...before, description: 'd' };
    expect(fileVersionMove({ role: 'model', before, after: documented }).move).toBe('revision');
    expect(fileVersionMove({ role: 'model', before, after: before }).move).toBe('none');
    expect(fileVersionMove({ role: 'model', before, after: { ...before, 'x-aspec-schema': 'N' } }).move).toBe(
      'revision',
    );
    const optional = { type: 'object', properties: { n: { type: 'integer' }, m: { type: 'string' } } };
    expect(fileVersionMove({ role: 'model', before, after: optional }).move).toBe('revision');
  });

  it('moves a view by the positions of its users', () => {
    const before = { $ref: '../Base.yaml#/v1.0', properties: { n: { maximum: 9 } } };
    const after = { $ref: '../Base.yaml#/v1.0', properties: { n: { maximum: 5 } } };
    expect(fileVersionMove({ role: 'view', before, after, positions: ['response'] }).move).toBe('revision');
    expect(fileVersionMove({ role: 'view', before, after, positions: ['response', 'parameter'] }).move).toBe('major');
    expect(fileVersionMove({ role: 'view', before, after, positions: [] }).move).toBe('revision');
  });

  it('moves example files by revision and refuses breaking endpoint changes', () => {
    expect(fileVersionMove({ role: 'example', before: { a: { value: 1 } }, after: { a: { value: 2 } } }).move).toBe(
      'revision',
    );
    const a = doc({ responses: { '200': { description: 'ok' } } });
    const b = doc({ responses: {} });
    const [removed] = endpoint(a, b);
    expect(fileVersionMove({ role: 'endpoint', changes: removed })).toMatchObject({ move: 'major', allowed: false });
    const [added] = endpoint(b, a);
    expect(fileVersionMove({ role: 'endpoint', changes: added })).toMatchObject({ move: 'revision', allowed: true });
    expect(fileVersionMove({ role: 'endpoint', changes: undefined })).toMatchObject({ move: 'none', allowed: true });
  });
});
