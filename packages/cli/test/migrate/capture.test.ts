import { describe, expect, it } from 'vite-plus/test';
import { appliedOk, fileText, ordersBase } from '../support/migrate.ts';
import { modelFile } from '../support/lint.ts';
import { DEFAULT_LAYOUT } from '../../src/layout/index.ts';
import { captureTree, compareFile, isContentEdit, parseRename } from '../../src/migrate/capture.ts';
import type { ExpectedOk } from '../../src/migrate/expected.ts';

const ENCODER = new TextEncoder();
const ORDER = 'schemas/Order.yaml';
const SCHEDULE = 'schemas/Schedule.yaml';
const INVENTORY = 'migrations:\n  - $ref: ./migrations/LB-0.yaml\n';

function edited(expected: ExpectedOk, changes: Readonly<Record<string, string | null>>): Map<string, Uint8Array> {
  const files = new Map(expected.files);
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) files.delete(path);
    else files.set(path, ENCODER.encode(text));
  }
  return files;
}

async function start(): Promise<ExpectedOk> {
  return appliedOk([]);
}

function capture(
  expected: ExpectedOk,
  changes: Readonly<Record<string, string | null>>,
  extra: { renames?: string[]; paths?: string[] } = {},
) {
  return captureTree({ expected, working: edited(expected, changes), layout: DEFAULT_LAYOUT, ...extra });
}

function rulesOf(result: ReturnType<typeof capture>): string[] {
  return result.findings.map((item) => `${item.rule} ${item.message.template}`);
}

describe('parseRename', () => {
  it('reads the key, file and route forms and refuses anything else', () => {
    expect(parseRename('a.yaml#/properties/x=y')).toMatchObject({
      kind: 'key',
      file: 'a.yaml',
      pointer: '/properties/x',
      to: 'y',
    });
    expect(parseRename('a.yaml=b.yaml')).toMatchObject({ kind: 'file', from: 'a.yaml', to: 'b.yaml' });
    expect(parseRename('GET /a=GET /b')).toMatchObject({ kind: 'route', from: 'GET /a', to: 'GET /b' });
    for (const bad of ['plain', '=b', 'a=', '#/x=y', 'a.yaml#=y', 'a.yaml#x=y'])
      expect(parseRename(bad)).toBeUndefined();
  });
});

describe('compareFile', () => {
  it('tells same, derived, changed, new, deleted and unparsable files apart', async () => {
    const expected = await start();
    const layout = DEFAULT_LAYOUT;
    const text = fileText(expected, ORDER);
    expect(compareFile(ORDER, ENCODER.encode(text), { expected, layout }).status).toBe('same');
    expect(compareFile(ORDER, ENCODER.encode(text.replace('v1.0:\n', 'v1.7:\n')), { expected, layout }).status).toBe(
      'derived',
    );
    expect(compareFile(ORDER, ENCODER.encode(text.split('\n').slice(1).join('\n')), { expected, layout }).status).toBe(
      'derived',
    );
    expect(compareFile(ORDER, ENCODER.encode(text.replace(/\n {2}\w/, (m) => m)), { expected, layout }).status).toBe(
      'same',
    );
    expect(compareFile(ORDER, ENCODER.encode(`${text}x: [\n`), { expected, layout }).status).toBe('unparsable');
    expect(compareFile(ORDER, undefined, { expected, layout }).status).toBe('deleted');
    expect(compareFile('schemas/None.yaml', undefined, { expected, layout }).status).toBe('same');
    expect(compareFile('migrations.yaml', ENCODER.encode('x: 1\n'), { expected, layout }).status).toBe('derived');
    // an inventory still as at the base is the migration not applied yet, not an edit
    expect(compareFile('migrations.yaml', undefined, { expected, layout }).status).toBe('same');
    const listed = await appliedOk([], await ordersBase({ 'migrations.yaml': INVENTORY }));
    const unapplied = ENCODER.encode(INVENTORY);
    expect(compareFile('migrations.yaml', unapplied, { expected: listed, layout }).status).toBe('same');
    expect(compareFile('migrations.yaml', undefined, { expected: listed, layout }).status).toBe('derived');
    expect(compareFile('schemas/New.yaml', ENCODER.encode('type: string\n'), { expected, layout }).status).toBe('new');
    expect(compareFile('api/x.txt', ENCODER.encode('a: 1\n'), { expected, layout }).status).toBe('unparsable');
    expect(isContentEdit({ status: 'derived' })).toBe(false);
    expect(isContentEdit({ status: 'unparsable' })).toBe(true);
  });
});

