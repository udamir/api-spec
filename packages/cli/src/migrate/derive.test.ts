import { describe, expect, it } from 'vite-plus/test';
import { appliedOk, fileText, ordersBase } from '../../test/support/migrate.ts';
import { endpointFile, modelFile, plainFile } from '../../test/support/lint.ts';
import { parseYaml } from '../yaml/index.ts';
import { getAtPointer, type Json } from '../util/index.ts';
import type { ExpectedOk } from './expected.ts';

const ORDER = 'schemas/Order.yaml';

function valueOf(expected: ExpectedOk, path: string, pointer = ''): Json | undefined {
  const parsed = parseYaml(fileText(expected, path));
  return parsed.ok ? getAtPointer(parsed.value, pointer) : undefined;
}

function rows(expected: ExpectedOk): Record<string, string> {
  return Object.fromEntries(
    expected.derived.versions.map((row) => [row.file, `${row.before ?? '-'} ${row.after ?? '-'} ${row.move}`]),
  );
}

describe('derive: versions and the cascade (AD §7)', () => {
  it('moves a type, the schemas that reference it and every endpoint that reaches them; a risky-only change is a revision (D1)', async () => {
    const result = await appliedOk([
      { file: 'types/OrderStatus.yaml', add: [{ path: '/enum/-', value: 'cancelled' }] },
    ]);
    expect(rows(result)).toEqual({
      'api/orders/createOrder.yaml': 'v1.0 v1.1 revision',
      'api/orders/getOrder.yaml': 'v1.0 v1.1 revision',
      'api/orders/listOrders.yaml': 'v1.0 v1.1 revision',
      [ORDER]: 'v1.0 v1.1 revision',
      'types/OrderStatus.yaml': 'v1.0 v1.1 revision',
    });
    expect(valueOf(result, ORDER, '/migrations/v1.1')).toEqual({
      tag: 'LB-1',
      file: ORDER,
      update: [{ path: '/properties/status/$ref', value: '../types/OrderStatus.yaml#/v1.1' }],
    });
    expect(valueOf(result, 'types/OrderStatus.yaml', '/migrations/v1.1')).toEqual({
      tag: 'LB-1',
      file: 'types/OrderStatus.yaml',
      add: [{ path: '/enum/-', value: 'cancelled' }],
    });
  });

  it('gives a pure file move a revision, never a major, and its referrers only their version fragment (AD §7.1)', async () => {
    const moved = 'schemas/common/Order.yaml';
    const result = await appliedOk([{ file: ORDER, rename: [{ path: '', to: moved }] }]);
    expect(rows(result)).toEqual({
      'api/orders/createOrder.yaml': 'v1.0 v1.1 revision',
      'api/orders/getOrder.yaml': 'v1.0 v1.1 revision',
      'api/orders/listOrders.yaml': 'v1.0 v1.1 revision',
      [moved]: 'v1.0 v1.1 revision',
    });
    expect(valueOf(result, moved, '/v1.1/properties/total/$ref')).toBe('../Money.yaml#/v1.0');
    const money = await appliedOk([
      { file: 'schemas/Money.yaml', rename: [{ path: '', to: 'schemas/common/Money.yaml' }] },
    ]);
    expect(rows(money)).toMatchObject({
      'schemas/common/Money.yaml': 'v1.0 v1.1 revision',
      [ORDER]: 'v1.0 v1.1 revision',
    });
  });

  it('gives an endpoint moved with unchanged content no version (MCD S-05)', async () => {
    const result = await appliedOk([
      { file: 'api/orders/listOrders.yaml', rename: [{ path: '', to: 'api/v1/orders/listOrders.yaml' }] },
    ]);
    expect(rows(result)).toEqual({});
    expect(valueOf(result, 'api/v1/orders/listOrders.yaml', '/x-aspec-versions')).toEqual({ 'v1.0': 'BASELINE' });
  });

  it('treats delete then new on one path as a replacement: the next version after the base, history kept (AD §7.3)', async () => {
    const result = await appliedOk([
      { file: 'schemas/Schedule.yaml', delete: true },
      {
        file: 'schemas/Schedule.yaml',
        new: true,
        content: { type: 'object', properties: { code: { type: 'string' } } },
      },
      { file: 'api/orders/getOrder.yaml', delete: true },
      {
        file: 'api/orders/getOrder.yaml',
        new: true,
        content: {
          'x-aspec-endpoint': 'GET /orders/{orderId}',
          summary: 'Replaced',
          responses: { '404': { description: 'no' } },
        },
      },
    ]);
    expect(rows(result)['schemas/Schedule.yaml']).toBe('v1.0 v2.0 major');
    expect(valueOf(result, 'schemas/Schedule.yaml', '/migrations/v1.0')).toBeDefined();
    expect(valueOf(result, 'schemas/Schedule.yaml', '/migrations/v2.0')).toMatchObject({
      tag: 'LB-1',
      add: [{ path: '/properties/code', value: { type: 'string' } }],
    });
    expect(valueOf(result, 'api/orders/getOrder.yaml', '/x-aspec-versions')).toEqual({
      'v1.0': 'BASELINE',
      'v1.1': 'LB-1',
    });
    expect(rows(result)['api/orders/getOrder.yaml']).toBe('v1.0 v1.1 revision');
    const fresh = { type: 'object', properties: { a: { type: 'string' } } };
    const again = await appliedOk([
      { file: 'schemas/Fresh.yaml', new: true, content: fresh },
      { file: 'schemas/Fresh.yaml', delete: true },
      { file: 'schemas/Fresh.yaml', new: true, content: fresh },
    ]);
    expect(rows(again)['schemas/Fresh.yaml']).toBe('- v1.0 new');
  });

  it('classifies a view in the positions its endpoints use it, through other model files too', async () => {
    const view = modelFile({ $ref: './Money.yaml#/v1.0', required: ['amount'] });
    const user = endpointFile('GET /prices', {
      responses: {
        '200': {
          description: 'ok',
          content: { 'application/json': { schema: { $ref: '../../schemas/Price.yaml#/v1.0' } } },
        },
      },
    });
    const wrapper = modelFile({ type: 'object', properties: { price: { $ref: './Price.yaml#/v1.0' } } });
    const asker = endpointFile('POST /quotes', {
      requestBody: { content: { 'application/json': { schema: { $ref: '../../schemas/Quote.yaml#/v1.0' } } } },
      responses: { '200': { description: 'ok' } },
    });
    const base = await ordersBase({
      'schemas/Price.yaml': view,
      'api/prices/getPrices.yaml': user,
      'schemas/Quote.yaml': wrapper,
      'api/quotes/postQuotes.yaml': asker,
    });
    const tightened = await appliedOk(
      [{ file: 'schemas/Price.yaml', add: [{ path: '/required/-', value: 'currency' }] }],
      base,
    );
    expect(rows(tightened)['schemas/Price.yaml']).toBe('v1.0 v2.0 major');
    const loosened = await appliedOk([{ file: 'schemas/Price.yaml', remove: [{ path: '/required/[=amount]' }] }], base);
    expect(rows(loosened)['schemas/Price.yaml']).toBe('v1.0 v2.0 major');
  });

  it('classifies a view nothing uses, and a view reached through a cycle of model files', async () => {
    const lone = modelFile({ $ref: './Money.yaml#/v1.0', description: 'Unused.' });
    const view = modelFile({
      $ref: './Money.yaml#/v1.0',
      properties: { back: { $ref: './Loop.yaml#/v1.0' } },
    });
    const loop = modelFile({
      type: 'object',
      properties: { view: { $ref: './Looped.yaml#/v1.0' }, self: { $ref: './Loop.yaml#/v1.0' } },
    });
    const asker = endpointFile('POST /loops', {
      requestBody: { content: { 'application/json': { schema: { $ref: '../../schemas/Loop.yaml#/v1.0' } } } },
      responses: { '200': { description: 'ok' } },
    });
    const base = await ordersBase({
      'schemas/Lone.yaml': lone,
      'schemas/Looped.yaml': view,
      'schemas/Loop.yaml': loop,
      'api/loops/postLoops.yaml': asker,
    });
    const result = await appliedOk(
      [
        { file: 'schemas/Lone.yaml', add: [{ path: '/required', value: ['amount'] }] },
        { file: 'schemas/Looped.yaml', add: [{ path: '/required', value: ['amount'] }] },
      ],
      base,
    );
    expect(rows(result)['schemas/Lone.yaml']).toBe('v1.0 v1.1 revision');
    // the request through the cycle makes the tightening breaking
    expect(rows(result)['schemas/Looped.yaml']).toBe('v1.0 v2.0 major');
  });

  it('moves an example file by a revision only', async () => {
    const examples = plainFile({
      'v1.0': { Missing: { summary: 'no', value: { code: 404 } } },
      migrations: { 'v1.0': { tag: 'BASELINE' } },
    });
    const base = await ordersBase({ 'examples/Error.yaml': examples });
    const result = await appliedOk(
      [{ file: 'examples/Error.yaml', update: [{ path: '/Missing/value/code', value: 410 }] }],
      base,
    );
    expect(rows(result)['examples/Error.yaml']).toBe('v1.0 v1.1 revision');
  });

  it('writes the diff as the entry when several groups change a file or the group does not replay', async () => {
    const result = await appliedOk([
      { file: ORDER, add: [{ path: '/properties/a', value: { type: 'string' } }] },
      { file: 'schemas/Money.yaml', update: [{ path: '/properties/currency/minLength', value: 2 }] },
      { file: ORDER, update: [{ path: '/properties/a/type', value: 'integer' }] },
    ]);
    expect(valueOf(result, ORDER, '/migrations/v1.1')).toMatchObject({
      add: [{ path: '/properties/a', value: { type: 'integer' } }],
    });
    const nested = await appliedOk([
      {
        file: ORDER,
        update: [{ path: '/properties/customer', value: { type: 'object' } }],
        add: [{ path: '/properties/customer/title', value: 'Buyer' }],
      },
    ]);
    expect(valueOf(nested, ORDER, '/migrations/v2.0')).toMatchObject({
      tag: 'LB-1',
      file: ORDER,
      remove: [{ path: '/properties/customer/x-aspec-schema' }, {}, {}, {}],
      add: [{ path: '/properties/customer/title', value: 'Buyer' }],
    });
  });

  it('starts new model files at v1.0 with a new entry, copies with from', async () => {
    const result = await appliedOk([
      { file: 'schemas/Fresh.yaml', new: true, content: { type: 'string' } },
      { file: 'schemas/OrderCopy.yaml', new: true, from: ORDER },
    ]);
    expect(valueOf(result, 'schemas/Fresh.yaml', '/migrations')).toEqual({
      'v1.0': { tag: 'LB-1', file: 'schemas/Fresh.yaml', new: true },
    });
    expect(valueOf(result, 'schemas/OrderCopy.yaml', '/migrations/v1.0')).toEqual({
      tag: 'LB-1',
      file: 'schemas/OrderCopy.yaml',
      new: true,
      from: ORDER,
    });
    expect(rows(result)['schemas/Fresh.yaml']).toBe('- v1.0 new');
  });

  it('links a next endpoint version created with content to its deprecated predecessor (MCD S-04)', async () => {
    const v1 = endpointFile('POST /api/v1/orders', { responses: { '201': { description: 'ok' } } });
    const base = await ordersBase({ 'api/orders/createThing.yaml': v1 });
    const content = { 'x-aspec-endpoint': 'POST /api/v2/orders', responses: { '201': { description: 'ok' } } };
    const result = await appliedOk(
      [
        { file: 'api/orders/createThingV2.yaml', new: true, content },
        { file: 'api/orders/createThing.yaml', add: [{ path: '/deprecated', value: true }] },
        {
          file: 'api/orders/other.yaml',
          new: true,
          content: { ...content, 'x-aspec-endpoint': 'POST /api/v3/orders' },
        },
        { file: 'api/orders/plain.yaml', new: true, content: { ...content, 'x-aspec-endpoint': 'POST /things' } },
        { file: 'api/orders/odd.yaml', new: true, content: { ...content, 'x-aspec-endpoint': 'nonsense' } },
        { file: 'schemas/Fresh.yaml', new: true, content: { type: 'string' } },
      ],
      base,
    );
    expect(valueOf(result, 'api/orders/createThing.yaml', '/x-aspec-superseded-by')).toBe('createThingV2');
    expect(valueOf(result, 'api/orders/createThingV2.yaml', '/x-aspec-supersedes')).toBe('createThing');
    expect(fileText(result, 'api/orders/other.yaml')).not.toContain('x-aspec-supersedes');
    expect(fileText(result, 'api/orders/plain.yaml')).not.toContain('x-aspec-supersedes');
    const undeprecated = await appliedOk([{ file: 'api/orders/createThingV2.yaml', new: true, content }], base);
    expect(fileText(undeprecated, 'api/orders/createThingV2.yaml')).not.toContain('x-aspec-supersedes');
  });

  it('drops supersede links that name a missing endpoint and leaves unchanged endpoints alone', async () => {
    const linked = endpointFile('GET /old', {
      'x-aspec-superseded-by': 'gone',
      deprecated: true,
      responses: { '200': { description: 'ok' } },
    });
    const base = await ordersBase({ 'api/old/getOld.yaml': linked });
    const result = await appliedOk(
      [{ file: 'schemas/Schedule.yaml', update: [{ path: '/properties/endTs/type', value: 'integer' }] }],
      base,
    );
    expect(fileText(result, 'api/old/getOld.yaml')).not.toContain('x-aspec-superseded-by');
    expect(fileText(result, 'api/old/getOld.yaml')).toContain('v1.1: LB-1');
    expect(fileText(result, 'api/orders/getOrder.yaml')).toBe(
      new TextDecoder().decode(base.files.get('api/orders/getOrder.yaml')),
    );
  });

  it('keeps the bytes of an endpoint the migration does not reach (its version list stays where it is)', async () => {
    // regression: the version list was moved to the end of every endpoint, so every endpoint compared as changed and
    // was written again in canonical form (comments lost, every endpoint re-serialized on every apply)
    const listOrders = fileText(await appliedOk([]), 'api/orders/listOrders.yaml').replace(
      'summary:',
      '# kept by apply\nsummary:',
    );
    const base = await ordersBase({ 'api/orders/listOrders.yaml': listOrders });
    const result = await appliedOk([{ file: 'schemas/Schedule.yaml', add: [{ path: '/title', value: 'S' }] }], base);
    expect(result.changed).toEqual(['migrations.yaml', 'schemas/Schedule.yaml']);
    expect(fileText(result, 'api/orders/listOrders.yaml')).toBe(listOrders);
  });

  it('leaves a root without an object value and keeps an index that is current', async () => {
    const base = await ordersBase({ 'openapi.yaml': '# Generated by aspec\n- just a list\n' });
    const result = await appliedOk([{ file: 'schemas/Schedule.yaml', remove: [{ path: '/properties/endTs' }] }], base);
    expect(fileText(result, 'openapi.yaml')).toBe('# Generated by aspec\n- just a list\n');
  });
});
