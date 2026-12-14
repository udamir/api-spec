import { expect, it } from 'vite-plus/test';
import { extractSharedViews } from '../../../src/init/plan/views.ts';
import { getAtPointer, type JsonObject } from '../../../src/util/index.ts';

const body = '/content/application~1json/schema';

function operation(operationId: string, schema: JsonObject) {
  return {
    operationId,
    content: {
      requestBody: { content: { 'application/json': { schema } } },
      responses: { '200': { content: { 'application/json': { schema } } } },
    },
  };
}

function payload(description: string, minimum: number): JsonObject {
  return {
    type: 'object',
    required: ['items'],
    properties: {
      items: {
        type: 'array',
        items: { type: 'object', properties: { amount: { type: 'integer', minimum, description } } },
      },
    },
  };
}

it('shares nested assertions between operations and keeps their documentation at each use', () => {
  const post = operation('create', payload('Submitted amount', 1));
  const get = operation('read', payload('Reported amount', 1));
  const { schemas, endpoints, added } = extractSharedViews({}, [post, get]);
  expect(added).toHaveLength(1);
  const name = added[0] ?? '';
  const pointer = '/properties/items/items/properties/amount';
  expect(getAtPointer(schemas[name] ?? null, pointer)).toEqual({ type: 'integer', minimum: 1 });
  for (const [index, endpoint] of endpoints.entries()) {
    const schema = getAtPointer(endpoint.content, '/requestBody' + body);
    expect(schema).toMatchObject({ $ref: '#/components/schemas/' + name });
    expect(getAtPointer(schema ?? null, pointer + '/description')).toBe(
      index === 0 ? 'Submitted amount' : 'Reported amount',
    );
  }
});

it('keeps duplicate positions in one operation inline and does not pool different assertions', () => {
  const create = operation('create', payload('Amount', 1));
  const read = operation('read', payload('Amount', 2));
  expect(extractSharedViews({}, [create, read])).toMatchObject({ added: [], endpoints: [create, read] });
});

it('uses an existing exact schema without creating another component', () => {
  const model = payload('Amount', 1);
  const create = operation('create', model);
  const read = operation('read', { $ref: '#/components/schemas/Amount' });
  const result = extractSharedViews({ Amount: model }, [create, read]);
  expect(result.added).toEqual([]);
  expect(result.schemas).toEqual({ Amount: model });
  expect(getAtPointer(result.endpoints[0]?.content ?? null, '/requestBody' + body)).toEqual({
    $ref: '#/components/schemas/Amount',
  });
});

it('retains the inline model name when replacing its assertions with a whole-schema reference', () => {
  const shape = payload('Amount', 1);
  const create = operation('create', { ...shape, 'x-aspec-schema': 'SubmittedAmount' });
  const read = operation('read', { $ref: '#/components/schemas/Amount' });
  const result = extractSharedViews({ Amount: shape }, [create, read]);
  expect(result.added).toEqual([]);
  expect(getAtPointer(result.endpoints[0]?.content ?? null, '/requestBody' + body)).toEqual({
    $ref: '#/components/schemas/Amount',
    'x-aspec-schema': 'SubmittedAmount',
  });
});

it('retains the names of duplicate scalar definitions as aliases to one constrained type', () => {
  const shape = { type: 'string', minLength: 1, maxLength: 64 };
  const endpoints = [operation('create', { $ref: '#/components/schemas/FirstName' })];
  const result = extractSharedViews({ FirstName: shape, SecondName: shape }, endpoints);
  expect(result.added).toEqual([]);
  expect(result.schemas).toEqual({ FirstName: shape, SecondName: { $ref: '#/components/schemas/FirstName' } });
});

it('does not pool inline discriminator alternatives or change their order', () => {
  const choice = {
    discriminator: { propertyName: 'kind' },
    oneOf: ['first', 'second'].map((kind) => ({ type: 'object', properties: { kind: { const: kind } } })),
  };
  const first = operation('create', choice);
  const second = operation('update', { ...choice, oneOf: choice.oneOf.toReversed() });
  const result = extractSharedViews({}, [first, second]);
  expect(result.added).toEqual([]);
  expect(result.endpoints).toEqual([first, second]);
});
