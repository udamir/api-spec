/**
 * The replay table on in-memory trees: the orders base, a target made by applying target migrations to it,
 * and a feature migration replayed on the target. Every case R1–R5 and K1–K3 of the table, for every list, file-level
 * changes, path rewriting through key renames, file renames and endpoint moves, ids and attribution.
 */
import { describe, expect, it } from 'vite-plus/test';
import { ordersBase } from '../support/migrate.ts';
import { DEFAULT_LAYOUT } from '../../src/layout/index.ts';
import {
  applyToBase,
  baseOfStore,
  storeOfFiles,
  type BaseTree,
  type ChangeGroup,
  type Migration,
} from '../../src/migrate/index.ts';
import { targetEvents, type TargetMigration } from '../../src/change/events.ts';
import { conflictId } from '../../src/change/ids.ts';
import { replayMigration } from '../../src/change/replay.ts';
import type { Replayed, TargetEvent } from '../../src/change/types.ts';

interface Sides {
  readonly base: BaseTree;
  readonly target: BaseTree;
  readonly events: readonly TargetEvent[];
}

function migrationOf(tag: string, changes: readonly ChangeGroup[]): Migration {
  return { migration: tag, tag, title: tag, base: 'base', changes };
}

/** The orders base and the target after the given target migrations (`TG-1`, `TG-2`, …). */
async function sides(target: readonly (readonly ChangeGroup[])[], extra: Record<string, string> = {}): Promise<Sides> {
  const base = await ordersBase(extra);
  let tree = base;
  const migrations: TargetMigration[] = [];
  for (const [index, changes] of target.entries()) {
    const tag = `TG-${index + 1}`;
    const migration = migrationOf(tag, changes);
    const result = applyToBase({ base: tree, migration, file: `migrations/${tag}.yaml`, layout: DEFAULT_LAYOUT });
    if (!result.ok) throw new Error(`target ${tag}: ${JSON.stringify(result.findings.map((item) => item.actual))}`);
    tree = await baseOfStore(storeOfFiles(result.files), DEFAULT_LAYOUT, tag);
    migrations.push({ tag, migration });
  }
  return { base, target: tree, events: targetEvents(migrations, DEFAULT_LAYOUT) };
}

async function replay(
  feature: readonly ChangeGroup[],
  target: readonly (readonly ChangeGroup[])[],
  extra: Record<string, string> = {},
): Promise<Replayed> {
  const at = await sides(target, extra);
  const migration = migrationOf('FE-1', feature);
  const base = applyToBase({ base: at.base, migration, file: 'migrations/FE-1.yaml', layout: DEFAULT_LAYOUT });
  if (!base.ok) throw new Error(`feature: ${JSON.stringify(base.findings.map((item) => item.actual))}`);
  return replayMigration({ migration, base: at.base, target: at.target, events: at.events, layout: DEFAULT_LAYOUT });
}

const ORDER = 'schemas/Order.yaml';
const MONEY = 'schemas/Money.yaml';
const STATUS = 'types/OrderStatus.yaml';
const SCHEDULE = 'schemas/Schedule.yaml';
const GET = 'api/orders/getOrder.yaml';
const NOTE = '/properties/note';

/** A next version of `GET /orders/{orderId}` copied from it. */
function copy(file: string): ChangeGroup {
  return {
    file,
    new: true,
    from: GET,
    update: [{ path: '/x-aspec-endpoint', value: 'GET /v2/orders/{orderId}' }],
    add: [{ path: '/description', value: 'Version 2' }],
  };
}

function cases(result: Replayed): string[] {
  return result.notes.map((note) => `${note.case} ${note.list} ${note.file} ${note.path}`);
}

function kinds(result: Replayed): string[] {
  return result.conflicts.map((block) => `${block.kind} ${block.change.list} ${block.file} ${block.path}`);
}

