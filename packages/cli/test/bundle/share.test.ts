import { expect, it } from 'vite-plus/test';
import { bundleTree, lookupSourceMap, verifyBundle, type BundleOptions } from '../../src/bundle/index.ts';
import { shareBundleSchemas } from '../../src/bundle/share.ts';
import { equalityGate } from '../../src/compare/index.ts';
import { getAtPointer, getObject, type Json, type JsonObject } from '../../src/util/index.ts';
import { CATALOG, endpoint, model } from '../support/bundleFixture.ts';
import { buildTree } from '../support/tree.ts';

const payload = `responses:
  '200':
    description: Amount output
    content:
      application/json:
        schema:
          type: object
          required: [amount]
          properties:
            amount:
              type: integer
              minimum: 1
`;

const options: BundleOptions = {
  sharing: 'shared',
  name: 'catalog',
  outputs: ['render', 'generator'],
  allof: 'merge',
  format: 'yaml',
  skipCheck: false,
  stampSource: false,
  stripExtensions: [],
};

const shape = '  type: object\n  properties:\n    name:\n      type: string\n';

it('factors both bundles, preserves named aliases and maps extracted payloads to their source', async () => {
  const tree = await buildTree({
    ...CATALOG,
    'api/items/listItems.yaml': endpoint('GET /items', payload),
    'api/items/createItem.yaml': endpoint('POST /items', payload),
    'schemas/A.yaml': model(shape),
    'schemas/B.yaml': model(shape),
  });
  const input = { tree, options };
  const shared = await bundleTree(input);
  const old = await bundleTree({ tree, options: { ...options, sharing: 'isolated' } });
  expect(shared.blocked).toBe(false);
  expect(await verifyBundle(input, shared)).toEqual([]);
  for (const output of shared.outputs) {
    const original = old.outputs.find((candidate) => candidate.kind === output.kind)?.document ?? {};
    const doc = output.document;
    const before = schemaNames(original);
    const added = schemaNames(doc).filter((name) => !before.includes(name));
    expect(added).toEqual(['AmountResponseView']);
    expect(
      equalityGate({ before: original, after: doc, mode: 'planned', planned: [{ type: 'inference', names: added }] })
        .equal,
    ).toBe(true);
    expect(getAtPointer(doc, '/components/schemas/B')).toEqual({ $ref: '#/components/schemas/A' });
    expect(
      lookupSourceMap(output.map, '/components/schemas/AmountResponseView/properties/amount/minimum'),
    ).toMatchObject({
      file: 'api/items/listItems.yaml',
      pointer: '/responses/200/content/application~1json/schema/properties/amount/minimum',
    });
  }
});

function schemaNames(doc: JsonObject): string[] {
  return Object.keys(getObject(getObject(doc, 'components') ?? {}, 'schemas') ?? {});
}

function responds(schema: Json): JsonObject {
  return { responses: { '200': { description: 'OK', content: { 'application/json': { schema } } } } };
}

const RESPONSE = '/responses/200/content/application~1json/schema';

it('shares repeated shapes of paths, webhooks and components and records where each extracted schema came from', () => {
  const amount = { type: 'object', properties: { value: { type: 'integer', minimum: 1 } } };
  const first = { type: 'object', properties: { a: { type: 'string' }, amount } };
  const second = { type: 'object', properties: { b: { type: 'boolean' }, amount } };
  const codes = { type: 'array', items: { type: 'string', minLength: 2 } };
  const document: JsonObject = {
    openapi: '3.1.0',
    paths: {
      '/a': { get: responds(first), post: responds(first) },
      '/b': { get: responds(second), put: responds(second), summary: 'B' },
      '/odd': 'not a path item',
    },
    webhooks: {
      one: { post: responds({ $ref: '#/components/schemas/One' }) },
      two: { post: responds({ $ref: '#/components/schemas/Two' }) },
    },
    components: {
      schemas: {
        One: { type: 'object', properties: { x: { type: 'string', format: 'date' }, codes } },
        Two: { type: 'object', properties: { y: { type: 'number' }, codes } },
      },
    },
  };
  const { extracted, document: shared } = shareBundleSchemas(document);
  expect([...extracted]).toEqual([
    ['BAmountResponseView', '/paths/~1b/get' + RESPONSE],
    ['AAmountResponseView', '/paths/~1a/get' + RESPONSE],
    // from an existing component, and from a schema extracted in an earlier round (mapped to that one's source)
    ['CodesView', '/components/schemas/One/properties/codes'],
    ['ValueView', '/paths/~1b/get' + RESPONSE + '/properties/amount'],
  ]);
  expect(getAtPointer(shared, '/paths/~1a/post' + RESPONSE)).toEqual({
    $ref: '#/components/schemas/AAmountResponseView',
  });
  expect(getAtPointer(shared, '/paths/~1b/summary')).toBe('B');
  expect(getAtPointer(shared, '/paths/~1odd')).toBe('not a path item');
  expect(getAtPointer(shared, '/components/schemas/Two/properties/codes')).toEqual({
    $ref: '#/components/schemas/CodesView',
  });
  expect(getAtPointer(shared, '/components/schemas/AAmountResponseView/properties/amount')).toEqual({
    $ref: '#/components/schemas/ValueView',
  });
});

it('leaves a document without repeated shapes and without components as it is', () => {
  const document: JsonObject = {
    openapi: '3.1.0',
    paths: { '/a': { get: responds({ type: 'object', properties: { v: { type: 'integer', minimum: 1 } } }) } },
  };
  expect(shareBundleSchemas(document)).toEqual({ extracted: new Map(), document });
});
