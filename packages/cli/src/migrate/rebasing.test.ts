/**
 * `migration status` and `prepare` while `aspec rebase` is in progress (`.aspec/rebase.json`): they report only the
 * rebase state and the command that moves it on (`aspec conflicts` while blocks are open, `aspec rebase --continue`
 * once they are resolved), never RV-009 for the files the target changed: the rebase is what answers RV-009.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { ordersRepo } from '../../test/support/migrate.ts';
import { aspec, dataOf, openIds, rebaseRepo, rulesOf } from '../../test/support/rebase.ts';

const NOTE = '/properties/note';

async function k1Repo() {
  const repo = await rebaseRepo({
    feature: [{ file: 'schemas/Order.yaml', add: [{ path: `${NOTE}/description`, value: 'Free-text comment' }] }],
    target: [[{ file: 'schemas/Order.yaml', add: [{ path: `${NOTE}/description`, value: 'Delivery instructions' }] }]],
  });
  const run = await aspec(repo, ['rebase', '--target', 'main']);
  expect(run.exitCode).toBe(7);
  return repo;
}

describe('status and prepare during a rebase', () => {
  it('reports the open conflicts and names aspec conflicts, without RV-009', async () => {
    const repo = await k1Repo();
    const status = await aspec(repo, ['migration', 'status', '--target', 'main']);
    expect(rulesOf(status)).toEqual(['RV-020 open']);
    expect(status.exitCode).toBe(7);
    expect(dataOf(status)).toMatchObject({ state: 'rebasing', rebasing: true, conflicts: 1, next: 'aspec conflicts' });
    expect(JSON.stringify(dataOf(status)['lines'])).not.toContain('target changed files');
    const prepare = await aspec(repo, ['prepare', '--target', 'main']);
    expect(rulesOf(prepare)).toEqual(['RV-020 open']);
    expect(prepare.exitCode).toBe(7);
    expect(dataOf(prepare)).toMatchObject({ status: 'refused', next: 'aspec conflicts' });
  });

  it('names aspec rebase --continue once every block is resolved, without RV-009', async () => {
    const repo = await k1Repo();
    const [id = ''] = openIds(await aspec(repo, ['conflicts']));
    expect((await aspec(repo, ['resolve', id, '--take', 'migration'])).exitCode).toBe(0);
    const status = await aspec(repo, ['migration', 'status', '--target', 'main']);
    expect(rulesOf(status)).toEqual([]);
    expect(status.exitCode).toBe(0);
    expect(dataOf(status)).toMatchObject({ state: 'rebasing', conflicts: 0, next: 'aspec rebase --continue' });
    const prepare = await aspec(repo, ['prepare', '--target', 'main']);
    expect(rulesOf(prepare)).toEqual(['RB-003 in-progress']);
    expect(prepare.exitCode).toBe(2);
    expect(dataOf(prepare)).toMatchObject({ status: 'refused', next: 'aspec rebase --continue' });
    expect((await aspec(repo, ['rebase', '--continue'])).exitCode).toBe(0);
    const after = await aspec(repo, ['migration', 'status', '--target', 'main']);
    expect(dataOf(after)).toMatchObject({ rebasing: false, next: 'aspec prepare --target main' });
  });

  it('prepare refuses with RB-003 when the rebase state is there but no migration is open', async () => {
    const repo = await ordersRepo();
    await mkdir(join(repo.dir, '.aspec'), { recursive: true });
    await writeFile(join(repo.dir, '.aspec/rebase.json'), '{}\n');
    const prepare = await aspec(repo, ['prepare']);
    expect(rulesOf(prepare)).toEqual(['RB-003 in-progress']);
    expect(dataOf(prepare)).toMatchObject({ status: 'refused', next: 'aspec rebase --continue' });
  });
});
