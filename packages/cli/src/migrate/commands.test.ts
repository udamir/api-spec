/**
 * The `migration` subcommands through the CLI: refusals and exit codes (MCD §4, §11), plan mode, `--migration`,
 * `show`, `status`, `capture --no-apply`, `tidy`, `apply --watch`, and `fix --write`.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../../test/support/gitSandbox.ts';
import { migrationText, ordersRepo, readText } from '../../test/support/migrate.ts';
import { fixtureFiles } from '../../test/support/tree.ts';
import { runCli, type CliRun } from '../../test/support/runCli.ts';
import { configureCrashpoints, isJsonObject, type JsonObject } from '../util/index.ts';
import type { ChangeGroup } from './types.ts';
import { writeMigration } from './write.ts';

const FILE = 'migrations/LB-3101.yaml';
const ORDER = 'schemas/Order.yaml';

function data(run: CliRun): JsonObject {
  const value = run.report?.data;
  return value !== undefined && isJsonObject(value) ? value : {};
}

function rules(run: CliRun): string[] {
  return (run.report?.findings ?? []).map((finding) => `${finding.rule} ${finding.message.template}`);
}

async function started(): Promise<Awaited<ReturnType<typeof ordersRepo>>> {
  const repo = await ordersRepo();
  expect((await runCli(['migration', 'new', 'LB-3101', 'Orders change'], repo.dir)).exitCode).toBe(0);
  return repo;
}

async function migrate(repo: { dir: string; base: string }, changes: readonly ChangeGroup[]): Promise<void> {
  await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, changes));
}

describe('migration new', () => {
  it('refuses a missing tag or title (MN-001), a bad tag (RV-004), a second open migration and a merged tag (RV-005)', async () => {
    const repo = await ordersRepo();
    expect(rules(await runCli(['migration', 'new'], repo.dir))).toEqual(['MN-001 missing-tag']);
    expect((await runCli(['migration', 'new', 'LB-1'], repo.dir)).exitCode).toBe(2);
    expect(rules(await runCli(['migration', 'new', 'BASELINE', 't'], repo.dir))).toEqual(['RV-004 baseline-reserved']);
    expect(rules(await runCli(['migration', 'new', 'lower', 't'], repo.dir))).toEqual(['RV-004 tag-pattern']);
    const plan = await runCli(['migration', 'new', 'LB-1', 't', '--plan', '--report', 'json'], repo.dir);
    expect(plan.report?.plan).toMatchObject([{ path: 'migrations/LB-1.yaml', action: 'create' }]);
    expect((await runCli(['migration', 'new', 'LB-1', 't', '--target', 'main'], repo.dir)).exitCode).toBe(0);
    expect(rules(await runCli(['migration', 'new', 'LB-2', 't'], repo.dir))).toEqual(['RV-005 several-open']);
    await repo.write({ 'migrations.yaml': '# Generated\nmigrations:\n  - $ref: ./migrations/LB-1.yaml\n' });
    await repo.commit('merged');
    expect(rules(await runCli(['migration', 'new', 'LB-1', 't', '--target', 'HEAD'], repo.dir))).toEqual([
      'RV-005 tag-merged',
    ]);
  });

  it('starts from HEAD without a target and needs the manifest', async () => {
    const repo = await ordersRepo();
    await repo.git(['branch', '--unset-upstream']);
    const created = await runCli(['migration', 'new', 'LB-9', 'Title', '--report', 'json'], repo.dir);
    expect(data(created)).toMatchObject({ file: 'migrations/LB-9.yaml', target: { ref: 'HEAD', commit: repo.base } });
    await rm(join(repo.dir, 'aspec.yaml'));
    expect((await runCli(['migration', 'new', 'LB-8', 'T'], repo.dir)).exitCode).toBe(3);
    expect((await runCli(['migration', 'status'], repo.dir)).exitCode).toBe(3);
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(3);
  });
});

describe('migration apply', () => {
  it('needs an open migration (MN-002, exit 3), its base (MN-009, exit 3) and no conflict blocks (RV-020, exit 7)', async () => {
    const repo = await ordersRepo();
    const none = await runCli(['migration', 'apply'], repo.dir);
    expect(none.exitCode).toBe(3);
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', '0000000000000000000000000000000000000000', []));
    const missing = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
    expect(missing.exitCode).toBe(3);
    expect(rules(missing)).toEqual(['MN-009 base-missing']);
    const block = `${migrationText('LB-3101', repo.base, [])}conflict:\n  - id: k1\n    kind: K1\n    file: ${ORDER}\n    path: /type\n    change: { group: 0, list: add, index: 0 }\n`;
    await writeFile(join(repo.dir, FILE), block);
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(7);
    await writeFile(join(repo.dir, FILE), 'migration: [\n');
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(1);
  });

  it('refuses a base before init (MN-011, exit 3) in new, apply, status and check; nothing is deleted (migrations-002)', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'contract/openapi.yaml': 'openapi: 3.1.0\n' });
    const contract = await repo.commit('contract');
    await repo.write({ ...fixtureFiles('orders/shared') });
    await repo.commit('init');
    await repo.branch('feature');
    const created = await runCli(['migration', 'new', 'LB-2', 'x', '--target', contract, '--report', 'json'], repo.dir);
    expect(created.exitCode).toBe(3);
    expect(rules(created)).toEqual(['MN-011 base-without-tree']);
    await writeFile(join(repo.dir, 'migrations/LB-2.yaml'), migrationText('LB-2', contract, []));
    const apply = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
    expect(apply.exitCode).toBe(3);
    expect(rules(apply)).toEqual(['MN-011 base-without-tree']);
    expect(await readText(repo.dir, ORDER)).toContain('v1.0:');
    expect((await runCli(['migration', 'status'], repo.dir)).exitCode).toBe(3);
    const check = await runCli(['check', '--report', 'json'], repo.dir);
    expect(check.exitCode).toBe(3);
    expect(rules(check)).toContain('MN-011 base-without-tree');
  });

  it('gates the tag rules (RV-004) and a modified merged migration (RV-005) before writing (migrations-003)', async () => {
    const repo = await ordersRepo();
    await repo.write({
      'migrations/LB-1.yaml': migrationText('LB-1', repo.base, []),
      'migrations.yaml': '# Generated\nmigrations:\n  - $ref: ./migrations/LB-1.yaml\n',
    });
    const base = await repo.commit('LB-1 merged');
    await repo.git(['branch', '-f', 'main', 'HEAD']);
    const group = { file: ORDER, add: [{ path: '/description', value: 'An order' }] };
    const text = writeMigration({ migration: 'LB-3101', tag: 'LB-3101', title: 't', base, changes: [group] });
    const before = await readText(repo.dir, ORDER);
    const cases: readonly [string, readonly string[]][] = [
      [
        text.replace('tag: LB-3101', 'tag: LB-2').replace('migration: LB-3101', 'migration: LB-2'),
        ['RV-004 tag-file-name'],
      ],
      [text.replace('migration: LB-3101', 'migration: LB-2'), ['RV-004 tag-field']],
      [
        text.replace('tag: LB-3101', 'tag: BASELINE').replace('migration: LB-3101', 'migration: BASELINE'),
        ['RV-004 baseline-reserved', 'RV-004 tag-file-name'],
      ],
    ];
    for (const [migration, expected] of cases) {
      await writeFile(join(repo.dir, FILE), migration);
      const apply = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
      expect(apply.exitCode).toBe(1);
      expect(rules(apply)).toEqual(expected);
      expect(await readText(repo.dir, ORDER)).toBe(before);
      expect(await readText(repo.dir, 'migrations.yaml')).not.toContain('LB-3101');
    }
    await writeFile(join(repo.dir, FILE), text);
    await writeFile(join(repo.dir, 'migrations/LB-1.yaml'), migrationText('LB-1', repo.base, [], 'Edited'));
    const modified = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
    expect(modified.exitCode).toBe(1);
    expect(rules(modified)).toEqual(['RV-005 merged-modified']);
    await rm(join(repo.dir, 'migrations/LB-1.yaml'));
    expect(rules(await runCli(['migration', 'apply', '--report', 'json'], repo.dir))).toEqual([
      'RV-005 merged-modified',
    ]);
    expect(await readText(repo.dir, ORDER)).toBe(before);
  });

  it('plans without writing, applies a named migration file, and reports the text summary', async () => {
    const repo = await started();
    await migrate(repo, [{ file: ORDER, add: [{ path: '/description', value: 'An order' }] }]);
    const plan = await runCli(['migration', 'apply', '--plan', '--report', 'json'], repo.dir);
    expect(data(plan)['status']).toBe('planned');
    expect(plan.report?.plan?.map((item) => item.path)).toContain(ORDER);
    expect(await readText(repo.dir, ORDER)).toContain('v1.0:');
    const text = await runCli(['migration', 'apply', '--migration', FILE], repo.dir);
    expect(text.stdout).toContain(`${FILE} applied on ${repo.base.slice(0, 7)}`);
    expect(text.stdout).toContain(`  ${ORDER}  v1.0 -> v1.1  revision`);
    expect(text.stdout).toContain(
      'endpoints: 3 changed (0 breaking, 0 risky, 0 deprecated, 0 non-breaking, 3 annotation)',
    );
    const md = await runCli(['migration', 'apply', '--report', 'md'], repo.dir);
    expect(md.stdout).toContain('up to date');
    expect(rules(await runCli(['migration', 'apply', '--migration', 'migrations/NOPE.yaml'], repo.dir))).toEqual([
      'MN-002 migration-missing',
    ]);
  });

  it('refuses a migration that adds a blocking finding the base did not have', async () => {
    const repo = await started();
    await migrate(repo, [{ file: ORDER, add: [{ path: '/properties/broken', value: { $ref: './Missing.yaml' } }] }]);
    const refused = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
    expect(refused.exitCode).toBe(1);
    expect(refused.report?.findings[0]).toMatchObject({
      rule: 'RF-002',
      location: { file: ORDER, change: { group: 0, list: 'add', index: 0 } },
    });
  });

  it('recovers an interrupted apply before capture compares the tree, so the migration keeps its changes', async () => {
    const repo = await started();
    const changes: ChangeGroup[] = [{ file: 'schemas/Money.yaml', add: [{ path: '/description', value: 'Changed' }] }];
    await migrate(repo, changes);
    const before = await readText(repo.dir, FILE);
    const tree = await readText(repo.dir, 'api/orders/createOrder.yaml');
    const crashedApply = async (): Promise<string[]> => {
      configureCrashpoints({ names: new Set(['txn-op-3']), mode: 'throw' });
      try {
        return rules(await runCli(['migration', 'apply', '--report', 'json'], repo.dir));
      } finally {
        configureCrashpoints(undefined);
      }
    };
    expect(await crashedApply()).toEqual(['RT-001 exception']);
    expect(await readText(repo.dir, 'api/orders/createOrder.yaml')).not.toBe(tree);
    const captured = await runCli(['migration', 'capture', '--no-apply', '--report', 'json'], repo.dir);
    expect(rules(captured)).toEqual(['MN-010 rolled-back', 'RT-007 recovered']);
    expect(captured.exitCode).toBe(1);
    expect(await readText(repo.dir, FILE)).toBe(before);
    expect(await readText(repo.dir, 'api/orders/createOrder.yaml')).toBe(tree);
    expect(await crashedApply()).toEqual(['RT-001 exception']);
    const applied = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
    expect(rules(applied)).toContain('RT-007 recovered');
    expect(applied.exitCode).toBe(0);
    expect(await readText(repo.dir, 'schemas/Money.yaml')).toContain('Changed');
  });

  it('reads the base with its own manifest: an endpoint folder changed without moving the files removes endpoints (RV-006)', async () => {
    const repo = await ordersRepo();
    const manifest = await readText(repo.dir, 'aspec.yaml');
    await repo.write({ 'aspec.yaml': `${manifest}apiFolder: /endpoints\n` });
    await repo.commit('endpoint folder');
    expect((await runCli(['migration', 'new', 'LB-3101', 'Orders change'], repo.dir)).exitCode).toBe(0);
    const root = await readText(repo.dir, 'openapi.yaml');
    const refused = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
    expect(refused.exitCode).toBe(1);
    expect(rules(refused)).toContain('RV-006 breaking');
    expect(await readText(repo.dir, 'openapi.yaml')).toBe(root);
    const checked = await runCli(['check', '--report', 'json'], repo.dir);
    expect(rules(checked)).toContain('RV-006 breaking');
  });

  it('ignores operating-system droppings in tree folders: no RV-014 or RV-016, apply is not blocked', async () => {
    const repo = await started();
    await writeFile(join(repo.dir, 'api/.DS_Store'), 'finder');
    await writeFile(join(repo.dir, 'schemas/Order.yaml~'), 'backup');
    await migrate(repo, [{ file: ORDER, add: [{ path: '/description', value: 'An order' }] }]);
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    const check = await runCli(['check', '--report', 'json'], repo.dir);
    expect(rules(check)).toEqual([]);
    expect(check.exitCode).toBe(0);
  });

  it('refuses a root rename to a name check would refuse (TR-003) or one colliding after case folding (TR-004)', async () => {
    const repo = await started();
    await migrate(repo, [{ file: 'schemas/Schedule.yaml', rename: [{ path: '', to: 'schemas/CON.yaml' }] }]);
    const reserved = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
    expect(reserved.exitCode).toBe(5);
    expect(await readText(repo.dir, 'schemas/Schedule.yaml')).toContain('startTs');
    expect(rules(reserved)).toContain('TR-003 name-encoding');
    await migrate(repo, [{ file: 'schemas/Schedule.yaml', rename: [{ path: '', to: 'schemas/order.yaml' }] }]);
    const twin = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
    expect(twin.exitCode).toBe(1);
    expect(rules(twin).some((rule) => rule.startsWith('TR-004'))).toBe(true);
    await migrate(repo, [{ file: 'schemas/Schedule.yaml', rename: [{ path: '', to: 'schemas/SCHEDULE.yaml' }] }]);
    const renamed = await runCli(['migration', 'apply'], repo.dir);
    expect(renamed.exitCode).toBe(0);
    expect(await readText(repo.dir, 'schemas/SCHEDULE.yaml')).toContain('startTs');
    expect((await runCli(['check'], repo.dir)).exitCode).toBe(0);
  });

  it('refuses a .git path segment in any case for rename targets, new files and file: (migrations-004)', async () => {
    const repo = await started();
    const schedule = await readText(repo.dir, 'schemas/Schedule.yaml');
    const refused: readonly ChangeGroup[][] = [
      [{ file: 'schemas/Schedule.yaml', rename: [{ path: '', to: 'schemas/.git/Schedule.yaml' }] }],
      [{ file: 'schemas/Schedule.yaml', rename: [{ path: '', to: 'schemas/.GIT/Schedule.yaml' }] }],
      [{ file: 'types/.git/x.yaml', new: true, content: { type: 'string' } }],
      [{ file: 'types/sub/.Git/x.yaml', new: true, content: { type: 'string' } }],
      [{ file: '.git/config', add: [{ path: '/x', value: 1 }] }],
    ];
    for (const changes of refused) {
      await migrate(repo, changes);
      const apply = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
      expect(apply.exitCode, JSON.stringify(changes)).toBe(1);
      expect(rules(apply)).toEqual(['RV-013 bad-file']);
    }
    expect(await readText(repo.dir, 'schemas/Schedule.yaml')).toBe(schedule);
    // a file someone put under a .git folder inside a tree folder is no tree file: git would not track it
    await repo.write({ 'schemas/.git/Stray.yaml': 'v1.0: {}\nmigrations: {}\n' });
    await migrate(repo, []);
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    expect(rules(await runCli(['check', '--report', 'json'], repo.dir))).toEqual([]);
  });

  it('re-applies on every save of the migration and stops on an uncaptured tree edit (--watch, MN-007)', async () => {
    const repo = await started();
    const watching = runCli(['migration', 'apply', '--watch', '--report', 'json'], repo.dir);
    await new Promise((resolve) => setTimeout(resolve, 400));
    await migrate(repo, [{ file: ORDER, add: [{ path: '/description', value: 'An order' }] }]);
    await waitFor(async () => (await readText(repo.dir, ORDER)).includes('v1.1:'));
    await writeFile(
      join(repo.dir, 'schemas/Money.yaml'),
      (await readText(repo.dir, 'schemas/Money.yaml')).replace('minLength: 3', 'minLength: 2'),
    );
    const stopped = await watching;
    expect(stopped.exitCode).toBe(1);
    expect(rules(stopped)).toEqual(['MN-007 uncaptured']);
    expect(data(stopped)).toMatchObject({ watch: true, stopped: 'edits' });
    expect(stopped.stdout).toContain('applied on');
  }, 30_000);
});

async function waitFor(test: () => Promise<boolean>): Promise<void> {
  for (let round = 0; round < 100; round++) {
    if (await test()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('timed out');
}

describe('migration capture, tidy, show, status', () => {
  it('captures in plan mode, or without applying', async () => {
    const repo = await started();
    await writeFile(join(repo.dir, ORDER), (await readText(repo.dir, ORDER)).replace('Buyer of the order', 'Buyer'));
    const plan = await runCli(['migration', 'capture', '--plan', '--report', 'json'], repo.dir);
    expect(data(plan)).toMatchObject({ captured: 1, written: false });
    expect(await readText(repo.dir, FILE)).toContain('changes: []');
    const noApply = await runCli(['migration', 'capture', ORDER, '--no-apply', '--report', 'json'], repo.dir);
    expect(data(noApply)).toMatchObject({ captured: 1, written: true });
    expect(await readText(repo.dir, ORDER)).toContain('v1.0:');
    const status = await runCli(['migration', 'status', '--report', 'json'], repo.dir);
    expect(data(status)).toMatchObject({
      state: 'stale',
      next: 'aspec migration apply',
      migration: { groups: 1, changes: 1 },
    });
    // the migration changed since it was last applied: capture refuses until it is applied (MN-012)
    const unapplied = await runCli(['migration', 'capture', '--report', 'json'], repo.dir);
    expect(unapplied.exitCode).toBe(1);
    expect(rules(unapplied)).toEqual(['MN-012 changed']);
    expect(unapplied.report?.findings[0]?.remediation.command).toBe('aspec migration apply');
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    await writeFile(join(repo.dir, ORDER), 'x: [\n');
    const unparsable = await runCli(['migration', 'capture'], repo.dir);
    expect(unparsable.exitCode).toBe(1);
    expect(rules(unparsable)).toContain('MN-005 unparsable');
  });

  it('refuses to capture while the migration changed since it was last applied (MN-012, D3)', async () => {
    const repo = await started();
    const group = { file: ORDER, add: [{ path: '/description', value: 'An order' }] };
    await migrate(repo, [group]);
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    await migrate(repo, [group, { file: ORDER, add: [{ path: '/title', value: 'Order' }] }]);
    const text = await readText(repo.dir, FILE);
    const refused = await runCli(['migration', 'capture', '--report', 'json'], repo.dir);
    expect(rules(refused)).toEqual(['MN-012 changed']);
    expect(await readText(repo.dir, FILE)).toBe(text);
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    expect((await runCli(['migration', 'capture'], repo.dir)).exitCode).toBe(0);
    // a migration capture wrote and whose apply was refused shows in the tree: capturing again is fine
    const order = await readText(repo.dir, ORDER);
    const broken = order.replace('    note:\n', '    broken:\n      $ref: ./Missing.yaml\n    note:\n');
    await writeFile(join(repo.dir, ORDER), broken);
    expect((await runCli(['migration', 'capture'], repo.dir)).exitCode).toBe(1);
    await writeFile(join(repo.dir, ORDER), order);
    const again = await runCli(['migration', 'capture', '--report', 'json'], repo.dir);
    expect(again.exitCode, JSON.stringify(rules(again))).toBe(0);
    // without an applied record: a committed migration is taken as applied, an uncommitted edit of it is not
    await repo.commit('applied');
    await rm(join(repo.dir, '.aspec'), { recursive: true, force: true });
    expect((await runCli(['migration', 'capture'], repo.dir)).exitCode).toBe(0);
    await migrate(repo, [group]);
    expect(rules(await runCli(['migration', 'capture', '--report', 'json'], repo.dir))).toEqual(['MN-012 changed']);
    // a committed migration that does not apply: capture reports why
    await migrate(repo, [{ file: ORDER, remove: [{ path: '/nope' }] }]);
    await repo.commit('broken');
    await rm(join(repo.dir, '.aspec'), { recursive: true, force: true });
    expect(rules(await runCli(['migration', 'capture', '--report', 'json'], repo.dir))).toEqual(['RV-019 missing']);
  });

  it('captures a property inserted mid-map as an add that apply appends (D2)', async () => {
    const repo = await started();
    const text = (await readText(repo.dir, ORDER)).replace(
      '    status:\n',
      '    region:\n      type: string\n    status:\n',
    );
    await writeFile(join(repo.dir, ORDER), text);
    const captured = await runCli(['migration', 'capture', '--report', 'json'], repo.dir);
    expect(captured.exitCode).toBe(0);
    expect(rules(captured)).toEqual([]);
    expect(await readText(repo.dir, FILE)).toContain('path: /properties/region');
    const order = await readText(repo.dir, ORDER);
    expect(order.indexOf('region:')).toBeGreaterThan(order.indexOf('note:'));
    expect((await runCli(['check'], repo.dir)).exitCode).toBe(0);
  });

  it('captures a git mv to another folder depth as one root rename and re-bases its references (migrations-005)', async () => {
    for (const renames of [[], ['--rename', `${ORDER}=schemas/sales/Order.yaml`]]) {
      const repo = await started();
      await mkdir(join(repo.dir, 'schemas/sales'));
      await repo.git(['mv', ORDER, 'schemas/sales/Order.yaml']);
      const captured = await runCli(['migration', 'capture', ...renames, '--report', 'json'], repo.dir);
      expect(captured.exitCode, JSON.stringify(rules(captured))).toBe(0);
      expect(await readText(repo.dir, FILE)).toContain('to: schemas/sales/Order.yaml');
      expect(await readText(repo.dir, FILE)).not.toContain('update:');
      expect(await readText(repo.dir, 'schemas/sales/Order.yaml')).toContain('../../types/OrderId.yaml');
      expect(await readText(repo.dir, 'api/orders/getOrder.yaml')).toContain('schemas/sales/Order.yaml');
      const check = await runCli(['check', '--report', 'json'], repo.dir);
      expect(check.exitCode, JSON.stringify(rules(check))).toBe(0);
    }
  });

  it('shows a file, an endpoint resolved, a diff and the base', async () => {
    const repo = await started();
    await migrate(repo, [{ file: ORDER, add: [{ path: '/properties/flag', value: { type: 'boolean' } }] }]);
    const file = await runCli(['migration', 'show', 'Order'], repo.dir);
    expect(file.stdout).toContain('flag:');
    const resolved = await runCli(['migration', 'show', 'GET /orders/{orderId}', '--resolved'], repo.dir);
    expect(resolved.stdout).toContain('flag:');
    expect(resolved.stdout).not.toContain('$ref: ../../schemas/Order.yaml');
    const diff = await runCli(['migration', 'show', ORDER, '--diff', '--report', 'json'], repo.dir);
    expect(diff.stdout).toContain('path: /properties/flag');
    expect(data(diff)).toMatchObject({
      file: ORDER,
      changes: [{ list: 'add', path: '/properties/flag', change: { group: 0, list: 'add', index: 0 } }],
    });
    const base = await runCli(['migration', 'show', 'getOrder', '--at', 'base'], repo.dir);
    expect(base.stdout).toContain('v1.0: BASELINE');
    const missing = await runCli(['migration', 'show', 'Nothing'], repo.dir);
    expect(missing.exitCode).toBe(3);
    await migrate(repo, [{ file: ORDER, remove: [{ path: '/nothing' }] }]);
    expect((await runCli(['migration', 'show', 'Order'], repo.dir)).exitCode).toBe(1);
  });

  it('shows created and deleted files in a diff', async () => {
    const repo = await started();
    await migrate(repo, [
      { file: 'schemas/Schedule.yaml', delete: true },
      { file: 'types/Code.yaml', new: true, content: { type: 'string' } },
    ]);
    expect((await runCli(['migration', 'show', 'schemas/Schedule.yaml', '--diff'], repo.dir)).stdout).toContain(
      'delete: true',
    );
    expect((await runCli(['migration', 'show', 'Code', '--diff'], repo.dir)).stdout).toContain('new: true');
  });

  it('reports the status of every state and refuses a tidy that is not equivalent', async () => {
    const repo = await ordersRepo();
    const none = await runCli(['migration', 'status', '--report', 'json'], repo.dir);
    expect(data(none)).toMatchObject({ state: 'no-migration', next: 'aspec migration new <tag> "<title>"' });
    expect(none.exitCode).toBe(0);
    await writeFile(join(repo.dir, FILE), 'migration: [\n');
    expect(data(await runCli(['migration', 'status', '--report', 'json'], repo.dir))).toMatchObject({
      state: 'invalid',
    });
    await migrate(repo, [{ file: ORDER, remove: [{ path: '/nothing' }] }]);
    const failing = await runCli(['migration', 'status', '--report', 'json'], repo.dir);
    expect(data(failing)).toMatchObject({ state: 'failing', next: `edit ${FILE}, then aspec migration apply` });
    const refusedTidy = await runCli(['migration', 'tidy', '--report', 'json'], repo.dir);
    expect(refusedTidy.exitCode).toBe(1);
    expect(rules(refusedTidy)).toEqual(['RV-019 missing']);
    expect(data(refusedTidy)).toMatchObject({ evaluated: false, lines: [] });
    expect((await runCli(['migration', 'tidy'], repo.dir)).stdout).not.toContain('already minimal');
    const conflict = `${migrationText('LB-3101', repo.base, [])}conflict:\n  - id: k1\n    kind: K1\n    file: ${ORDER}\n    path: /type\n    change: { group: 0, list: add, index: 0 }\n`;
    await writeFile(join(repo.dir, FILE), conflict);
    const conflicts = await runCli(['migration', 'status', '--target', 'main', '--report', 'json'], repo.dir);
    expect(conflicts.exitCode).toBe(7);
    expect(data(conflicts)).toMatchObject({ next: 'aspec resolve', conflicts: 1 });
    expect(conflicts.stdout).toContain('next: aspec resolve');
  });
});

describe('fix --write', () => {
  it('captures the planned fixes into the migration as noted groups and re-applies', async () => {
    const discriminated = (await readText((await ordersRepo()).dir, ORDER)).replace(
      '    note:\n',
      '    kind:\n      oneOf:\n        - $ref: ./Money.yaml#/v1.0\n      discriminator:\n        propertyName: currency\n    note:\n',
    );
    const repo = await ordersRepo({ [ORDER]: discriminated });
    expect((await runCli(['migration', 'new', 'LB-3101', 'Fixes'], repo.dir)).exitCode).toBe(0);
    const fixed = await runCli(['fix', '--write', '--only', 'SC-011', '--report', 'json'], repo.dir);
    expect(data(fixed)).toMatchObject({ write: { written: true, fixes: 1, migration: FILE } });
    expect(await readText(repo.dir, FILE)).toContain('note: fix SC-011');
    expect(await readText(repo.dir, ORDER)).toContain('mapping:');
    const again = await runCli(['fix', '--write', '--report', 'json'], repo.dir);
    expect(data(again)).toMatchObject({ write: { written: false, fixes: 0 } });
  });
});
