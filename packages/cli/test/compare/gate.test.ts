import { describe, expect, it } from 'vite-plus/test';
import { buildTree, ordersFiles, ordersSource } from '../support/tree.ts';
import { assemble } from '../../src/assemble/index.ts';
import { getAtPointer, type JsonObject } from '../../src/util/index.ts';
import { equalityGate, type PlannedChange } from '../../src/compare/index.ts';

const doc = (paths: JsonObject, extra: JsonObject = {}): JsonObject => ({
  openapi: '3.1.0',
  info: { title: 'T', version: '1' },
  paths,
  ...extra,
});
const ok = { description: 'ok' };

describe('equalityGate on the orders fixtures', () => {
  it('proves both trees describe the source API', async () => {
    for (const mode of ['shared', 'isolated'] as const) {
      const assembled = assemble(await buildTree(ordersFiles(mode)));
      const result = equalityGate({
        mode: 'preserve',
        before: ordersSource(),
        after: assembled.document,
        afterOrigins: assembled.origins,
      });
      expect(result, mode).toEqual({ equal: true, mode: 'preserve', differences: [], applied: [] });
    }
  });

  it('reports the first differing pointer on both sides, mapped to the tree file', async () => {
    const files = { ...ordersFiles('shared') };
    files['schemas/Money.yaml'] = (files['schemas/Money.yaml'] ?? '').replace('maxLength: 3', 'maxLength: 4');
    const assembled = assemble(await buildTree(files));
    const result = equalityGate({
      mode: 'preserve',
      before: ordersSource(),
      after: assembled.document,
      afterOrigins: assembled.origins,
    });
    expect(result.equal).toBe(false);
    expect(result.differences[0]).toMatchObject({
      kind: 'operation',
      key: 'GET /orders',
      before: { pointer: '/components/schemas/Money/properties/currency/maxLength' },
      after: {
        pointer: '/components/schemas/Money/properties/currency/maxLength',
        origin: {
          file: 'schemas/Money.yaml',
          pointer: '/v1.0/properties/currency/maxLength',
          range: { startLine: 14 },
        },
      },
    });
    expect(result.differences.map((difference) => difference.key)).toEqual([
      'GET /orders',
      'GET /orders/{}',
      'POST /orders',
    ]);
  });
});

function petSchemas(catKind: string): JsonObject {
  return {
    Pet: {
      oneOf: [{ $ref: '#/components/schemas/Cat' }],
      discriminator: { propertyName: 'kind', mapping: { [catKind]: '#/components/schemas/Cat' } },
    },
    Cat: { type: 'object', properties: { kind: { type: 'string' } } },
  };
}

function body(schema: JsonObject): JsonObject {
  return {
    '/p': { get: { responses: { '200': { description: 'ok', content: { 'application/json': { schema } } } } } },
  };
}

