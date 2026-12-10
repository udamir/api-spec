import { describe, expect, it } from 'vite-plus/test';
import { applied, appliedOk, fileText, ordersBase } from '../support/migrate.ts';
import { endpointFile, modelFile } from '../support/lint.ts';
import { DEFAULT_LAYOUT } from '../../src/layout/index.ts';
import { applyGroups } from '../../src/migrate/engine.ts';
import type { ChangeGroup } from '../../src/migrate/types.ts';

const ORDER = 'schemas/Order.yaml';

async function failure(
  changes: readonly ChangeGroup[],
): Promise<{ rule: string; template: string; pointer?: string; actual?: unknown }> {
  const result = await applied(changes);
  if (result.ok) throw new Error('expected a failure');
  const first = result.findings[0];
  if (first === undefined) throw new Error('expected a finding');
  const pointer = first.location.pointer;
  return {
    rule: first.rule,
    template: first.message.template,
    ...(pointer === undefined ? {} : { pointer }),
    actual: first.actual,
  };
}

describe('applyGroups: file-level preconditions (RV-019)', () => {
  it('refuses to create an existing file, to copy or delete a missing one, and to change a missing file', async () => {
    expect(await failure([{ file: ORDER, new: true, content: {} }])).toMatchObject({
      rule: 'RV-019',
      template: 'file-exists',
      pointer: '/changes/0/new',
    });
    expect(await failure([{ file: 'schemas/X.yaml', new: true, from: 'schemas/None.yaml' }])).toMatchObject({
      template: 'file-missing',
      pointer: '/changes/0/from',
    });
    expect(await failure([{ file: 'schemas/None.yaml', delete: true }])).toMatchObject({
      template: 'file-missing',
      pointer: '/changes/0/delete',
    });
    expect(await failure([{ file: 'schemas/None.yaml', add: [{ path: '/a', value: 1 }] }])).toMatchObject({
      template: 'file-missing',
      pointer: '/changes/0/file',
    });
    expect(await failure([{ file: 'docs/readme.yaml', new: true, content: { a: 1 } }])).toMatchObject({
      rule: 'RV-012',
      template: 'unresolved',
    });
  });

  it('refuses a root rename onto an existing or malformed path', async () => {
    expect(await failure([{ file: ORDER, rename: [{ path: '', to: 'schemas/Money.yaml' }] }])).toMatchObject({
      template: 'file-exists',
      pointer: '/changes/0/rename/0/to',
    });
    expect(await failure([{ file: ORDER, rename: [{ path: '', to: '../Order.yaml' }] }])).toMatchObject({
      rule: 'RV-012',
      template: 'unresolved',
    });
  });

  it('refuses a root rename to a path outside the tree folders', async () => {
    for (const to of [
      'aspec.yaml',
      'openapi.yaml',
      'migrations.yaml',
      'migrations/LB-2.yaml',
      '.git/info/exclude',
      '.github/workflows/ci.yml',
      'README.yaml',
    ])
      expect(await failure([{ file: ORDER, rename: [{ path: '', to }] }]), to).toMatchObject({
        rule: 'RV-012',
        template: 'unresolved',
        pointer: '/changes/0/rename/0/to',
        actual: { file: ORDER, to },
      });
  });
});

describe('applyGroups: item preconditions and paths (RV-019, RV-012)', () => {
  it('reports the group, the item, the path and the value at the base', async () => {
    expect(await failure([{ file: ORDER, add: [{ path: '/properties/note', value: true }] }])).toMatchObject({
      rule: 'RV-019',
      template: 'exists',
      pointer: '/changes/0/add/0',
      actual: {
        file: ORDER,
        path: '/properties/note',
        base: { type: ['string', 'null'], examples: ['Leave at the door'] },
      },
    });
    expect(await failure([{ file: ORDER, update: [{ path: '/required/[=id]', value: 'status' }] }])).toMatchObject({
      rule: 'RV-019',
      template: 'exists',
      pointer: '/changes/0/update/0',
    });
    expect(await failure([{ file: ORDER, remove: [{ path: '/properties/none' }] }])).toMatchObject({
      template: 'missing',
      actual: { file: ORDER, path: '/properties/none' },
    });
    expect(
      await failure([{ file: ORDER, add: [{ path: '/properties/total/properties/amount/minimum', value: 1 }] }]),
    ).toMatchObject({ rule: 'RV-012', template: 'enters-ref' });
    expect(await failure([{ file: ORDER, update: [{ path: '/properties/id/$ref/x', value: 1 }] }])).toMatchObject({
      rule: 'RV-012',
      template: 'not-container',
    });
    expect(await failure([{ file: 'api/orders/listOrders.yaml', remove: [{ path: '/parameters/0' }] }])).toMatchObject({
      rule: 'RV-012',
      template: 'positional',
    });
    expect(await failure([{ file: ORDER, add: [{ path: '/required/[=x]', value: 'y' }] }])).toMatchObject({
      template: 'selector-mismatch',
    });
    expect(await failure([{ file: ORDER, rename: [{ path: '/required/[=id]', to: 'x' }] }])).toMatchObject({
      rule: 'RV-012',
      template: 'unresolved',
    });
    expect(await failure([{ file: ORDER, remove: [{ path: '' }] }])).toMatchObject({
      rule: 'RV-012',
      template: 'unresolved',
    });
    expect(await failure([{ file: ORDER, remove: [{ path: '/required/[' }] }])).toMatchObject({
      rule: 'RV-012',
      template: 'unresolved',
    });
  });

  it('reports an ambiguous selector and stops at the first failure of a group with several lists', async () => {
    const twice = endpointFile('GET /x', {
      parameters: [
        { in: 'query', name: 'a' },
        { in: 'query', name: 'a' },
      ],
    });
    const base = await ordersBase({ 'api/x/getX.yaml': twice });
    const result = await applied(
      [
        {
          file: 'api/x/getX.yaml',
          remove: [{ path: '/parameters/[in=query,name=a]' }],
          add: [{ path: '/summary', value: 's' }],
        },
      ],
      base,
    );
    expect(result.ok ? [] : result.findings.map((item) => item.message.template)).toEqual(['ambiguous']);
  });
});

