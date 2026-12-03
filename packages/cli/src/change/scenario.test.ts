/**
 * The three interactions of test/e2e/SCENARIO.md through the CLI in git sandboxes: T2-like (the target changed other
 * files: the rebase re-applies), T3-like (the same files, different nodes: replayed automatically), T4-like (the same
 * node to another value: K1, resolved with `--take target`, then `--continue`).
 */
import { describe, expect, it } from 'vite-plus/test';
import { readText, treeTexts } from '../../test/support/migrate.ts';
import { aspec, dataOf, migrationValue, openIds, rebaseRepo, recordsOf, rulesOf } from '../../test/support/rebase.ts';
import type { ChangeGroup } from '../migrate/index.ts';

const NOTE = '/properties/note';

const T1: ChangeGroup[] = [
  { file: 'schemas/Order.yaml', add: [{ path: '/properties/trackingNumber', value: { type: 'string' } }] },
];

describe('rebase: the SCENARIO.md interactions', () => {
  it('T2-like: the target changed other files, the rebase re-applies on the target tip', async () => {
    const repo = await rebaseRepo({
      feature: [{ file: 'types/OrderStatus.yaml', add: [{ path: '/description', value: 'Status of an order' }] }],
      target: [[{ file: 'schemas/Money.yaml', add: [{ path: '/description', value: 'An amount' }] }]],
    });
    const run = await aspec(repo, ['rebase', '--target', 'main']);
    expect(run.exitCode, run.stdout).toBe(0);
    expect(dataOf(run)['status']).toBe('rebased');
    const migration = await migrationValue(repo);
    expect(migration['base']).toBe(await repo.rev('main'));
    expect(await readText(repo.dir, 'migrations.yaml')).toContain('TG-1.yaml');
    expect(await readText(repo.dir, 'migrations.yaml')).toContain('FE-1.yaml');
    const checked = await aspec(repo, ['check']);
    expect(
      checked.exitCode,
      JSON.stringify(
        checked.report?.findings.map((item) => [
          item.rule,
          item.message.template,
          item.location,
          item.actual,
          item.expected,
        ]),
      ),
    ).toBe(0);
    expect((await repo.git(['status', '--porcelain'])).stdout.toString()).toBe('');
    const parents = (await repo.git(['log', '-1', '--format=%P'])).stdout.toString().trim();
    expect(parents).toBe(await repo.rev('main'));
  });

  it('T3-like: the same file, different nodes: replayed without a person, versions follow the target', async () => {
    const repo = await rebaseRepo({
      feature: [{ file: 'schemas/Order.yaml', add: [{ path: `${NOTE}/description`, value: 'Delivery instructions' }] }],
      target: [T1],
    });
    const run = await aspec(repo, ['rebase', '--target', 'main']);
    expect(run.exitCode, JSON.stringify(run.report?.findings)).toBe(0);
    const order = await readText(repo.dir, 'schemas/Order.yaml');
    expect(order).toContain('v1.2:');
    expect(order).toContain('trackingNumber');
    expect(order).toContain('Delivery instructions');
    expect((await aspec(repo, ['check'])).exitCode).toBe(0);
    // A rebased branch is not prepared yet (AD §10.1: rebase, then prepare): status must not say merge.
    expect(dataOf(run)['next']).toBe('aspec prepare --target main');
    const status = await aspec(repo, ['migration', 'status', '--target', 'main']);
    expect(dataOf(status)).toMatchObject({ prepared: false, next: 'aspec prepare --target main' });
  });

  it('T4-like: the same node to another value is K1; resolve --take target, then --continue', async () => {
    const repo = await rebaseRepo({
      feature: [
        { file: 'schemas/Order.yaml', add: [{ path: `${NOTE}/description`, value: 'Free-text customer comment' }] },
      ],
      target: [
        [{ file: 'schemas/Order.yaml', add: [{ path: `${NOTE}/description`, value: 'Delivery instructions' }] }],
      ],
    });
    const before = await treeTexts(repo.dir);
    const run = await aspec(repo, ['rebase', '--target', 'main']);
    expect(run.exitCode, JSON.stringify(run.report?.findings)).toBe(7);
    expect(rulesOf(run)).toEqual(['RB-001 K1']);
    expect(dataOf(run)['next']).toBe('aspec conflicts');
    expect(await treeTexts(repo.dir)).toEqual({ ...before });
    const listed = await aspec(repo, ['conflicts']);
    expect(listed.exitCode).toBe(7);
    const [conflict] = recordsOf(listed, 'open');
    expect(conflict).toMatchObject({
      kind: 'K1',
      file: 'schemas/Order.yaml',
      path: `${NOTE}/description`,
      target: 'Delivery instructions',
      migration: 'Free-text customer comment',
      targetMigration: 'TG-1',
    });
    const [id = ''] = openIds(listed);
    const resolved = await aspec(repo, ['resolve', id, '--take', 'target']);
    expect(resolved.exitCode, JSON.stringify(resolved.report?.findings)).toBe(0);
    const waiting = await aspec(repo, ['migration', 'status', '--target', 'main']);
    expect(dataOf(waiting)).toMatchObject({ rebasing: true, next: 'aspec rebase --continue' });
    const done = await aspec(repo, ['rebase', '--continue']);
    expect(done.exitCode, JSON.stringify(done.report?.findings)).toBe(0);
    const migration = await migrationValue(repo);
    expect(migration['resolutions']).toEqual([
      {
        id,
        kind: 'K1',
        file: 'schemas/Order.yaml',
        path: `${NOTE}/description`,
        take: 'target',
        targetMigration: 'TG-1',
      },
    ]);
    expect((await aspec(repo, ['check'])).exitCode).toBe(0);
  });
});
