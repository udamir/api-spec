import { describe, expect, it } from 'vite-plus/test';
import type { Json } from '../../src/util/index.ts';
import {
  buildRootIndex,
  classifyFile,
  contentKind,
  isExampleMap,
  isSecurityScheme,
  isTypeSchema,
  rootIndexOf,
  rootKindOf,
  sameRootIndex,
  stripRootIndex,
  withRootIndex,
  type TreeFolder,
} from '../../src/layout/index.ts';

const model = (content: Json): Json => ({ 'v1.0': content, migrations: { 'v1.0': { tag: 'BASELINE' } } });
const classify = (path: string, folder: TreeFolder, value: Json) => classifyFile({ path, folder, value });

describe('content kinds', () => {
  it('recognizes schemes, example maps and types', () => {
    expect(isSecurityScheme({ type: 'http', scheme: 'bearer' })).toBe(true);
    expect(isSecurityScheme({ type: 'string' })).toBe(false);
    expect(isSecurityScheme('http')).toBe(false);
    expect(isExampleMap({ NotFound: { value: { code: 404 } }, Other: { id: 1 } })).toBe(true);
    expect(isExampleMap({})).toBe(false);
    expect(isExampleMap({ properties: { a: {} } })).toBe(false);
    expect(isExampleMap({ 'x-a': {} })).toBe(false);
    expect(isExampleMap({ a: 1 })).toBe(false);
    expect(isExampleMap([])).toBe(false);
    expect(isTypeSchema({ type: 'string', format: 'uuid' })).toBe(true);
    expect(isTypeSchema({ type: ['string', 'null'], maxLength: 3 })).toBe(true);
    expect(isTypeSchema({ enum: ['a', 'b'] })).toBe(true);
    expect(isTypeSchema({ oneOf: [{ const: 'a' }, { const: 'b', description: 'B' }] })).toBe(true);
    expect(isTypeSchema({ type: 'string', oneOf: [{ const: 'a' }] })).toBe(true);
    expect(isTypeSchema({ type: 'string', oneOf: [{ type: 'string' }] })).toBe(false);
    expect(isTypeSchema({ type: 'object' })).toBe(false);
    expect(isTypeSchema({ type: [] })).toBe(false);
    expect(isTypeSchema({ type: ['string', 1] })).toBe(false);
    expect(isTypeSchema({ description: 'nothing' })).toBe(false);
    expect(isTypeSchema({ type: 'string', $ref: './a.yaml' })).toBe(false);
    expect(isTypeSchema({ oneOf: [] })).toBe(false);
    expect(isTypeSchema(true)).toBe(false);
    expect(contentKind({ 'x-aspec-endpoint': 'GET /a' })).toBe('endpoint');
    expect(contentKind({ type: 'apiKey' })).toBe('security-scheme');
    expect(contentKind(model({ E: { value: 1 } }))).toBe('example-model');
    expect(contentKind({ 'v1.0': { E: { value: 1 } } })).toBe('example-model');
    expect(contentKind(model({ type: 'string' }))).toBe('schema-model');
    expect(contentKind(null)).toBe('schema-model');
    expect(rootKindOf('unknown')).toBe('plain');
    expect(rootKindOf('schema-model')).toBe('schema-model');
  });
});

describe('classifyFile', () => {
  it('classifies by content and applies the folder rules (RV-014)', () => {
    expect(classify('openapi.yaml', 'root', {})).toEqual({ kind: 'openapi' });
    expect(classify('api/a/x.yaml', 'api', { 'x-aspec-endpoint': 'GET /a' })).toEqual({ kind: 'endpoint' });
    expect(classify('api/a/_examples/x.yaml', 'api', { r: { E: {} } })).toEqual({ kind: 'endpoint-examples' });
    expect(classify('api/a/x.yaml', 'api', model({ type: 'string' }))).toEqual({
      kind: 'schema-model',
      problem: 'schema-in-api',
    });
    expect(classify('schemas/A.yaml', 'schemas', model({ type: 'object' }))).toEqual({ kind: 'schema-model' });
    expect(classify('schemas/A.yaml', 'schemas', model({ E: { value: 1 } }))).toEqual({
      kind: 'example-model',
      problem: 'example-in-schemas',
    });
    expect(classify('schemas/A.yaml', 'schemas', { type: 'oauth2' })).toEqual({
      kind: 'security-scheme',
      problem: 'scheme-in-schemas',
    });
    expect(classify('schemas/A.yaml', 'schemas', { 'x-aspec-endpoint': 'GET /a' })).toEqual({
      kind: 'endpoint',
      problem: 'endpoint-outside-api',
    });
    expect(classify('examples/E.yaml', 'examples', model({ E: { value: 1 } }))).toEqual({ kind: 'example-model' });
    expect(classify('examples/E.yaml', 'examples', model({ type: 'object' }))).toEqual({
      kind: 'schema-model',
      problem: 'not-example',
    });
    expect(classify('securitySchemes/S.yaml', 'securitySchemes', { type: 'http' })).toEqual({
      kind: 'security-scheme',
    });
    expect(classify('securitySchemes/S.yaml', 'securitySchemes', { type: 'object' })).toEqual({
      kind: 'schema-model',
      problem: 'not-scheme',
    });
    expect(classify('types/T.yaml', 'types', model({ enum: [1, 2] }))).toEqual({ kind: 'schema-model' });
    expect(classify('types/T.yaml', 'types', model({ type: 'object' }))).toEqual({
      kind: 'schema-model',
      problem: 'not-type',
    });
    expect(classify('types/T.yaml', 'types', { 'v1.0': { enum: [1] } })).toEqual({ kind: 'schema-model' });
    expect(classify('types/T.yaml', 'types', { type: 'http' })).toEqual({
      kind: 'security-scheme',
      problem: 'not-type',
    });
    expect(classify('types/T.md', 'types', null)).toEqual({ kind: 'unknown', problem: 'not-yaml' });
  });
});

describe('root index', () => {
  const endpoints = [
    { file: 'api/orders/listOrders.yaml', route: { kind: 'path', method: 'GET', path: '/orders' } },
    { file: 'api/orders/createOrder.yaml', route: { kind: 'path', method: 'POST', path: '/orders' } },
    { file: 'api/a b/x.yaml', route: { kind: 'path', method: 'GET', path: '/a b' } },
    { file: 'api/_webhooks/shipped.yaml', route: { kind: 'webhook', method: 'POST', name: 'shipped' } },
  ] as const;

  it('derives the index from endpoint files', () => {
    const index = buildRootIndex(endpoints);
    expect(index).toEqual({
      paths: {
        '/a b': { get: { $ref: 'api/a%20b/x.yaml' } },
        '/orders': { get: { $ref: 'api/orders/listOrders.yaml' }, post: { $ref: 'api/orders/createOrder.yaml' } },
      },
      webhooks: { shipped: { post: { $ref: 'api/_webhooks/shipped.yaml' } } },
    });
    expect(buildRootIndex([])).toEqual({});
    const root = withRootIndex({ openapi: '3.1.0', paths: { old: {} }, info: {} }, index);
    expect(Object.keys(root)).toEqual(['openapi', 'info', 'paths', 'webhooks']);
    expect(sameRootIndex(rootIndexOf(root), index)).toBe(true);
    expect(sameRootIndex(rootIndexOf({ paths: {} }), index)).toBe(false);
    expect(rootIndexOf('x')).toEqual({});
    expect(stripRootIndex(root)).toEqual({ openapi: '3.1.0', info: {} });
    expect(stripRootIndex('x')).toBe('x');
  });
});
