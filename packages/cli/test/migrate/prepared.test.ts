/** `isPrepared` and `changedFromCommit`: what `migration status` reports as `merge`. */
import { describe, expect, it } from 'vite-plus/test';
import { SCHEDULE_NOTE, originRepo, prepare, ticket } from '../support/workflow.ts';
import { DEFAULT_LAYOUT, readManifest } from '../../src/layout/index.ts';
import { FsStore } from '../../src/store/index.ts';
import { computeExpected } from '../../src/migrate/expected.ts';
import { openMigration } from '../../src/migrate/open.ts';
import { changedFromCommit, isPrepared } from '../../src/migrate/prepared.ts';

describe('isPrepared', () => {
  it('needs the prepare commit of the migration for the tip, holding the migration and the tree', async () => {
    const repo = await originRepo();
    await ticket(repo, { branch: 'a', tag: 'LB-1', changes: SCHEDULE_NOTE });
    const manifest = (await readManifest(new FsStore(repo.dir))).manifest;
    const open = await openMigration({ store: new FsStore(repo.dir), git: repo, file: 'migrations/LB-1.yaml' });
    if (manifest === undefined || !open.ok) throw new Error('fixture');
    const expected = await computeExpected({ git: repo, migration: open.migration, file: open.file, manifest });
    if (!expected.ok) throw new Error('fixture');
    const target = { ref: 'origin/main', commit: repo.base };
    const input = { git: repo, expected, migration: open, target, layout: DEFAULT_LAYOUT };
    expect(await isPrepared(input)).toBe(false);
    expect((await prepare(repo)).exitCode).toBe(0);
    expect(await isPrepared(input)).toBe(true);
    expect(await isPrepared({ ...input, migration: { ...open, text: `${open.text}# more\n` } })).toBe(false);
    expect(await isPrepared({ ...input, migration: { ...open, migration: { ...open.migration, tag: 'LB-2' } } })).toBe(
      false,
    );
    const elsewhere = await repo.commit('elsewhere');
    expect(await isPrepared(input)).toBe(false);
    await repo.git(['checkout', '--quiet', '--orphan', 'orphan']);
    await repo.git(['rm', '-r', '--quiet', '--cached', '.']);
    expect(await isPrepared(input)).toBe(false);
    await repo.write({ 'other.txt': 'x\n' });
    const unrelated = await repo.commit('unrelated');
    expect(await isPrepared({ ...input, target: { ref: 'x', commit: elsewhere } })).toBe(false);
    const files = new Map<string, Uint8Array | null>([['other.txt', null]]);
    expect(await changedFromCommit({ git: repo, commit: unrelated, files, layout: DEFAULT_LAYOUT })).toContain(
      'other.txt',
    );
  });
});
