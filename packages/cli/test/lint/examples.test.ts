import { describe, expect, it } from 'vite-plus/test';
import { json, object } from '../support/json.ts';
import { modelFile, withFiles } from '../support/lint.ts';
import { buildTree, ordersFiles } from '../support/tree.ts';
import { assemble } from '../../src/assemble/index.ts';
import { exampleUses, fieldsWithoutExample } from '../../src/lint/examples.ts';
import { wrongLayer } from '../../src/lint/layers.ts';

const shared = ordersFiles('shared');
const LIST = 'api/orders/listOrders.yaml';
const MONEY = {
  type: 'object',
  required: ['amount', 'currency'],
  properties: {
    amount: { type: 'number', minimum: 0 },
    currency: { type: 'string', minLength: 3, maxLength: 3 },
    scale: { type: 'integer' },
  },
};
const SCALE = { file: 'schemas/Money.yaml', pointer: '/v1.0/properties/scale' };
const NOTE = { file: 'schemas/Order.yaml', pointer: '/v1.0/properties/note' };

async function assembled(files: Readonly<Record<string, string | null>>) {
  return assemble(await buildTree(withFiles(shared, files)));
}

/** listOrders with a response example of one order whose total is `total`. */
function listWith(total: unknown): string {
  const text = shared[LIST] ?? '';
  const example = JSON.stringify({ items: [{ id: 'x', status: 'new', total }] });
  return text.replace(
    '              items:\n                $ref: ../../schemas/Order.yaml#/v1.0\n',
    `              items:\n                $ref: ../../schemas/Order.yaml#/v1.0\n        example: ${example}\n`,
  );
}

describe('example coverage of added fields (RV-011 field-without-example)', () => {
  it('reports a field whose object has examples, none showing it', async () => {
    const own = await assembled({ 'schemas/Money.yaml': modelFile({ ...MONEY, examples: [{ amount: 1 }] }) });
    expect(fieldsWithoutExample(own, [SCALE, NOTE])).toEqual([
      { ...SCALE, examples: ['/components/schemas/Money/examples/0'] },
    ]);
    const shown = await assembled({
      'schemas/Money.yaml': modelFile({ ...MONEY, examples: [{ amount: 1, scale: 2 }] }),
    });
    expect(fieldsWithoutExample(shown, [SCALE])).toEqual([]);
  });

  it('needs no example for an object no example covers', async () => {
    const none = await assembled({ 'schemas/Money.yaml': modelFile(MONEY) });
    expect(fieldsWithoutExample(none, [SCALE])).toEqual([]);
  });

  it('follows media type examples through references, arrays and properties', async () => {
    const money = modelFile(MONEY);
    const missing = await assembled({ 'schemas/Money.yaml': money, [LIST]: listWith({ amount: 1, currency: 'EUR' }) });
    const [field] = fieldsWithoutExample(missing, [SCALE]);
    expect(field?.examples).toEqual([
      '/paths/~1orders/get/responses/200/content/application~1json/example/items/0/total',
    ]);
    const shown = await assembled({ 'schemas/Money.yaml': money, [LIST]: listWith({ amount: 1, scale: 0 }) });
    expect(fieldsWithoutExample(shown, [SCALE])).toEqual([]);
  });

  it('walks compositions and named examples, and stops at dangling references and non-schema values', () => {
    const document = {
      openapi: '3.1.0',
      paths: {
        '/a': {
          get: {
            responses: {
              '200': {
                description: 'x',
                content: {
                  'text/plain': { example: 'no schema' },
                  'text/csv': 'not a media type object',
                  'application/json': {
                    schema: {
                      allOf: [
                        { $ref: '#/components/schemas/A' },
                        { $ref: '#/nowhere' },
                        { $ref: '#%' },
                        { $ref: '#abc' },
                        { $ref: '#/components/schemas/A' },
                      ],
                    },
                    examples: { one: { value: { a: [1] } }, two: { summary: 'no value' }, three: 'x' },
                  },
                },
              },
            },
          },
        },
      },
      components: {
        schemas: {
          A: { properties: { a: { type: 'array', items: { type: 'integer' } } }, $ref: 'other.yaml' },
          B: true,
        },
      },
    };
    const uses = exampleUses(document).map((use) => `${use.schema} ${use.at}`);
    expect(uses).toContain(
      '/components/schemas/A/properties/a/items /paths/~1a/get/responses/200/content/application~1json/examples/one/value/a/0',
    );
    expect(uses).toContain(
      '/paths/~1a/get/responses/200/content/application~1json/schema/allOf/1 /paths/~1a/get/responses/200/content/application~1json/examples/one/value',
    );
    expect(uses.filter((use) => use.startsWith('/components/schemas/A '))).toHaveLength(1);
    expect(uses.some((use) => use.includes('text~1plain'))).toBe(false);
    expect(exampleUses({ openapi: '3.1.0', components: { schemas: { B: { examples: 'x' } } } })).toEqual([]);
    const unlocated = {
      document: object(json(JSON.stringify(document))),
      origins: { lookup: () => undefined, entries: () => [] },
    };
    expect(fieldsWithoutExample(unlocated, [SCALE])).toEqual([]);
  });

  it('ends on recursive schemas', () => {
    const document = {
      openapi: '3.1.0',
      components: {
        schemas: { Node: { properties: { next: { $ref: '#/components/schemas/Node' } }, examples: [{ next: {} }] } },
      },
    };
    expect(exampleUses(document).map((use) => use.at)).toEqual([
      '/components/schemas/Node/examples/0',
      '/components/schemas/Node/examples/0/next',
      '/components/schemas/Node/examples/0/next',
    ]);
    let deep: Record<string, unknown> = {};
    for (let level = 0; level < 100; level += 1) deep = { next: deep };
    const nested = {
      ...document,
      components: { schemas: { Node: { ...document.components.schemas.Node, examples: [deep] } } },
    };
    expect(exampleUses(json(JSON.stringify(nested))).length).toBe(64);
  });
});

describe('the layer that owns a node (RV-012 wrong-layer)', () => {
  it('names the type file for a value constraint written next to a reference into types/', async () => {
    const order = (shared['schemas/Order.yaml'] ?? '').replace(
      '      $ref: ../types/OrderStatus.yaml#/v1.0\n',
      '      $ref: ../types/OrderStatus.yaml#/v1.0\n      maxLength: 3\n      description: The state\n',
    );
    const tree = await buildTree(withFiles(shared, { 'schemas/Order.yaml': order }));
    const at = (pointer: string) => wrongLayer(tree, { file: 'schemas/Order.yaml', pointer });
    expect(at('/v1.0/properties/status/maxLength')).toBe('types/OrderStatus.yaml');
    expect(at('/v1.0/properties/status/description')).toBeUndefined();
    expect(at('/v1.0/properties/status/x-note')).toBeUndefined();
    expect(at('/v1.0/properties/total/maxLength')).toBeUndefined();
    expect(at('/v1.0/properties/note/maxLength')).toBeUndefined();
    expect(at('/v1.0/properties/customer/properties/id/format')).toBeUndefined();
    expect(at('')).toBeUndefined();
    expect(wrongLayer(tree, { file: 'nope.yaml', pointer: '/a' })).toBeUndefined();
    expect(at('/v1.0/properties/bad/x')).toBeUndefined();
    expect(at('not a pointer')).toBeUndefined();
  });
});