describe('replay: changes that need no person', () => {
  it('R1 applies a change on a file the target did not touch, unchanged', async () => {
    const feature = [{ file: STATUS, add: [{ path: '/description', value: 'Status' }] }];
    const result = await replay(feature, [[{ file: MONEY, add: [{ path: '/description', value: 'Amount' }] }]]);
    expect(result.migration.changes).toEqual(feature);
    expect(result.conflicts).toEqual([]);
    expect(result.migration.conflict).toBeUndefined();
    expect(cases(result)).toEqual(['R1 add types/OrderStatus.yaml /description']);
  });

  it('R4 applies independent changes to one element the target also changed', async () => {
    const feature = [
      { file: ORDER, add: [{ path: `${NOTE}/description`, value: 'Note' }] },
      { file: ORDER, update: [{ path: `${NOTE}/examples`, value: ['Ring twice'] }] },
      { file: ORDER, remove: [{ path: '/properties/customer/properties/email' }] },
    ];
    const target = [{ file: ORDER, add: [{ path: '/properties/trackingNumber', value: { type: 'string' } }] }];
    const result = await replay(feature, [target]);
    expect(result.migration.changes).toEqual(feature);
    expect(cases(result)).toEqual([
      `R4 add ${ORDER} ${NOTE}/description`,
      `R4 update ${ORDER} ${NOTE}/examples`,
      `R4 remove ${ORDER} /properties/customer/properties/email`,
    ]);
  });

  it('R2 follows a key rename of the target, into later renames too', async () => {
    const feature = [
      { file: SCHEDULE, update: [{ path: '/properties/startTs/type', value: 'integer' }] },
      { file: SCHEDULE, rename: [{ path: '/properties/endTs', to: 'finish' }] },
    ];
    const target = [
      [{ file: SCHEDULE, rename: [{ path: '/properties/startTs', to: 'startsAt' }] }],
      [{ file: SCHEDULE, rename: [{ path: '/properties/startsAt', to: 'begin' }] }],
    ];
    const result = await replay(feature, target);
    expect(result.migration.changes).toEqual([
      { file: SCHEDULE, update: [{ path: '/properties/begin/type', value: 'integer' }] },
      { file: SCHEDULE, rename: [{ path: '/properties/endTs', to: 'finish' }] },
    ]);
    expect(result.notes[0]).toEqual({
      case: 'R2',
      file: SCHEDULE,
      path: '/properties/begin/type',
      list: 'update',
      from: { file: SCHEDULE, path: '/properties/startTs/type' },
      targetMigration: 'TG-2',
    });
  });

  it('R2 follows a file rename and an endpoint move, re-pointing references in values', async () => {
    const feature: ChangeGroup[] = [
      { file: SCHEDULE, add: [{ path: '/description', value: 'When' }] },
      {
        file: GET,
        add: [
          { path: '/description', value: 'One order' },
          {
            path: '/responses/418',
            value: {
              description: 'Teapot',
              content: { 'application/json': { schema: { $ref: '../../schemas/Schedule.yaml' } } },
            },
          },
        ],
      },
    ];
    const target = [
      [{ file: SCHEDULE, rename: [{ path: '', to: 'schemas/plans/Schedule.yaml' }] }],
      [{ file: GET, update: [{ path: '/x-aspec-endpoint', value: 'GET /orders/v2/{orderId}' }] }],
    ];
    const result = await replay(feature, target);
    expect(result.conflicts).toEqual([]);
    expect(result.migration.changes.map((group) => group.file)).toEqual([
      'schemas/plans/Schedule.yaml',
      'api/orders/v2/getOrder.yaml',
    ]);
    expect(JSON.stringify(result.migration.changes[1])).toContain('../../../schemas/plans/Schedule.yaml');
    expect(cases(result)).toEqual([
      'R2 add schemas/plans/Schedule.yaml /description',
      'R2 add api/orders/v2/getOrder.yaml /description',
      'R2 add api/orders/v2/getOrder.yaml /responses/418',
    ]);
  });

  it('R3 drops changes the target already made, in every list and at file level', async () => {
    const same: ChangeGroup[] = [
      { file: MONEY, add: [{ path: '/description', value: 'Amount' }] },
      { file: MONEY, update: [{ path: '/properties/amount/minimum', value: 1 }] },
      { file: MONEY, remove: [{ path: '/properties/currency/maxLength' }] },
      { file: SCHEDULE, rename: [{ path: '/properties/endTs', to: 'endsAt' }] },
      { file: ORDER, add: [{ path: '/required/-', value: 'note' }] },
      { file: 'schemas/Extra.yaml', new: true, content: { type: 'string' } },
      { file: 'types/OrderId.yaml', delete: true },
      { file: STATUS, rename: [{ path: '', to: 'types/Status.yaml' }] },
    ];
    const target: ChangeGroup[] = [
      {
        file: 'api/orders/getOrder.yaml',
        update: [{ path: '/parameters/[in=path,name=orderId]/schema', value: { type: 'string' } }],
      },
      {
        file: 'api/orders/createOrder.yaml',
        remove: [
          { path: '/requestBody/content/application~1json/schema/properties/total' },
          { path: '/requestBody/content/application~1json/schema/required' },
        ],
      },
      ...same,
    ];
    const result = await replay(same, [target]);
    expect(result.migration.changes).toEqual([]);
    expect(result.conflicts).toEqual([]);
    expect(cases(result)).toEqual([
      `R3 add ${MONEY} /description`,
      `R3 update ${MONEY} /properties/amount/minimum`,
      `R3 remove ${MONEY} /properties/currency/maxLength`,
      `R3 rename ${SCHEDULE} /properties/endsAt`,
      `R3 add ${ORDER} /required/-`,
      'R3 new schemas/Extra.yaml ',
      'R3 delete types/OrderId.yaml ',
      'R3 rename types/Status.yaml ',
    ]);
  });

  it('R5 makes a copy from its source as the target changed it', async () => {
    const feature: ChangeGroup[] = [
      {
        file: 'api/orders/getOrderV2.yaml',
        new: true,
        from: GET,
        update: [{ path: '/x-aspec-endpoint', value: 'GET /v2/orders/{orderId}' }],
      },
    ];
    const result = await replay(feature, [[{ file: GET, update: [{ path: '/summary', value: 'Fetch an order' }] }]]);
    expect(result.conflicts).toEqual([]);
    expect(result.migration.changes).toEqual(feature);
    expect(cases(result)).toEqual([
      'R5 new api/orders/getOrderV2.yaml ',
      'R1 update api/orders/getOrderV2.yaml /x-aspec-endpoint',
    ]);
    expect(result.notes[0]?.targetMigration).toBe('TG-1');
  });

  it('R1 for a copy whose source the target left alone, a root rename and a delete of an unchanged file', async () => {
    const feature: ChangeGroup[] = [
      {
        file: 'api/orders/getOrderV2.yaml',
        new: true,
        from: GET,
        update: [{ path: '/x-aspec-endpoint', value: 'GET /v2/orders/{orderId}' }],
      },
      {
        file: SCHEDULE,
        rename: [{ path: '', to: 'schemas/plans/Schedule.yaml' }],
        add: [{ path: '/description', value: 'Plan' }],
      },
      { file: 'types/OrderId.yaml', delete: true },
    ];
    const target = [{ file: 'securitySchemes/bearerAuth.yaml', add: [{ path: '/description', value: 'Token' }] }];
    const result = await replay(feature, [target], {});
    expect(result.conflicts.map((block) => block.kind)).toEqual([]);
    expect(result.migration.changes).toEqual(feature);
    expect(cases(result).filter((item) => item.startsWith('R5'))).toEqual([]);
  });

  it('R1 creates a new file with content on the target, its items applied to it', async () => {
    const feature: ChangeGroup[] = [
      {
        file: 'schemas/Extra.yaml',
        new: true,
        content: { type: 'object' },
        add: [{ path: '/description', value: 'Extra' }],
      },
    ];
    const result = await replay(feature, [[{ file: MONEY, add: [{ path: '/description', value: 'Amount' }] }]]);
    expect(result.migration.changes).toEqual(feature);
    expect(cases(result)).toEqual(['R1 add schemas/Extra.yaml /description']);
  });

  it('R3 for a rename the target made as a removal and an addition, and for a key the target renamed the same way', async () => {
    const feature: ChangeGroup[] = [
      { file: SCHEDULE, rename: [{ path: '/properties/endTs', to: 'finish' }] },
      { file: SCHEDULE, rename: [{ path: '/properties/startTs', to: 'begin' }] },
    ];
    const target: ChangeGroup[] = [
      {
        file: SCHEDULE,
        rename: [{ path: '/properties/startTs', to: 'begin' }],
        remove: [{ path: '/properties/endTs' }, { path: '/required/[=startTs]' }],
        add: [
          { path: '/properties/finish', value: { type: 'string' } },
          { path: '/required/-', value: 'begin' },
        ],
      },
    ];
    const result = await replay(feature, [target]);
    expect(result.migration.changes).toEqual([]);
    expect(cases(result)).toEqual([
      `R3 rename ${SCHEDULE} /properties/endTs`,
      `R3 rename ${SCHEDULE} /properties/begin`,
    ]);
  });
});

