/**
 * The open-migration lookup (MCD §5.1) when no target can be resolved, and right after a merge: the migration that
 * came into HEAD through a merge is not open, so on the target branch `migration new` then `capture` work without
 * `--target` (no upstream, upstream set, detached HEAD); a ticket's own migration stays open.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../../test/support/gitSandbox.ts';
import { migrationText, ordersRepo, readText } from '../../test/support/migrate.ts';
import { runCli, type CliRun } from '../../test/support/runCli.ts';
import { GET_ORDER_SUMMARY, SCHEDULE_NOTE, originRepo, ticket } from '../../test/support/workflow.ts';
import { MemoryStore } from '../store/index.ts';
import { isJsonObject, type JsonObject } from '../util/index.ts';
import { openMigrationFiles } from './open.ts';

function data(run: CliRun): JsonObject {
  const value = run.report?.data;
  return value !== undefined && isJsonObject(value) ? value : {};
}

/** `migration new LB-9` then an edit of an endpoint summary captured into it; returns the capture run. */
async function nextTicket(dir: string): Promise<CliRun> {
  expect((await runCli(['migration', 'new', 'LB-9', 'Next'], dir)).exitCode).toBe(0);
  const path = join(dir, 'api/orders/listOrders.yaml');
  await writeFile(
    path,
    (await readText(dir, 'api/orders/listOrders.yaml')).replace(/summary: .*/, 'summary: All orders'),
  );
  return runCli(['migration', 'capture', '--report', 'json'], dir);
}

async function state(dir: string): Promise<JsonObject> {
  return data(await runCli(['migration', 'status', '--report', 'json'], dir));
}

describe('the open migration after a merge', () => {
  it('no upstream: the merged migration is not open, new and capture work, check verifies the merge', async () => {
    const repo = await ordersRepo();
    await repo.git(['branch', '--unset-upstream']);
    await writeFile(join(repo.dir, 'migrations/LB-1.yaml'), migrationText('LB-1', repo.base, SCHEDULE_NOTE));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    await repo.commit('LB-1');
    expect(await state(repo.dir)).toMatchObject({ state: 'up-to-date', migration: { tag: 'LB-1' } });
    await repo.checkout('main');
    await repo.merge('feature');
    expect(await state(repo.dir)).toMatchObject({ state: 'no-migration' });
    const check = await runCli(['check', '--strict', '--report', 'json'], repo.dir);
    expect(check.report?.findings).toEqual([]);
    expect(check.report?.coverage).toContainEqual({ stage: 'recorded-changes', state: 'completed', mandatory: false });
    const capture = await nextTicket(repo.dir);
    expect(capture.exitCode).toBe(0);
    expect(data(capture)).toMatchObject({ migration: 'migrations/LB-9.yaml', files: ['api/orders/listOrders.yaml'] });
    expect(await state(repo.dir)).toMatchObject({ state: 'up-to-date', migration: { tag: 'LB-9' } });
  });

  it('detached HEAD: none open on the merge commit, the ticket migration open on the ticket commit', async () => {
    const repo = await ordersRepo();
    await writeFile(join(repo.dir, 'migrations/LB-1.yaml'), migrationText('LB-1', repo.base, SCHEDULE_NOTE));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    const tip = await repo.commit('LB-1');
    await repo.checkout('main');
    await repo.merge('feature');
    await repo.git(['checkout', '--quiet', '--detach', tip]);
    expect(await state(repo.dir)).toMatchObject({ state: 'up-to-date', migration: { tag: 'LB-1' } });
    await repo.git(['checkout', '--quiet', '--detach', 'main']);
    expect(await state(repo.dir)).toMatchObject({ state: 'no-migration' });
    expect((await nextTicket(repo.dir)).exitCode).toBe(0);
  });

  it('upstream set: merged locally before the push, none open; after the push new and capture work', async () => {
    const repo = await originRepo();
    await ticket(repo, { branch: 'a', tag: 'LB-1', changes: SCHEDULE_NOTE });
    await ticket(repo, { branch: 'b', tag: 'LB-2', changes: GET_ORDER_SUMMARY });
    await repo.checkout('main');
    await repo.merge('a');
    await repo.merge('b');
    expect(await state(repo.dir)).toMatchObject({ state: 'no-migration' });
    await repo.git(['push', '--quiet', 'origin', 'main']);
    expect(await state(repo.dir)).toMatchObject({ state: 'no-migration' });
    expect((await nextTicket(repo.dir)).exitCode).toBe(0);
    expect(await state(repo.dir)).toMatchObject({
      migration: { tag: 'LB-9' },
      next: 'aspec prepare --target @{upstream}',
    });
  });

  it('keeps a migration open without a repository or before the first commit', async () => {
    const store = new MemoryStore({ 'migrations/LB-1.yaml': 'tag: LB-1\n' });
    expect(await openMigrationFiles({ store })).toEqual(['migrations/LB-1.yaml']);
    const empty = await gitSandbox();
    expect(await openMigrationFiles({ store, git: empty })).toEqual(['migrations/LB-1.yaml']);
  });
});