describe('equalityGate checks', () => {
  it('pushes path-level parameters and servers down and resolves components', () => {
    const before = doc(
      {
        '/a/{id}': {
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { $ref: '#/components/parameters/q' },
          ],
          servers: [{ url: 'https://s' }],
          get: {
            operationId: 'getA',
            parameters: [{ name: 'q', in: 'query', schema: { type: 'integer' } }],
            responses: { '200': { $ref: '#/components/responses/Ok', description: 'Fine' } },
          },
        },
      },
      { components: { parameters: { q: { name: 'q', in: 'query' } }, responses: { Ok: { description: 'ok' } } } },
    );
    const after = doc({
      '/a/{key}': {
        get: {
          operationId: 'getA',
          servers: [{ url: 'https://s' }],
          parameters: [
            { name: 'q', in: 'query', schema: { type: 'integer' } },
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Fine' } },
        },
      },
    });
    expect(equalityGate({ mode: 'preserve', before, after }).differences).toEqual([]);
  });

  it('finds added and missing operations, unused components, names, schemes and security', () => {
    const before = doc(
      { '/a': { get: { responses: { '200': ok } } } },
      {
        security: [{ key: [] }],
        components: {
          schemas: { Unused: { type: 'string' } },
          parameters: { p: { name: 'p', in: 'query' } },
          securitySchemes: { key: { type: 'apiKey', in: 'header', name: 'X' } },
        },
      },
    );
    const after = doc(
      { '/b': { get: { security: [], responses: { '200': ok } } } },
      {
        components: {
          schemas: { Other: { type: 'string' } },
          securitySchemes: { key: { type: 'apiKey', in: 'query', name: 'X' } },
        },
      },
    );
    const result = equalityGate({ mode: 'preserve', before, after });
    expect(
      result.differences.map((difference) => [difference.kind, difference.key, difference.detail ?? null]),
    ).toEqual([
      ['operation', 'GET /a', 'missing-after'],
      ['operation', 'GET /b', 'added-after'],
      ['root', 'root', null],
      ['scheme', 'key', null],
      ['unused', 'parameters/p', 'missing-after'],
      ['names', 'schemas', { missing: ['Unused'], extra: ['Other'] }],
      ['security', 'GET /a', { before: 'key[]', after: null }],
      ['security', 'GET /b', { before: null, after: '' }],
      ['security', 'root', { before: 'key[]', after: null }],
    ]);
  });

  it('compares discriminator value sets and reports $ref sibling conflicts on a difference', () => {
    const before = doc(body({ $ref: '#/components/schemas/Pet' }), { components: { schemas: petSchemas('cat') } });
    const after = doc(body({ $ref: '#/components/schemas/Pet' }), { components: { schemas: petSchemas('kitty') } });
    expect(equalityGate({ mode: 'preserve', before, after }).differences.map((difference) => difference.kind)).toEqual([
      'operation',
      'discriminator',
    ]);
    const pattern = (value: string, extra: JsonObject = {}): JsonObject =>
      doc(body({ $ref: '#/components/schemas/S', pattern: value }), {
        components: { schemas: { S: { type: 'string', pattern: '^a' }, ...extra } },
      });
    const conflict = equalityGate({
      mode: 'preserve',
      before: pattern('^b'),
      after: pattern('^c', { Extra: { type: 'string' } }),
    });
    expect(conflict.differences.map((difference) => [difference.kind, difference.key])).toEqual([
      ['operation', 'GET /p'],
      ['names', 'schemas'],
      ['ref-sibling-conflict', 'pattern'],
      ['ref-sibling-conflict', 'pattern'],
    ]);
  });
});

function response(media: string): JsonObject {
  return doc(
    {
      '/p': {
        get: {
          responses: {
            '200': {
              description: 'ok',
              content: { [media]: { schema: { $ref: '#/components/schemas/S', pattern: '^b' } } },
            },
          },
        },
      },
    },
    { components: { schemas: { S: { type: 'string', pattern: '^a' } } } },
  );
}

