/**
 * The review hooks of the apply engine: the expected tree of a migration as a store (`diff --migration`,
 * `changelog --migration`) and RV-016 over a revision range (`diff` section 2).
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../support/gitSandbox.ts';
import { migrationText, ordersRepo, readText, SCHEDULE } from '../support/migrate.ts';
import { runCli } from '../support/runCli.ts';
import { fixtureFiles, memoryStore } from '../support/tree.ts';
import { isAspecError } from '../../src/util/index.ts';
import { expectedTreeStore, rangeRecordedChanges } from '../../src/migrate/review.ts';
import type { ChangeGroup, Migration } from '../../src/migrate/types.ts';

const ORDER = 'schemas/Order.yaml';
const DESCRIBE: ChangeGroup = { file: ORDER, add: [{ path: '/description', value: 'An order' }] };
const DECODER = new TextDecoder();

function migration(changes: readonly ChangeGroup[], tag = 'LB-1'): Migration {
  return { migration: tag, tag, title: 'A change', base: 'base', changes };
}

async function text(store: { read(path: string): Promise<Uint8Array | undefined> }, path: string) {
  const bytes = await store.read(path);
  return bytes === undefined ? undefined : DECODER.decode(bytes);
}

describe('expectedTreeStore', () => {
  const files = { ...fixtureFiles('orders/shared'), 'schemas/Schedule.yaml': SCHEDULE, 'README.md': 'readme\n' };

  it('returns the base with the migration applied, deleted files removed and the migration file added', async () => {
    const changes: ChangeGroup[] = [DESCRIBE, { file: 'schemas/Schedule.yaml', delete: true }];
    const store = await expectedTreeStore({ base: memoryStore(files), migration: migration(changes) });
    expect(await text(store, 'README.md')).toBe('readme\n');
    expect(await text(store, ORDER)).toContain('v1.1:');
    expect(await store.read('schemas/Schedule.yaml')).toBeUndefined();
    expect(await text(store, 'migrations.yaml')).toContain('./migrations/LB-1.yaml');
    expect(await text(store, 'migrations/LB-1.yaml')).toContain('tag: LB-1');
  });

  it('returns a base without a manifest as it is', async () => {
    const base = memoryStore({ 'README.md': 'readme\n' });
    expect(await expectedTreeStore({ base, migration: migration([DESCRIBE]) })).toBe(base);
  });

  it('stops with the first finding of a migration that does not apply', async () => {
    const broken = migration([{ file: ORDER, remove: [{ path: '/properties/missing' }] }]);
    const error: unknown = await expectedTreeStore({ base: memoryStore(files), migration: broken }).catch(
      (caught: unknown) => caught,
    );
    expect(isAspecError(error) && error.exitCode).toBe(1);
    expect(isAspecError(error) && error.seed).toMatchObject({ rule: 'RV-019', file: 'migrations/LB-1.yaml' });
  });
});

describe('rangeRecordedChanges', () => {
  it('replays the range on the base and compares the working tree or a head revision', async () => {
    const repo = await ordersRepo();
    await writeFile(join(repo.dir, 'migrations/LB-3101.yaml'), migrationText('LB-3101', repo.base, [DESCRIBE]));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    const range = { cwd: repo.dir, base: repo.base, migrations: ['LB-3101', 'LB-404'] };
    expect(await rangeRecordedChanges(range)).toEqual([]);
    await writeFile(join(repo.dir, ORDER), (await readText(repo.dir, ORDER)).replace('An order', 'Edited'));
    const edited = await rangeRecordedChanges(range);
    expect(edited.map((item) => [item.rule, item.location.file, item.location.pointer])).toEqual([
      ['RV-016', ORDER, '/v1.1/description'],
    ]);
    await repo.commit('edited');
    expect(await rangeRecordedChanges({ ...range, head: 'HEAD' })).toEqual(edited);
  });

  it('returns the findings of a migration that does not replay, and nothing for a base without a tree', async () => {
    const repo = await ordersRepo();
    const broken = migrationText('LB-9', repo.base, [{ file: ORDER, remove: [{ path: '/properties/missing' }] }]);
    await repo.write({ 'migrations/LB-9.yaml': broken });
    const failed = await rangeRecordedChanges({ cwd: repo.dir, base: repo.base, migrations: ['LB-9'] });
    expect(failed.map((item) => item.rule)).toEqual(['RV-019']);
    const fresh = await gitSandbox();
    await fresh.write({ 'contract/openapi.yaml': 'openapi: 3.1.0\n' });
    const contract = await fresh.commit('contract');
    await fresh.write(fixtureFiles('orders/shared'));
    expect(await rangeRecordedChanges({ cwd: fresh.dir, base: contract, migrations: [] })).toEqual([]);
  });
});