describe('applyGroups: files', () => {
  it('moves a file with a root rename: its own references re-based, every reference to it re-pointed', async () => {
    const result = await appliedOk([
      { file: 'schemas/Money.yaml', rename: [{ path: '', to: 'schemas/money/Money.yaml' }] },
    ]);
    expect(result.files.has('schemas/Money.yaml')).toBe(false);
    expect(fileText(result, 'schemas/Order.yaml')).toContain('$ref: ./money/Money.yaml#/v1.1');
    expect(fileText(result, 'api/orders/createOrder.yaml')).toContain('../../schemas/money/Money.yaml#/v1.1');
    expect(fileText(result, 'schemas/money/Money.yaml')).toContain("- path: ''\n        to: schemas/money/Money.yaml");
  });

  it('keeps a self reference pointing at the moved file', async () => {
    const node = modelFile({ type: 'object', properties: { next: { $ref: './Node.yaml#/v1.0' } } });
    const base = await ordersBase({ 'schemas/Node.yaml': node });
    const result = await appliedOk(
      [{ file: 'schemas/Node.yaml', rename: [{ path: '', to: 'schemas/tree/Node.yaml' }] }],
      base,
    );
    expect(fileText(result, 'schemas/tree/Node.yaml')).toContain('$ref: ./Node.yaml#/v1.1');
  });

  it('moves an endpoint whose route changed to its placement, unless a file is there', async () => {
    const moved = await appliedOk([
      { file: 'api/orders/getOrder.yaml', update: [{ path: '/x-aspec-endpoint', value: 'GET /purchases/{orderId}' }] },
    ]);
    expect(moved.files.has('api/purchases/getOrder.yaml')).toBe(true);
    expect(moved.files.has('api/orders/getOrder.yaml')).toBe(false);
    expect(fileText(moved, 'openapi.yaml')).toContain('$ref: api/purchases/getOrder.yaml');
    const base = await ordersBase({ 'api/purchases/getOrder.yaml': endpointFile('GET /purchases', {}) });
    const blocked = await applied(
      [
        {
          file: 'api/orders/getOrder.yaml',
          update: [{ path: '/x-aspec-endpoint', value: 'GET /purchases/{orderId}' }],
        },
      ],
      base,
    );
    expect(blocked.ok ? [] : blocked.findings.map((item) => item.message.template)).toEqual(['file-exists']);
    const renamed = await appliedOk([
      {
        file: 'api/orders/getOrder.yaml',
        rename: [{ path: '', to: 'api/orders/byId.yaml' }],
        update: [{ path: '/x-aspec-endpoint', value: 'GET /purchases/{orderId}' }],
      },
    ]);
    expect(renamed.files.has('api/orders/byId.yaml')).toBe(true);
  });

  it('records updates without effect and the change that wrote each node', async () => {
    const base = await ordersBase();
    const migration = {
      migration: 'LB-1',
      tag: 'LB-1',
      title: 't',
      changes: [
        { file: ORDER, update: [{ path: '/type', value: 'object' }], add: [{ path: '/description', value: 'd' }] },
      ],
    };
    const result = applyGroups({ base: base.state, migration, file: 'migrations/LB-1.yaml', layout: DEFAULT_LAYOUT });
    expect(result.noEffect).toEqual([{ migration: 'LB-1', group: 0, list: 'update', index: 0 }]);
    expect(result.origins).toContainEqual({
      file: ORDER,
      pointer: '/description',
      change: { migration: 'LB-1', group: 0, list: 'add', index: 0 },
    });
    expect(result.groups.get(ORDER)).toEqual([0]);
  });

  it('deletes a file and copies one, dropping derived endpoint members from the copy', async () => {
    const result = await appliedOk([
      { file: 'schemas/Schedule.yaml', delete: true },
      {
        file: 'api/orders/listAll.yaml',
        new: true,
        from: 'api/orders/listOrders.yaml',
        update: [{ path: '/x-aspec-endpoint', value: 'GET /all' }],
      },
    ]);
    expect(result.files.has('schemas/Schedule.yaml')).toBe(false);
    expect(fileText(result, 'api/orders/listAll.yaml')).toContain('x-aspec-versions:\n  v1.0: LB-1\n');
  });
});