describe('captureTree', () => {
  it('turns content edits into changes on the file where they were made and drops derived edits (MN-003)', async () => {
    const expected = await start();
    const order = fileText(expected, ORDER).replace('v1.0:\n', 'v1.1:\n').replace('Buyer of the order', 'Buyer');
    const result = capture(expected, {
      [ORDER]: order,
      'migrations.yaml': 'x: 1\n',
      'openapi.yaml': fileText(expected, 'openapi.yaml').replace('paths:', 'x-other: 1\npaths:'),
    });
    expect(result.groups).toEqual([
      { file: 'openapi.yaml', add: [{ path: '/x-other', value: 1 }] },
      { file: ORDER, update: [{ path: '/properties/customer/description', value: 'Buyer' }] },
    ]);
    expect(rulesOf(result)).toEqual(['MN-003 derived', 'MN-003 derived']);
    expect(result.scope).toContain(ORDER);
  });

  it('records new, deleted and moved files; a scope limits what is compared', async () => {
    const expected = await start();
    const moved = fileText(expected, 'types/OrderStatus.yaml');
    const result = capture(expected, {
      'types/OrderStatus.yaml': null,
      'types/status/OrderStatus.yaml': moved,
      [SCHEDULE]: null,
      'types/Kind.yaml': 'type: string\nenum: [a]\n',
    });
    expect(result.groups).toEqual([
      { file: SCHEDULE, delete: true },
      { file: 'types/Kind.yaml', new: true, content: { type: 'string', enum: ['a'] } },
      { file: 'types/OrderStatus.yaml', rename: [{ path: '', to: 'types/status/OrderStatus.yaml' }] },
    ]);
    const scoped = capture(expected, { [SCHEDULE]: null, 'types/Kind.yaml': 'type: string\n' }, { paths: ['types/'] });
    expect(scoped.groups.map((group) => group.file)).toEqual(['types/Kind.yaml']);
  });

  it('warns about an edited version fragment of a reference (MN-003) and records nothing for it (cycles-12)', async () => {
    const expected = await start();
    const order = fileText(expected, ORDER);
    expect(order).toContain('./Money.yaml#/v1.0');
    const result = capture(expected, { [ORDER]: order.replace('./Money.yaml#/v1.0', './Money.yaml#/v9.9') });
    expect(rulesOf(result)).toEqual(['MN-003 derived']);
    expect(result.groups).toEqual([]);
  });

  it('refuses a file with several version keys (MN-005) and records nothing for it', async () => {
    const expected = await start();
    const text = fileText(expected, ORDER);
    const block = text.slice(text.indexOf('v1.0:\n'), text.indexOf('migrations:\n'));
    const twice = text.replace(
      'migrations:\n',
      `${block.replace('v1.0:', 'v1.1:').replace('Buyer', 'The buyer')}migrations:\n`,
    );
    const result = capture(expected, { [ORDER]: twice, [SCHEDULE]: null });
    expect(rulesOf(result)).toEqual(['MN-005 version-keys']);
    expect(result.groups).toEqual([{ file: SCHEDULE, delete: true }]);
    const fresh = capture(expected, { 'schemas/Fresh.yaml': 'v1.0:\n  type: string\nv1.1:\n  type: integer\n' });
    expect(rulesOf(fresh)).toEqual(['MN-005 version-keys']);
    expect(fresh.groups).toEqual([]);
  });

  it('records a member inserted inside an ordered map as an add and no map order; keyed arrays (MN-006)', async () => {
    const expected = await start();
    const text = fileText(expected, ORDER).replace('    status:\n', '    region:\n      type: string\n    status:\n');
    const result = capture(expected, { [ORDER]: text });
    expect(rulesOf(result)).toEqual([]);
    expect(result.groups).toEqual([{ file: ORDER, add: [{ path: '/properties/region', value: { type: 'string' } }] }]);
    const id = '    id:\n      $ref: ../types/OrderId.yaml#/v1.0\n';
    const moved = fileText(expected, ORDER).replace(id, '').replace('    note:\n', `${id}    note:\n`);
    expect(capture(expected, { [ORDER]: moved })).toMatchObject({ groups: [], findings: [] });
    const list = 'api/orders/listOrders.yaml';
    const offset = { name: 'offset', in: 'query', schema: { type: 'integer' } };
    const two = await appliedOk([{ file: list, add: [{ path: '/parameters/-', value: offset }] }]);
    const limit = fileText(two, list).slice(fileText(two, list).indexOf('  - name: limit'));
    const limitItem = limit.slice(0, limit.indexOf('  - name: offset'));
    const swapped = fileText(two, list).replace(limitItem, '').replace('responses:\n', `${limitItem}responses:\n`);
    const reordered = capture(two, { [list]: swapped });
    expect(rulesOf(reordered)).toEqual(['MN-006 moved']);
    expect(reordered.findings[0]?.location.pointer).toBe('/parameters');
  });

  it('records a move as one root rename: referrers whose references only follow the move are not captured again', async () => {
    const expected = await start();
    const money = fileText(expected, 'schemas/Money.yaml');
    const order = fileText(expected, ORDER).replace('./Money.yaml#/v1.0', './geo/Money.yaml#/v1.0');
    const create = fileText(expected, 'api/orders/createOrder.yaml');
    const result = capture(expected, {
      'schemas/Money.yaml': null,
      'schemas/geo/Money.yaml': money,
      [ORDER]: order.replace('Buyer of the order', 'The buyer'),
      'api/orders/createOrder.yaml': create.replace('schemas/Money.yaml', 'schemas/geo/Money.yaml'),
    });
    expect(result.groups).toEqual([
      { file: 'schemas/Money.yaml', rename: [{ path: '', to: 'schemas/geo/Money.yaml' }] },
      { file: ORDER, update: [{ path: '/properties/customer/description', value: 'The buyer' }] },
    ]);
    const remote = modelFile({ type: 'object', properties: { x: { $ref: 'https://example.com/x.yaml' } } });
    const broken = await appliedOk([], await ordersBase({ 'schemas/Remote.yaml': remote }));
    const kept = capture(broken, {
      'schemas/Money.yaml': null,
      'schemas/geo/Money.yaml': money,
      [ORDER]: fileText(broken, ORDER).replace('./Money.yaml#/v1.0', './Schedule.yaml'),
      'schemas/Remote.yaml': fileText(broken, 'schemas/Remote.yaml').replace(
        'type: object',
        'type: object\n  title: R',
      ),
    });
    expect(kept.groups.map((group) => group.file)).toEqual(['schemas/Money.yaml', ORDER, 'schemas/Remote.yaml']);
  });

  it('records a git mv to another folder depth as one root rename, with or without --rename (migrations-005)', async () => {
    const expected = await start();
    const order = fileText(expected, ORDER);
    expect(order).toContain('../types/OrderId.yaml');
    // the bytes moved unchanged: the moved file's references and its referrers' references still name the old places
    const to = 'schemas/sales/Order.yaml';
    const moved = { [ORDER]: null, [to]: order };
    const rename = [{ file: ORDER, rename: [{ path: '', to }] }];
    expect(capture(expected, moved).groups).toEqual(rename);
    const named = capture(expected, moved, { renames: [`${ORDER}=${to}`] });
    expect(named.groups).toEqual(rename);
    expect(named.findings).toEqual([]);
    // a referrer edited elsewhere that still names the old path follows the move: only its own edit is captured
    const get = 'api/orders/getOrder.yaml';
    const summary = fileText(expected, get).replace('summary: Get an order', 'summary: Fetch an order');
    expect(summary).not.toBe(fileText(expected, get));
    expect(capture(expected, { ...moved, [get]: summary }).groups).toEqual([
      { file: get, update: [{ path: '/summary', value: 'Fetch an order' }] },
      ...rename,
    ]);
    // an edit made after the move is still captured, on the new path
    const changed = { ...moved, [to]: order.replace('Buyer of the order', 'The buyer') };
    const both = capture(expected, changed, { renames: [`${ORDER}=${to}`] });
    expect(both.groups).toEqual([
      {
        file: ORDER,
        rename: [{ path: '', to }],
        update: [{ path: '/properties/customer/description', value: 'The buyer' }],
      },
    ]);
  });

  it('pairs files and endpoints named by --rename, with the edits made after the move', async () => {
    const expected = await start();
    const money = fileText(expected, 'schemas/Money.yaml').replace('minLength: 3', 'minLength: 2');
    const files = capture(
      expected,
      { 'schemas/Money.yaml': null, 'schemas/Cash.yaml': money },
      { renames: ['schemas/Money.yaml=schemas/Cash.yaml'] },
    );
    expect(files.groups).toEqual([
      {
        file: 'schemas/Money.yaml',
        rename: [{ path: '', to: 'schemas/Cash.yaml' }],
        update: [{ path: '/properties/currency/minLength', value: 2 }],
      },
    ]);
    const route = fileText(expected, 'api/orders/getOrder.yaml').replace(
      'GET /orders/{orderId}',
      'GET /purchases/{orderId}',
    );
    const routes = capture(
      expected,
      { 'api/orders/getOrder.yaml': null, 'api/purchases/getOrder.yaml': route },
      { renames: ['GET /orders/{orderId}=GET /purchases/{orderId}'] },
    );
    expect(routes.groups).toEqual([
      {
        file: 'api/orders/getOrder.yaml',
        rename: [{ path: '', to: 'api/purchases/getOrder.yaml' }],
        update: [{ path: '/x-aspec-endpoint', value: 'GET /purchases/{orderId}' }],
      },
    ]);
    const inPlace = capture(
      expected,
      { 'api/orders/getOrder.yaml': route },
      { renames: ['GET /orders/{orderId}=GET /purchases/{orderId}'] },
    );
    expect(rulesOf(inPlace)).toEqual([]);
    const none = capture(expected, { [SCHEDULE]: null }, { renames: ['a.yaml=b.yaml', 'GET /a=GET /b', 'x'] });
    expect(rulesOf(none)).toEqual(['MN-004 malformed', 'MN-004 unmatched', 'MN-004 unmatched']);
  });

  it('records a key rename named by --rename and hints one that is not (RV-018)', async () => {
    const expected = await start();
    const renamed = fileText(expected, SCHEDULE).replaceAll('endTs', 'endsAt');
    const hinted = capture(expected, { [SCHEDULE]: renamed });
    expect(hinted.groups).toEqual([
      {
        file: SCHEDULE,
        remove: [{ path: '/properties/endTs' }],
        add: [{ path: '/properties/endsAt', value: { type: 'string' } }],
      },
    ]);
    expect(rulesOf(hinted)).toEqual(['RV-018 remove-add']);
    expect(hinted.findings[0]?.remediation.command).toBe(
      `aspec migration capture --rename ${SCHEDULE}#/properties/endTs=endsAt`,
    );
    const named = capture(expected, { [SCHEDULE]: renamed }, { renames: [`${SCHEDULE}#/properties/endTs=endsAt`] });
    expect(named.groups).toEqual([{ file: SCHEDULE, rename: [{ path: '/properties/endTs', to: 'endsAt' }] }]);
    const wrong = capture(
      expected,
      { [SCHEDULE]: renamed },
      { renames: [`${SCHEDULE}#/properties/nope=endsAt`, `${ORDER}#/properties/x=y`] },
    );
    expect(rulesOf(wrong)).toEqual(['RV-018 remove-add', 'MN-004 unmatched', 'MN-004 unmatched']);
  });

  it('captures a rename of a key the migration already changed from the base (the migration groups are replaced)', async () => {
    const expected = await appliedOk([
      {
        file: SCHEDULE,
        remove: [{ path: '/properties/endTs' }],
        add: [{ path: '/properties/endsAt', value: { type: 'string' } }],
      },
    ]);
    const result = capture(expected, {}, { renames: [`${SCHEDULE}#/properties/endTs=endsAt`] });
    expect(result.groups).toEqual([{ file: SCHEDULE, rename: [{ path: '/properties/endTs', to: 'endsAt' }] }]);
    expect(result.replaced).toEqual([SCHEDULE]);
    const gone = capture(expected, { [SCHEDULE]: null }, { renames: [`${SCHEDULE}#/properties/endTs=endsAt`] });
    expect(rulesOf(gone)).toContain('MN-004 unmatched');
  });

  it('warns on a reorder of an index-addressed array (MN-006) and refuses unparsable files (MN-005)', async () => {
    const expected = await appliedOk([
      { file: SCHEDULE, add: [{ path: '/anyOf', value: [{ required: ['a'] }, { required: ['b'] }] }] },
    ]);
    const text = fileText(expected, SCHEDULE);
    const reordered = text.replace('- a', '- TMP').replace('- b', '- a').replace('- TMP', '- b');
    expect(rulesOf(capture(expected, { [SCHEDULE]: reordered }))).toEqual(['MN-006 reorder']);
    expect(rulesOf(capture(expected, { [SCHEDULE]: '<<<<<<< ours\n' }))).toEqual(['MN-005 unparsable']);
  });
});
