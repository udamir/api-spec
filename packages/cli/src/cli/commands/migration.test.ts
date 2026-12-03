/**
 * The MCD §13 user scenarios S-01..S-10 on the orders tree in a git sandbox, through the CLI.
 */
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { migrationText, ordersRepo, readText, treeTexts } from '../../../test/support/migrate.ts';
import { runCli, type CliRun } from '../../../test/support/runCli.ts';
import type { ChangeGroup } from '../../migrate/index.ts';
import { isJsonObject, type JsonObject } from '../../util/index.ts';
import { parseYaml } from '../../yaml/index.ts';

const FILE = 'migrations/LB-3101.yaml';
const NEW_ORDER = '/requestBody/content/application~1json/schema';

function data(run: CliRun): JsonObject {
  const value = run.report?.data;
  return value !== undefined && isJsonObject(value) ? value : {};
}

function rules(run: CliRun): string[] {
  return (run.report?.findings ?? []).map((finding) => finding.rule);
}

function changesOf(text: string): unknown {
  const parsed = parseYaml(text);
  return parsed.ok && isJsonObject(parsed.value) ? parsed.value['changes'] : undefined;
}

/** S-01's groups, in the path order capture writes them. */
const S01: readonly ChangeGroup[] = [
  {
    file: 'api/orders/createOrder.yaml',
    add: [{ path: `${NEW_ORDER}/properties/enabled`, value: { type: 'boolean' } }],
  },
  { file: 'schemas/Order.yaml', add: [{ path: '/properties/enabled', value: { type: 'boolean' } }] },
];

async function started(): Promise<Awaited<ReturnType<typeof ordersRepo>>> {
  const repo = await ordersRepo();
  const created = await runCli(['migration', 'new', 'LB-3101', 'Orders can be enabled'], repo.dir);
  expect(created.exitCode).toBe(0);
  return repo;
}

async function edit(dir: string, path: string, change: (text: string) => string): Promise<void> {
  await writeFile(join(dir, path), change(await readText(dir, path)));
}