describe('planned changes', () => {
  const source = doc(
    {
      '/a/{id}': { get: { responses: { '200': { description: 'ok', links: { next: { operationId: 'old' } } } } } },
      '/b': { post: { operationId: 'old', security: [{ basic: [] }], responses: { '200': ok } } },
    },
    {
      security: [{ basic: [] }],
      components: {
        schemas: { Gone: { type: 'string' }, Kept: { type: 'string' } },
        securitySchemes: { basic: { type: 'http', scheme: 'basic' } },
        examples: { E: { value: 1 } },
      },
    },
  );

  it('applies document changes the model sees', () => {
    const after = doc(
      {
        '/a/{x}': {
          get: {
            operationId: 'getA',
            responses: { '200': { description: 'ok', links: { next: { operationId: 'new' } } } },
          },
        },
        '/b': {
          post: { operationId: 'new', security: [{ http: [] }], responses: { '200': { description: 'converted' } } },
        },
      },
      {
        security: [{ http: [] }],
        components: {
          schemas: { Kept: { type: 'string' }, New: { type: 'string' } },
          securitySchemes: { http: { type: 'http', scheme: 'basic' } },
        },
      },
    );
    const planned: PlannedChange[] = [
      { type: 'generated-operation-id', route: 'GET /a/{id}', operationId: 'getA' },
      { type: 'rename', kind: 'operation', from: 'old', to: 'new' },
      { type: 'rename', kind: 'scheme', from: 'basic', to: 'http' },
      { type: 'conversion', rule: 'C30-07', pointer: '/paths/~1b/post/responses/200/description', value: 'converted' },
      { type: 'removal', kind: 'examples', component: 'E' },
      { type: 'removal', kind: 'schemas', component: 'Gone' },
      { type: 'rename', kind: 'schema', from: 'Kept', to: 'Kept2' },
      { type: 'rename', kind: 'schema', from: 'Kept2', to: 'Kept' },
      { type: 'extraction', name: 'New', source: '/x' },
      { type: 'relocation', from: 'a.yaml', to: 'b.yaml' },
    ];
    const result = equalityGate({ mode: 'planned', before: source, after, planned });
    expect(result.differences).toEqual([]);
    expect(result.applied).toHaveLength(planned.length);
  });

  it('applies name changes and reports changes that do not apply', () => {
    const before = doc(
      {},
      { components: { schemas: { A: { type: 'string' }, B: { type: 'string' }, C: { type: 'string' } } } },
    );
    const after = doc(
      {},
      {
        components: {
          schemas: {
            A1: { type: 'string' },
            A2: { type: 'string' },
            P: { type: 'string' },
            I: { type: 'string' },
            D: { type: 'string' },
          },
        },
      },
    );
    const planned: PlannedChange[] = [
      { type: 'copy', component: 'A', copies: ['A1', 'A2'] },
      { type: 'demotion', component: 'B' },
      { type: 'rename', kind: 'schema', from: 'C', to: 'D' },
      { type: 'promotion', name: 'P', source: '/x' },
      { type: 'inference', names: ['I'] },
      { type: 'removal', kind: 'securitySchemes', component: 'S' },
      { type: 'demotion', component: 'Missing' },
      { type: 'copy', component: 'Missing', copies: [] },
      { type: 'rename', kind: 'schema', from: 'Missing', to: 'X' },
      { type: 'conversion', rule: 'C30-02', pointer: '/nope/x', value: 1 },
      { type: 'conversion', rule: 'C30-05', pointer: '', value: 1 },
      { type: 'conversion', rule: 'C30-05', pointer: '/info/title' },
      { type: 'generated-operation-id', route: 'GET /none', operationId: 'x' },
    ];
    const result = equalityGate({ mode: 'planned', before, after, planned });
    expect(
      result.differences.map((difference) => [
        difference.kind,
        difference.key,
        getAtPointer(difference.detail ?? null, '/problem'),
      ]),
    ).toEqual([
      ['planned-change', 'conversion', 'not-applicable'],
      ['planned-change', 'conversion', 'not-applicable'],
      ['planned-change', 'generated-operation-id', 'not-applicable'],
      ['planned-change', 'demotion', 'not-applicable'],
      ['planned-change', 'copy', 'not-applicable'],
      ['planned-change', 'rename', 'not-applicable'],
      ['root', 'root', undefined],
    ]);
  });

  it('refuses every planned change in preserve mode', () => {
    const result = equalityGate({
      mode: 'preserve',
      before: doc({}),
      after: doc({}),
      planned: [{ type: 'relocation', from: 'a', to: 'b' }],
    });
    expect(result).toMatchObject({
      equal: false,
      applied: [],
      differences: [{ kind: 'planned-change', key: 'relocation', detail: { problem: 'not-allowed' } }],
    });
  });

  it('names a $ref sibling conflict below a difference reported higher up', () => {
    const result = equalityGate({
      mode: 'preserve',
      before: response('application/json'),
      after: response('text/plain'),
    });
    expect(result.differences.map((difference) => difference.kind)).toEqual([
      'operation',
      'ref-sibling-conflict',
      'ref-sibling-conflict',
    ]);
  });

  it('tolerates documents without paths, operations or security lists', () => {
    const before = doc({}, { paths: 'nope' });
    expect(
      equalityGate({
        mode: 'planned',
        before,
        after: before,
        planned: [{ type: 'rename', kind: 'scheme', from: 'a', to: 'b' }],
      }).equal,
    ).toBe(true);
    const withSchemes = doc(
      { '/x': { get: 'nope', post: { security: ['nope', { other: [] }], responses: {} } }, '/y': 'nope' },
      { components: { securitySchemes: {} }, security: ['nope'] },
    );
    expect(
      equalityGate({
        mode: 'planned',
        before: withSchemes,
        after: withSchemes,
        planned: [{ type: 'rename', kind: 'scheme', from: 'a', to: 'b' }],
      }).equal,
    ).toBe(true);
  });
});
