/**
 * Edge cases of capture, the engine, derivation, folding, show, status and `fix --write`.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { endpointFile, modelFile } from '../support/lint.ts';
import { applied, appliedOk, fileText, migrationText, ordersBase, ordersRepo, readText } from '../support/migrate.ts';
import { runCli, type CliRun } from '../support/runCli.ts';
import { DEFAULT_LAYOUT } from '../../src/layout/index.ts';
import { ROOT_CONTEXTS, childContext } from '../../src/oas/index.ts';
import { isJsonObject, type JsonObject } from '../../src/util/index.ts';
import { captureTree, compareFile } from '../../src/migrate/capture.ts';
import { diffContent } from '../../src/migrate/diff.ts';
import type { ExpectedOk } from '../../src/migrate/expected.ts';
import { foldGroups, foldLists } from '../../src/migrate/fold.ts';
import { showElement } from '../../src/migrate/show.ts';
import { REBASE_STATE_FILE } from '../../src/migrate/status.ts';
import { contextResolver } from '../../src/migrate/tidy.ts';

const ENCODER = new TextEncoder();
const ORDER = 'schemas/Order.yaml';
const SCHEDULE = 'schemas/Schedule.yaml';
const SCHEMA = childContext(ROOT_CONTEXTS['schema-model'], 'v1.0', {});
const FILE = 'migrations/LB-3101.yaml';

function edited(expected: ExpectedOk, changes: Readonly<Record<string, string | null>>): Map<string, Uint8Array> {
  const files = new Map(expected.files);
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) files.delete(path);
    else files.set(path, ENCODER.encode(text));
  }
  return files;
}

function data(run: CliRun): JsonObject {
  const value = run.report?.data;
  return value !== undefined && isJsonObject(value) ? value : {};
}

describe('capture edges', () => {
  it('reads working files of any shape and tells formatting from content', async () => {
    const expected = await appliedOk([]);
    const layout = DEFAULT_LAYOUT;
    expect(compareFile(ORDER, ENCODER.encode('- a\n'), { expected, layout }).status).toBe('changed');
    expect(compareFile(ORDER, ENCODER.encode('type: object\n'), { expected, layout }).status).toBe('changed');
    const quoted = fileText(expected, 'api/orders/createOrder.yaml').replace("'201':", '"201":');
    expect(compareFile('api/orders/createOrder.yaml', ENCODER.encode(quoted), { expected, layout }).status).toBe(
      'same',
    );
  });

  it('moves files with self and unresolvable references by content', async () => {
    const node = modelFile({
      type: 'object',
      properties: { next: { $ref: './Node.yaml#/v1.0' }, far: { $ref: 'https://x.test/a.yaml' } },
    });
    const expected = await appliedOk([], await ordersBase({ 'schemas/Node.yaml': node }));
    const moved = fileText(expected, 'schemas/Node.yaml').replace('./Node.yaml#/v1.0', './Node.yaml#/v1.0');
    const result = captureTree({
      expected,
      working: edited(expected, { 'schemas/Node.yaml': null, 'schemas/tree/Node.yaml': moved }),
      layout: DEFAULT_LAYOUT,
    });
    expect(result.groups).toEqual([
      { file: 'schemas/Node.yaml', rename: [{ path: '', to: 'schemas/tree/Node.yaml' }] },
    ]);
  });

  it('refuses key renames onto an existing key or that the working tree did not make', async () => {
    const expected = await appliedOk([]);
    const renamed = fileText(expected, SCHEDULE).replaceAll('endTs', 'endsAt');
    const onto = captureTree({
      expected,
      working: edited(expected, { [SCHEDULE]: renamed }),
      layout: DEFAULT_LAYOUT,
      renames: [`${SCHEDULE}#/properties/endTs=startTs`],
    });
    expect(onto.findings.map((item) => item.rule)).toContain('MN-004');
    const kept = fileText(expected, SCHEDULE).replace('type: object', 'type: object\n  title: S');
    const stays = captureTree({
      expected,
      working: edited(expected, { [SCHEDULE]: kept }),
      layout: DEFAULT_LAYOUT,
      renames: [`${SCHEDULE}#/properties/endTs=endsAt`],
    });
    expect(stays.findings.map((item) => item.rule)).toContain('MN-004');
  });

  it('matches route renames among deleted files of every kind', async () => {
    const expected = await appliedOk([]);
    const route = fileText(expected, 'api/orders/getOrder.yaml').replace(
      'GET /orders/{orderId}',
      'GET /buys/{orderId}',
    );
    const result = captureTree({
      expected,
      working: edited(expected, {
        [SCHEDULE]: null,
        'api/orders/getOrder.yaml': null,
        'api/buys/getOrder.yaml': route,
      }),
      layout: DEFAULT_LAYOUT,
      renames: ['GET /orders/{orderId}=GET /buys/{orderId}'],
    });
    expect(result.groups.map((group) => group.file)).toEqual(['api/orders/getOrder.yaml', SCHEDULE]);
  });

  it('recaptures a renamed key from the base when the file has further edits', async () => {
    const expected = await appliedOk([
      {
        file: SCHEDULE,
        remove: [{ path: '/properties/endTs' }],
        add: [{ path: '/properties/endsAt', value: { type: 'string' } }],
      },
    ]);
    const more = fileText(expected, SCHEDULE).replace('type: object', 'type: object\n  title: Plan');
    const result = captureTree({
      expected,
      working: edited(expected, { [SCHEDULE]: more }),
      layout: DEFAULT_LAYOUT,
      renames: [`${SCHEDULE}#/properties/endTs=endsAt`],
    });
    expect(result.groups).toEqual([
      {
        file: SCHEDULE,
        rename: [{ path: '/properties/endTs', to: 'endsAt' }],
        add: [{ path: '/title', value: 'Plan' }],
      },
    ]);
    expect(result.replaced).toEqual([SCHEDULE]);
  });
});

describe('engine and derivation edges', () => {
  it('reports a failure on a file the migration created without a base value, and leaves a malformed route in place', async () => {
    const result = await applied([
      { file: 'types/Code.yaml', new: true, content: { type: 'string' } },
      { file: 'types/Code.yaml', remove: [{ path: '/nothing' }] },
    ]);
    expect(result.ok ? [] : result.findings.map((item) => item.actual)).toEqual([
      { file: 'types/Code.yaml', path: '/nothing' },
    ]);
    const malformed = await appliedOk([
      { file: 'api/orders/getOrder.yaml', update: [{ path: '/x-aspec-endpoint', value: 'nonsense' }] },
    ]);
    expect(malformed.files.has('api/orders/getOrder.yaml')).toBe(true);
  });

  it('classifies a view used by the root document and in example positions', async () => {
    const view = modelFile({ $ref: './Money.yaml#/v1.0', required: ['amount'] });
    const user = endpointFile('GET /prices', {
      responses: {
        '200': {
          description: 'ok',
          content: { 'application/json': { examples: { one: { $ref: '../../schemas/Price.yaml#/v1.0' } } } },
        },
      },
    });
    const root = fileText(await appliedOk([]), 'openapi.yaml').replace(
      'paths:',
      'components:\n  schemas:\n    P:\n      $ref: schemas/Price.yaml#/v1.0\npaths:',
    );
    const base = await ordersBase({
      'schemas/Price.yaml': view,
      'api/prices/getPrices.yaml': user,
      'openapi.yaml': root,
    });
    const result = await appliedOk(
      [{ file: 'schemas/Price.yaml', add: [{ path: '/description', value: 'Price' }] }],
      base,
    );
    expect(result.derived.versions.find((row) => row.file === 'schemas/Price.yaml')?.move).toBe('revision');
  });

  it('updates a keyed array whole when two elements share an identity', () => {
    const before = { required: ['a', 'a'] };
    expect(diffContent(before, { required: ['a'] }, SCHEMA).lists).toEqual({
      update: [{ path: '/required', value: ['a'] }],
    });
  });
});

describe('fold edges', () => {
  it('refuses to fold onto a node in a way the lists cannot express', () => {
    expect(foldLists({ add: [{ path: '/a', value: 1 }] }, { add: [{ path: '/a', value: 2 }] }, SCHEMA)).toBeUndefined();
    expect(
      foldLists({ update: [{ path: '/a', value: 1 }] }, { add: [{ path: '/a', value: 2 }] }, SCHEMA),
    ).toBeUndefined();
    expect(foldLists({ rename: [{ path: '/a', to: 'b' }] }, { update: [{ path: '/b', value: 2 }] }, SCHEMA)).toEqual({
      rename: [{ path: '/a', to: 'b' }],
      update: [{ path: '/b', value: 2 }],
    });
    expect(foldLists({ remove: [{ path: '/a' }], update: [{ path: '/a', value: 1 }] }, {}, SCHEMA)).toBeUndefined();
  });

  it('has no context for a copy of a missing file outside the tree folders', async () => {
    const contextOf = contextResolver(await ordersBase(), DEFAULT_LAYOUT);
    const groups = [
      { file: 'docs/a.yaml', new: true as const, from: 'docs/b.yaml' },
      { file: 'docs/a.yaml', add: [{ path: '/x', value: 1 }] },
    ];
    expect(foldGroups(groups, contextOf)).toEqual(groups);
  });
});

describe('show edges', () => {
  it('resolves projections into allOf, stops at cycles, falls back to the file for other kinds', async () => {
    const node = modelFile({ type: 'object', properties: { next: { $ref: './Node.yaml#/v1.0' } } });
    const user = endpointFile('GET /nodes', {
      responses: {
        '200': {
          description: 'ok',
          content: { 'application/json': { schema: { $ref: '../../schemas/Node.yaml#/v1.0', description: 'A node' } } },
        },
      },
    });
    const expected = await appliedOk(
      [],
      await ordersBase({ 'schemas/Node.yaml': node, 'api/nodes/getNodes.yaml': user }),
    );
    const shown = await showElement(expected, { selector: 'getNodes', resolved: true }, DEFAULT_LAYOUT);
    expect(shown.ok && shown.document).toContain('allOf:');
    expect(shown.ok && shown.document).toContain("$ref: '#/components/schemas/Node'");
    const model = await showElement(expected, { selector: 'Node', resolved: true }, DEFAULT_LAYOUT);
    expect(model.ok && model.document).toContain('v1.0:');
  });

  it('diffs removed nodes, moved files and cascade changes without a change of their own', async () => {
    const expected = await appliedOk([
      { file: ORDER, remove: [{ path: '/properties/note' }] },
      { file: 'schemas/Money.yaml', rename: [{ path: '', to: 'schemas/money/Money.yaml' }] },
    ]);
    const order = await showElement(expected, { selector: ORDER, diff: true }, DEFAULT_LAYOUT);
    const changes = order.ok ? order.data['changes'] : undefined;
    expect(changes).toContainEqual({
      list: 'remove',
      path: '/properties/note',
      change: { group: 0, list: 'remove', index: 0 },
    });
    const money = await showElement(expected, { selector: 'schemas/money/Money.yaml', diff: true }, DEFAULT_LAYOUT);
    expect(money.ok && money.data).toMatchObject({ from: 'schemas/Money.yaml' });
    const endpoint = await showElement(expected, { selector: 'createOrder', diff: true }, DEFAULT_LAYOUT);
    expect(endpoint.ok && endpoint.data).toMatchObject({
      changes: [{ list: 'update' }, { list: 'update' }, { list: 'add' }],
    });
  });
});

describe('status and fix --write edges', () => {
  it('counts new and deleted files and names check as the next command without a target', async () => {
    const repo = await ordersRepo();
    await repo.git(['branch', '--unset-upstream']);
    await writeFile(
      join(repo.dir, FILE),
      migrationText('LB-3101', repo.base, [{ file: 'types/Code.yaml', new: true, content: { type: 'string' } }]),
    );
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    const status = await runCli(['migration', 'status', '--report', 'json'], repo.dir);
    expect(data(status)).toMatchObject({
      state: 'up-to-date',
      next: 'aspec prepare --target <ref>',
      migration: { changes: 1 },
      base: { target: null },
    });
    const text = await runCli(['migration', 'apply', '--report', 'text'], repo.dir);
    expect(text.stdout).toContain('types/Code.yaml  - -> v1.0  new');
  });

  it('names rebase --continue while a rebase is in progress and no conflict block is open', async () => {
    const repo = await ordersRepo();
    await writeFile(
      join(repo.dir, FILE),
      migrationText('LB-3101', repo.base, [{ file: 'types/Code.yaml', new: true, content: { type: 'string' } }]),
    );
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    const before = await runCli(['migration', 'status', '--report', 'json'], repo.dir);
    expect(data(before)).toMatchObject({ rebasing: false, next: 'aspec prepare --target @{upstream}' });
    await mkdir(join(repo.dir, '.aspec'), { recursive: true });
    await writeFile(join(repo.dir, REBASE_STATE_FILE), '{}\n');
    const during = await runCli(['migration', 'status', '--report', 'json'], repo.dir);
    expect(data(during)).toMatchObject({ rebasing: true, next: 'aspec rebase --continue' });
  });

  it('captures only the named paths and applies with their edits discarded', async () => {
    const repo = await ordersRepo();
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, []));
    await writeFile(join(repo.dir, ORDER), (await readText(repo.dir, ORDER)).replace('Buyer of the order', 'Buyer'));
    const captured = await runCli(['migration', 'capture', ORDER, '--report', 'json'], repo.dir);
    expect(captured.exitCode).toBe(0);
    expect(await readText(repo.dir, ORDER)).toContain('v1.1:');
    await writeFile(
      join(repo.dir, FILE),
      migrationText('LB-3101', repo.base, [{ file: ORDER, remove: [{ path: '/x' }] }]),
    );
    const failing = await runCli(['migration', 'capture', '--report', 'json'], repo.dir);
    expect(failing.exitCode).toBe(1);
    expect(data(failing)).toMatchObject({ captured: 0 });
  });

  it('reports what stops fix --write: no migration, a migration that does not apply, a refused apply, no manifest', async () => {
    const discriminated = (await readText((await ordersRepo()).dir, ORDER)).replace(
      '    note:\n',
      '    kind:\n      oneOf:\n        - $ref: ./Money.yaml#/v1.0\n      discriminator:\n        propertyName: currency\n    note:\n',
    );
    const repo = await ordersRepo({ [ORDER]: discriminated });
    const none = await runCli(['fix', '--write', '--report', 'json'], repo.dir);
    expect(none.report?.findings.map((item) => item.rule)).toContain('MN-002');
    await writeFile(
      join(repo.dir, FILE),
      migrationText('LB-3101', repo.base, [{ file: ORDER, remove: [{ path: '/x' }] }]),
    );
    const failing = await runCli(['fix', '--write', '--report', 'json'], repo.dir);
    expect(failing.report?.findings.map((item) => item.rule)).toContain('RV-019');
    const breaking = {
      file: 'api/orders/createOrder.yaml',
      add: [{ path: '/requestBody/content/application~1json/schema/required/-', value: 'note' }],
    };
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, [breaking]));
    const refused = await runCli(['fix', '--write', '--report', 'json'], repo.dir);
    expect(data(refused)).toMatchObject({ write: { written: false } });
    expect(refused.report?.findings.map((item) => item.rule)).toContain('RV-006');
    await rm(join(repo.dir, 'aspec.yaml'));
    expect((await runCli(['fix', '--write'], repo.dir)).exitCode).toBe(3);
  });
});