describe('replay: conflicts', () => {
  it('K1: the same node changed to another value (add, update, rename, a set element, a keyed element)', async () => {
    const feature: ChangeGroup[] = [
      { file: ORDER, add: [{ path: `${NOTE}/description`, value: 'Free text' }] },
      { file: MONEY, update: [{ path: '/properties/amount/minimum', value: 1 }] },
      { file: SCHEDULE, rename: [{ path: '/properties/endTs', to: 'finish' }] },
      {
        file: 'api/orders/listOrders.yaml',
        add: [{ path: '/parameters/-', value: { name: 'page', in: 'query', schema: { type: 'integer' } } }],
      },
    ];
    const target: ChangeGroup[] = [
      { file: ORDER, add: [{ path: `${NOTE}/description`, value: 'Delivery' }] },
      { file: MONEY, update: [{ path: '/properties/amount/minimum', value: 5 }] },
      { file: SCHEDULE, add: [{ path: '/properties/finish', value: { type: 'integer' } }] },
      {
        file: 'api/orders/listOrders.yaml',
        add: [{ path: '/parameters/-', value: { name: 'page', in: 'query', schema: { type: 'string' } } }],
      },
    ];
    const result = await replay(feature, [target]);
    expect(kinds(result)).toEqual([
      `K1 add ${ORDER} ${NOTE}/description`,
      `K1 update ${MONEY} /properties/amount/minimum`,
      `K1 rename ${SCHEDULE} /properties/finish`,
      'K1 add api/orders/listOrders.yaml /parameters/-',
    ]);
    const [note, money, rename, page] = result.conflicts;
    expect(note).toMatchObject({ target: 'Delivery', migration: 'Free text', targetMigration: 'TG-1' });
    expect(note?.endpoints).toEqual(['GET /orders', 'GET /orders/{orderId}', 'POST /orders']);
    expect(money).toMatchObject({ base: 0, target: 5, migration: 1 });
    expect(rename).toMatchObject({ target: { type: 'integer' }, migration: { type: 'string' } });
    expect(page?.target).toEqual({ name: 'page', in: 'query', schema: { type: 'string' } });
    expect(note?.id).toBe(conflictId({ kind: 'K1', file: ORDER, path: `${NOTE}/description` }));
    expect(result.migration.conflict).toEqual(result.conflicts);
    expect(result.migration.changes).toHaveLength(4);
  });

  it('K2: deleted on one side, changed on the other', async () => {
    const feature: ChangeGroup[] = [
      { file: MONEY, update: [{ path: '/properties/amount/minimum', value: 1 }] },
      { file: MONEY, remove: [{ path: '/properties/currency/minLength' }] },
      { file: ORDER, add: [{ path: '/properties/customer/properties/name/maxLength', value: 80 }] },
      { file: SCHEDULE, rename: [{ path: '/properties/endTs', to: 'finish' }] },
      { file: STATUS, add: [{ path: '/description', value: 'Status' }] },
      { file: 'types/OrderId.yaml', remove: [{ path: '/format' }] },
      { file: 'types/OrderId.yaml', delete: true },
    ];
    const target: ChangeGroup[] = [
      { file: MONEY, remove: [{ path: '/properties/amount/minimum' }] },
      { file: MONEY, update: [{ path: '/properties/currency/minLength', value: 2 }] },
      {
        file: ORDER,
        remove: [{ path: '/properties/customer/properties/name' }, { path: '/properties/customer/required/[=name]' }],
      },
      { file: SCHEDULE, remove: [{ path: '/properties/endTs' }] },
      { file: STATUS, delete: true },
      { file: 'types/OrderId.yaml', add: [{ path: '/description', value: 'Id' }] },
    ];
    const result = await replay(feature, [target], {});
    expect(kinds(result)).toEqual([
      `K2 update ${MONEY} /properties/amount/minimum`,
      `K2 remove ${MONEY} /properties/currency/minLength`,
      `K2 add ${ORDER} /properties/customer/properties/name/maxLength`,
      `K2 rename ${SCHEDULE} /properties/finish`,
      `K2 add ${STATUS} /description`,
      'K2 delete types/OrderId.yaml ',
    ]);
    expect(result.conflicts[1]).toMatchObject({ base: 3, target: 2 });
    expect(result.conflicts[1]?.migration).toBeUndefined();
  });

  it('K2 for a removal and a rename on a deleted file, a copy whose source is gone, a root rename of a deleted file', async () => {
    const feature: ChangeGroup[] = [
      { file: STATUS, remove: [{ path: '/enum/[=new]' }] },
      { file: 'types/OrderId.yaml', rename: [{ path: '/format', to: 'contentEncoding' }] },
      { file: 'schemas/Copy.yaml', new: true, from: SCHEDULE },
      { file: MONEY, rename: [{ path: '', to: 'schemas/Amount.yaml' }] },
    ];
    const target: ChangeGroup[] = [
      { file: STATUS, delete: true },
      { file: 'types/OrderId.yaml', delete: true },
      { file: SCHEDULE, delete: true },
      { file: MONEY, rename: [{ path: '', to: 'schemas/Cash.yaml' }] },
    ];
    const result = await replay(feature, [target], {});
    expect(cases(result)).toEqual([`R3 remove ${STATUS} /enum/[=new]`]);
    expect(kinds(result)).toEqual([
      'K2 rename types/OrderId.yaml /contentEncoding',
      'K2 new schemas/Copy.yaml ',
      'K1 rename schemas/Cash.yaml ',
    ]);
  });

  it('K1 for a new file where the target has another one, and a root rename onto a target file', async () => {
    const feature: ChangeGroup[] = [
      { file: 'schemas/Extra.yaml', new: true, content: { type: 'string' } },
      { file: STATUS, rename: [{ path: '', to: 'types/Status.yaml' }] },
    ];
    const target: ChangeGroup[] = [
      { file: 'schemas/Extra.yaml', new: true, content: { type: 'integer' } },
      { file: 'types/Status.yaml', new: true, content: { type: 'boolean' } },
    ];
    const result = await replay(feature, [target]);
    expect(kinds(result)).toEqual(['K1 new schemas/Extra.yaml ', `K1 rename ${STATUS} `]);
    expect(result.conflicts[0]).toMatchObject({ target: { type: 'integer' }, migration: { type: 'string' } });
  });

  it('moves a new file kept whole by its root rename on the old-base side, so later groups see it there', async () => {
    const feature: ChangeGroup[] = [
      {
        file: 'schemas/Extra.yaml',
        new: true,
        content: { type: 'object', properties: { a: { type: 'string' } } },
        rename: [{ path: '', to: 'schemas/Moved.yaml' }],
      },
      { file: 'schemas/Moved.yaml', update: [{ path: '/properties/a/type', value: 'integer' }] },
    ];
    const target: ChangeGroup[] = [{ file: 'schemas/Extra.yaml', new: true, content: { type: 'integer' } }];
    const result = await replay(feature, [target]);
    expect(kinds(result)[0]).toBe('K1 new schemas/Extra.yaml ');
    expect(result.migration.changes[0]?.rename).toEqual([{ path: '', to: 'schemas/Moved.yaml' }]);
    expect(result.conflicts[1]).toMatchObject({ file: 'schemas/Moved.yaml', base: 'string', migration: 'integer' });
  });

  it('K3: the endpoint version to create exists on the target, at its path or under another name', async () => {
    const result = await replay([copy('api/orders/getOrderV2.yaml')], [[copy('api/orders/getOrderNext.yaml')]]);
    expect(kinds(result)).toEqual(['K3 new api/orders/getOrderV2.yaml ']);
    expect(result.conflicts[0]).toMatchObject({
      target: { file: 'api/orders/getOrderNext.yaml', route: 'GET /v2/orders/{orderId}' },
      migration: { file: 'api/orders/getOrderV2.yaml', route: 'GET /v2/orders/{orderId}' },
    });
    expect(result.migration.changes[0]?.add).toEqual([{ path: '/description', value: 'Version 2' }]);
    const same = await replay(
      [copy('api/orders/getOrderV2.yaml')],
      [[{ ...copy('api/orders/getOrderV2.yaml'), add: [] }]],
    );
    expect(kinds(same)).toEqual(['K3 new api/orders/getOrderV2.yaml ']);
  });

  it('R3 for an endpoint file the target created with the same content: its derived versions map is not compared', async () => {
    // merge-orders-03: the target's file carries `x-aspec-versions` written by its own apply (TG-1), the migration's
    // created file does not, so the two must compare equal apart from what apply derives
    const result = await replay([copy('api/orders/getOrderV2.yaml')], [[copy('api/orders/getOrderV2.yaml')]]);
    expect(result.conflicts).toEqual([]);
    expect(result.migration.changes).toEqual([]);
    expect(cases(result)).toEqual(['R3 new api/orders/getOrderV2.yaml ']);
  });

  it('K1 for a key the target renamed to another name; K2 for a root rename of a file the target deleted', async () => {
    const feature: ChangeGroup[] = [
      { file: SCHEDULE, rename: [{ path: '/properties/startTs', to: 'begin' }] },
      { file: STATUS, rename: [{ path: '', to: 'types/Status.yaml' }] },
    ];
    const target: ChangeGroup[] = [
      { file: SCHEDULE, rename: [{ path: '/properties/startTs', to: 'startsAt' }] },
      { file: STATUS, delete: true },
    ];
    const result = await replay(feature, [target]);
    expect(kinds(result)).toEqual([`K1 rename ${SCHEDULE} /properties/begin`, `K2 rename ${STATUS} `]);
    expect(result.conflicts[0]).toMatchObject({ migration: { type: 'string' }, note: 'the target renamed the key' });
    expect(result.migration.changes[0]?.rename).toEqual([{ path: '/properties/startsAt', to: 'begin' }]);
  });

  it('gives a second conflict with the same kind, file and path its own id', async () => {
    const feature: ChangeGroup[] = [
      { file: MONEY, update: [{ path: '/properties/amount/minimum', value: 1 }] },
      { file: MONEY, update: [{ path: '/properties/amount/minimum', value: 2 }] },
    ];
    const result = await replay(feature, [
      [{ file: MONEY, update: [{ path: '/properties/amount/minimum', value: 5 }] }],
    ]);
    const ids = result.conflicts.map((block) => block.id);
    expect(ids).toEqual([
      conflictId({ kind: 'K1', file: MONEY, path: '/properties/amount/minimum' }),
      conflictId({ kind: 'K1', file: MONEY, path: '/properties/amount/minimum' }, 2),
    ]);
  });

  it('gives the same ids on a repeated replay', async () => {
    const feature = [{ file: ORDER, add: [{ path: `${NOTE}/description`, value: 'Free text' }] }];
    const target = [[{ file: ORDER, add: [{ path: `${NOTE}/description`, value: 'Delivery' }] }]];
    const one = await replay(feature, target);
    const two = await replay(feature, [...target, [{ file: MONEY, add: [{ path: '/description', value: 'x' }] }]]);
    expect(two.conflicts.map((block) => block.id)).toEqual(one.conflicts.map((block) => block.id));
  });
});