describe('aspec migration: user scenarios (MCD §13)', () => {
  it('S-01 adds a field by editing the migration, S-02 by editing the tree: identical migrations and trees', async () => {
    const one = await started();
    const head = await readText(one.dir, FILE);
    expect(head).toContain(`base: ${one.base}`);
    await writeFile(join(one.dir, FILE), migrationText('LB-3101', one.base, S01, 'Orders can be enabled'));
    const applied = await runCli(['migration', 'apply', '--report', 'json'], one.dir);
    expect(applied.exitCode).toBe(0);
    expect(data(applied)['status']).toBe('applied');
    const order = await readText(one.dir, 'schemas/Order.yaml');
    expect(order).toContain('v1.1:');
    expect(order).toContain('tag: LB-3101');
    expect(await readText(one.dir, 'api/orders/getOrder.yaml')).toContain('v1.1: LB-3101');
    expect(await readText(one.dir, 'migrations.yaml')).toContain('./migrations/LB-3101.yaml');
    const again = await runCli(['migration', 'apply', '--report', 'json'], one.dir);
    expect(data(again)['status']).toBe('up-to-date');
    expect((await runCli(['check'], one.dir)).exitCode).toBe(0);

    const two = await started();
    await edit(two.dir, 'schemas/Order.yaml', (text) =>
      text
        .replace('v1.0:\n', 'v1.1:\n')
        .replace(
          '      examples:\n        - Leave at the door\n',
          '      examples:\n        - Leave at the door\n    enabled:\n      type: boolean\n',
        ),
    );
    await edit(two.dir, 'api/orders/createOrder.yaml', (text) =>
      text.replace(
        '          note:\n            type: string\n',
        '          note:\n            type: string\n          enabled:\n            type: boolean\n',
      ),
    );
    const captured = await runCli(['migration', 'capture', '--report', 'json'], two.dir);
    expect(captured.exitCode).toBe(0);
    expect(rules(captured)).toContain('MN-003');
    expect(changesOf(await readText(two.dir, FILE))).toEqual(changesOf(await readText(one.dir, FILE)));
    expect(await treeTexts(two.dir)).toEqual(await treeTexts(one.dir));
    const recapture = await runCli(['migration', 'capture', '--report', 'json'], two.dir);
    expect(data(recapture)['captured']).toBe(0);
  });

  it('S-03 records a rename with --rename after a first capture recorded a remove and an add', async () => {
    const repo = await started();
    await edit(repo.dir, 'schemas/Schedule.yaml', (text) => text.replaceAll('startTs', 'startsAt'));
    const first = await runCli(['migration', 'capture', '--report', 'json'], repo.dir);
    expect(first.exitCode).toBe(0);
    expect(rules(first)).toContain('RV-018');
    const second = await runCli(
      ['migration', 'capture', '--rename', 'schemas/Schedule.yaml#/properties/startTs=startsAt', '--report', 'json'],
      repo.dir,
    );
    expect(second.exitCode).toBe(0);
    const changes = changesOf(await readText(repo.dir, FILE));
    expect(changes).toEqual([
      {
        file: 'schemas/Schedule.yaml',
        rename: [{ path: '/properties/startTs', to: 'startsAt' }],
        remove: [{ path: '/required/[=startTs]' }],
        add: [{ path: '/required/-', value: 'startsAt' }],
      },
    ]);
    const schedule = await readText(repo.dir, 'schemas/Schedule.yaml');
    expect(schedule).toContain('v2.0:');
    const unmatched = await runCli(
      ['migration', 'capture', '--rename', 'schemas/Schedule.yaml#/properties/nope=x'],
      repo.dir,
    );
    expect(unmatched.exitCode).toBe(1);
    const malformed = await runCli(['migration', 'capture', '--rename', 'nothing'], repo.dir);
    expect(rules(malformed)).toEqual(['MN-004']);
  });

  it('S-04 refuses a breaking change (RV-006), then accepts a new endpoint version copied with from:', async () => {
    const repo = await started();
    const required = { path: '/requestBody/content/application~1json/schema/required/-', value: 'note' };
    await writeFile(
      join(repo.dir, FILE),
      migrationText('LB-3101', repo.base, [{ file: 'api/orders/createOrder.yaml', add: [required] }]),
    );
    const breaking = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
    expect(breaking.exitCode).toBe(1);
    expect(rules(breaking)).toEqual(['RV-006']);
    expect(breaking.report?.findings[0]?.context).toMatchObject({ route: 'POST /orders' });
    const versioned: ChangeGroup[] = [
      { file: 'api/orders/createOrder.yaml', add: [{ path: '/deprecated', value: true }] },
      {
        file: 'api/orders/createOrderV2.yaml',
        new: true,
        from: 'api/orders/createOrder.yaml',
        update: [{ path: '/x-aspec-endpoint', value: 'POST /v2/orders' }],
        add: [required],
      },
    ];
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, versioned));
    const applied = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
    expect(applied.exitCode).toBe(0);
    const v2 = await readText(repo.dir, 'api/orders/createOrderV2.yaml');
    expect(v2).toContain('x-aspec-supersedes: createOrder');
    expect(v2).toContain('v1.0: LB-3101');
    expect(v2).not.toContain('deprecated');
    const v1 = await readText(repo.dir, 'api/orders/createOrder.yaml');
    expect(v1).toContain('x-aspec-superseded-by: createOrderV2');
    expect(await readText(repo.dir, 'openapi.yaml')).toContain('/v2/orders:');
    expect((await runCli(['check'], repo.dir)).exitCode).toBe(0);
  });

  it('S-05 captures new, deleted and moved files', async () => {
    const repo = await started();
    const clone = (await readText(repo.dir, 'api/orders/getOrder.yaml'))
      .replace('GET /orders/{orderId}', 'POST /orders/{orderId}/clone')
      .replace('x-aspec-versions:\n  v1.0: BASELINE\n', '')
      .replace('#/v1.0', '')
      .replaceAll('../../', '../../../');
    const id = await readText(repo.dir, 'types/OrderId.yaml');
    await repo.write({ 'api/orders/clone/cloneOrder.yaml': clone, 'types/ids/OrderId.yaml': id });
    await rm(join(repo.dir, 'schemas/Schedule.yaml'));
    await rm(join(repo.dir, 'types/OrderId.yaml'));
    const captured = await runCli(['migration', 'capture', '--report', 'json'], repo.dir);
    expect(captured.exitCode).toBe(0);
    const changes = changesOf(await readText(repo.dir, FILE));
    expect(changes).toMatchObject([
      { file: 'api/orders/clone/cloneOrder.yaml', new: true },
      { file: 'schemas/Schedule.yaml', delete: true },
      { file: 'types/OrderId.yaml', rename: [{ path: '', to: 'types/ids/OrderId.yaml' }] },
    ]);
    expect(await readText(repo.dir, 'api/orders/clone/cloneOrder.yaml')).toContain('v1.0: LB-3101');
    expect(await readText(repo.dir, 'schemas/Order.yaml')).toContain('../types/ids/OrderId.yaml#/v1.1');
    expect(await readText(repo.dir, 'types/ids/OrderId.yaml')).toContain('to: types/ids/OrderId.yaml');
    expect((await runCli(['check'], repo.dir)).exitCode).toBe(0);

    await rm(join(repo.dir, 'api/orders/listOrders.yaml'));
    const removal = await runCli(['migration', 'capture', '--report', 'json'], repo.dir);
    expect(rules(removal)).toContain('RV-006');
  });

  it('S-06 records a documentation-only change: revisions, annotation endpoints', async () => {
    const repo = await started();
    await edit(repo.dir, 'schemas/Order.yaml', (text) => text.replace('Buyer of the order', 'Who placed the order'));
    await edit(repo.dir, 'openapi.yaml', (text) =>
      text.replace('title: Orders API', 'title: Orders API\n  description: Orders'),
    );
    const captured = await runCli(['migration', 'capture', '--report', 'json'], repo.dir);
    expect(captured.exitCode).toBe(0);
    expect(changesOf(await readText(repo.dir, FILE))).toEqual([
      { file: 'openapi.yaml', add: [{ path: '/info/description', value: 'Orders' }] },
      {
        file: 'schemas/Order.yaml',
        update: [{ path: '/properties/customer/description', value: 'Who placed the order' }],
      },
    ]);
    const apply = data(captured)['apply'];
    expect(apply).toMatchObject({
      endpoints: [{ class: 'annotation' }, { class: 'annotation' }, { class: 'annotation' }],
    });
    expect(await readText(repo.dir, 'schemas/Order.yaml')).toContain('v1.1:');
  });

  it('S-07 stops on a failed precondition with the group, the item, the path and the value at the base', async () => {
    const repo = await started();
    const typo: ChangeGroup = { file: 'schemas/Order.yaml', update: [{ path: '/properties/enabeld', value: true }] };
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, [typo]));
    const failed = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
    expect(failed.exitCode).toBe(1);
    expect(failed.report?.findings[0]).toMatchObject({
      rule: 'RV-019',
      location: { file: FILE, pointer: '/changes/0/update/0', change: { group: 0, list: 'update', index: 0 } },
      actual: { file: 'schemas/Order.yaml', path: '/properties/enabeld' },
    });
    const wrong: ChangeGroup = {
      file: 'schemas/Order.yaml',
      update: [{ path: '/properties/note/type', value: 'string' }],
    };
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, [wrong]));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
  });

  it('S-08 restores a generated file a formatter changed (check RV-016 header, apply --discard)', async () => {
    const repo = await started();
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    await edit(repo.dir, 'api/orders/getOrder.yaml', (text) =>
      text.split('\n').slice(1).join('\n').replace("'400':", '"400":'),
    );
    const check = await runCli(['check', '--report', 'json'], repo.dir);
    expect(check.report?.findings.find((finding) => finding.rule === 'RV-016')).toMatchObject({
      message: { template: 'header' },
      location: { file: 'api/orders/getOrder.yaml' },
    });
    const discard = await runCli(
      ['migration', 'apply', '--discard', 'api/orders/getOrder.yaml', '--report', 'json'],
      repo.dir,
    );
    expect(discard.exitCode).toBe(0);
    expect((await runCli(['check'], repo.dir)).exitCode).toBe(0);
    await edit(repo.dir, 'api/orders/getOrder.yaml', (text) => text.replace('Get an order', 'Fetch an order'));
    const refused = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
    expect(refused.exitCode).toBe(1);
    expect(rules(refused)).toEqual(['RV-016']);
    const dropped = await runCli(['migration', 'apply', '--discard', '--report', 'json'], repo.dir);
    expect(data(dropped)['discarded']).toEqual(['api/orders/getOrder.yaml']);
    expect(await readText(repo.dir, 'api/orders/getOrder.yaml')).toContain('Get an order');
  });

  it('S-09 tidies a hand-edited migration whose add, update and remove cancel out', async () => {
    const repo = await started();
    const history: ChangeGroup[] = [
      {
        file: 'schemas/Order.yaml',
        add: [{ path: '/properties/maxBitrate', value: { type: 'integer', maximum: 10000 } }],
      },
      { file: 'schemas/Money.yaml', update: [{ path: '/properties/currency/maxLength', value: 3 }] },
      { file: 'schemas/Order.yaml', update: [{ path: '/properties/maxBitrate/maximum', value: 8000 }] },
      { file: 'schemas/Order.yaml', remove: [{ path: '/properties/maxBitrate' }] },
    ];
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, history));
    const plan = await runCli(['migration', 'tidy', '--plan', '--report', 'json'], repo.dir);
    expect(plan.exitCode).toBe(0);
    expect(rules(plan)).toEqual(['RV-018']);
    expect(changesOf(await readText(repo.dir, FILE))).toHaveLength(4);
    const tidy = await runCli(['migration', 'tidy', '--report', 'json'], repo.dir);
    expect(data(tidy)).toMatchObject({ changed: true, dropped: 1 });
    expect(changesOf(await readText(repo.dir, FILE))).toEqual([]);
    const minimal = await runCli(['migration', 'tidy', '--report', 'json'], repo.dir);
    expect(data(minimal)['changed']).toBe(false);
  });

  it('S-09 reports the comments of the items tidy dropped or folded away (MCD §9 step 4)', async () => {
    const repo = await started();
    const history: ChangeGroup[] = [
      { file: 'schemas/Money.yaml', update: [{ path: '/properties/currency/maxLength', value: 3 }] },
      { file: 'schemas/Order.yaml', add: [{ path: '/properties/maxBitrate', value: { type: 'integer' } }] },
      { file: 'schemas/Order.yaml', remove: [{ path: '/properties/maxBitrate' }] },
    ];
    const text = migrationText('LB-3101', repo.base, history)
      .replace('  - file: schemas/Money.yaml\n', '  # keep the currency code short\n  - file: schemas/Money.yaml\n')
      .replace(
        '      - path: /properties/maxBitrate\n',
        '      # a probe, removed below\n      - path: /properties/maxBitrate\n',
      );
    expect(text).toContain('# a probe');
    await writeFile(join(repo.dir, FILE), text);
    const plan = await runCli(['migration', 'tidy', '--plan', '--report', 'json'], repo.dir);
    expect(data(plan)['droppedComments']).toEqual([
      { pointer: '/changes/1/add/0', comment: ' a probe, removed below' },
    ]);
    expect(data(plan)['lines']).toContain('comment dropped with /changes/1/add/0: # a probe, removed below');
    const tidy = await runCli(['migration', 'tidy', '--report', 'json'], repo.dir);
    expect(data(tidy)['droppedComments']).toHaveLength(1);
    expect(await readText(repo.dir, FILE)).toContain('# keep the currency code short');
    expect(data(await runCli(['migration', 'tidy', '--report', 'json'], repo.dir))['droppedComments']).toEqual([]);
  });

  it('S-10 status after a stray merge: uncaptured edits, the target changed files the migration touches, next rebase', async () => {
    const repo = await started();
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, S01));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    await repo.commit('LB-3101');
    const clean = await runCli(['migration', 'status', '--report', 'json'], repo.dir);
    expect(data(clean)).toMatchObject({ state: 'up-to-date', next: 'aspec prepare --target @{upstream}' });
    await repo.checkout('main');
    await edit(repo.dir, 'schemas/Order.yaml', (text) => text.replace('Buyer of the order', 'The buyer'));
    await repo.commit('main moves');
    await repo.checkout('feature');
    await repo.merge('main');
    const status = await runCli(['migration', 'status', '--report', 'json'], repo.dir);
    expect(status.exitCode).toBe(1);
    expect(data(status)).toMatchObject({
      state: 'uncaptured',
      uncaptured: ['schemas/Order.yaml'],
      base: { touched: ['schemas/Order.yaml'], upToDate: false },
      next: 'aspec rebase --target @{upstream}',
    });
    expect(rules(status).sort()).toEqual(['RV-009', 'RV-016']);
  });
});
