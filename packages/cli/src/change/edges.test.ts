/**
 * Edge cases of rebase, conflicts and resolve through the CLI and the module: listings outside a rebase, missing
 * migrations, a resolution that does not apply on the target, deleted files, a rebase without an apply record, a
 * branch already moved, and a rebase state whose saved migration is missing, broken or no longer applies.
 */
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { modelFile } from '../../test/support/lint.ts';
import { readText, treeTexts } from '../../test/support/migrate.ts';
import { runCli } from '../../test/support/runCli.ts';
import { aspec, dataOf, migrationValue, openIds, rebaseRepo, recordsOf, rulesOf } from '../../test/support/rebase.ts';
import type { ChangeGroup } from '../migrate/index.ts';
import { readState, REBASE_STATE, stateJson } from './state.ts';

const ORDER = 'schemas/Order.yaml';
const NOTE = '/properties/note';
const MINE: ChangeGroup[] = [{ file: ORDER, add: [{ path: `${NOTE}/description`, value: 'Mine' }] }];
const THEIRS: ChangeGroup[] = [{ file: ORDER, add: [{ path: `${NOTE}/description`, value: 'Theirs' }] }];
const ELSEWHERE: ChangeGroup[] = [{ file: 'schemas/Money.yaml', add: [{ path: '/description', value: 'An amount' }] }];

describe('conflicts and resolve outside a rebase', () => {
  it('lists the open migration and its resolutions after the rebase; resolve without conflicts refuses', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [THEIRS] });
    const [id = ''] = openIds(await aspec(repo, ['rebase', '--target', 'main']));
    await aspec(repo, ['resolve', id, '--drop']);
    expect((await aspec(repo, ['rebase', '--continue'])).exitCode).toBe(0);
    const listed = await aspec(repo, ['conflicts']);
    expect(listed.exitCode).toBe(0);
    expect(dataOf(listed)).toMatchObject({ migration: repo.file, inRebase: false, open: [] });
    expect(recordsOf(listed, 'resolved').map((item) => item['take'])).toEqual(['drop']);
    const again = await aspec(repo, ['resolve', id, '--drop']);
    expect(rulesOf(again)).toEqual(['RB-005 unknown-id']);
    expect(dataOf(again)['remaining']).toEqual([]);
    expect(rulesOf(await aspec(repo, ['resolve', id, '--drop', '--migration', 'migrations/NONE-1.yaml']))).toEqual([
      'MN-002 migration-missing',
    ]);
    expect(rulesOf(await aspec(repo, ['rebase', '--target', 'main', '--migration', 'migrations/NONE-1.yaml']))).toEqual(
      ['MN-002 migration-missing'],
    );
  });
});

describe('conflicts in Markdown', () => {
  it('renders a K4 conflict with its note and without a cause or endpoints', async () => {
    const repo = await rebaseRepo({
      feature: [
        { file: 'schemas/Schedule.yaml', add: [{ path: '/properties/kind', value: { $ref: './Unused.yaml' } }] },
      ],
      target: [[{ file: 'schemas/Unused.yaml', delete: true }]],
      extra: { 'schemas/Unused.yaml': modelFile({ type: 'string' }) },
    });
    expect(rulesOf(await aspec(repo, ['rebase', '--target', 'main']))).toEqual(['RB-001 K4']);
    const md = await runCli(['conflicts', '--report', 'md'], repo.dir);
    expect(md.stdout).toContain('- note: `RF-002');
    expect(md.stdout).not.toContain('- caused by:');
    expect(md.stdout).not.toContain('- endpoints:');
    expect(md.stdout).toContain('- target: absent');
  });
});

describe('rebase edge cases', () => {
  it('--continue reports a migration file removed during the rebase, and a resolution the target cannot take', async () => {
    const repo = await rebaseRepo({
      feature: [{ file: 'schemas/Schedule.yaml', add: [{ path: '/properties/endTs/maxLength', value: 80 }] }],
      target: [[{ file: 'schemas/Schedule.yaml', remove: [{ path: '/properties/endTs' }] }]],
    });
    const started = await aspec(repo, ['rebase', '--target', 'main']);
    expect(rulesOf(started)).toEqual(['RB-001 K2']);
    const text = await readText(repo.dir, repo.file);
    await rm(join(repo.dir, repo.file));
    expect(rulesOf(await aspec(repo, ['rebase', '--continue']))).toEqual(['MN-002 migration-missing']);
    await writeFile(join(repo.dir, repo.file), text);
    const [id = ''] = openIds(started);
    expect((await aspec(repo, ['resolve', id, '--take', 'migration'])).exitCode).toBe(0);
    const refused = await aspec(repo, ['rebase', '--continue']);
    expect(refused.exitCode).toBe(1);
    expect(rulesOf(refused)).toEqual(['RV-019 missing']);
    expect((await readState(repo.dir))?.phase).toBe('conflicts');
  });

  it('commits a deleted file, and restores a missing apply record on --abort', async () => {
    const repo = await rebaseRepo({ feature: [{ file: 'schemas/Schedule.yaml', delete: true }], target: [ELSEWHERE] });
    const run = await aspec(repo, ['rebase', '--target', 'main']);
    expect(run.exitCode, JSON.stringify(run.report?.findings)).toBe(0);
    expect((await repo.git(['ls-tree', '-r', '--name-only', 'HEAD'])).stdout.toString()).not.toContain('Schedule.yaml');
    const other = await rebaseRepo({ feature: MINE, target: [THEIRS] });
    await rm(join(other.dir, '.aspec/applied.json'));
    const before = await treeTexts(other.dir);
    expect((await aspec(other, ['rebase', '--target', 'main'])).exitCode).toBe(7);
    expect((await readState(other.dir))?.saved.get('.aspec/applied.json')).toBeNull();
    expect((await aspec(other, ['rebase', '--abort'])).exitCode).toBe(0);
    expect(await treeTexts(other.dir)).toEqual(before);
    await expect(readText(other.dir, '.aspec/applied.json')).rejects.toThrow();
  });

  it('--continue in the commit phase when the branch already moved only ends the rebase', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [ELSEWHERE] });
    expect((await aspec(repo, ['rebase', '--target', 'main'])).exitCode).toBe(0);
    const head = await repo.rev('HEAD');
    const state = {
      phase: 'commit' as const,
      migration: repo.file,
      target: { ref: 'main', commit: await repo.rev('main') },
      base: repo.base,
      head: await repo.rev('HEAD~1'),
      branch: 'refs/heads/feature',
      strategy: 'rebase' as const,
      saved: new Map(),
      commit: head,
    };
    await writeFile(join(repo.dir, REBASE_STATE), stateJson(state));
    const resumed = await aspec(repo, ['rebase', '--continue']);
    expect(resumed.exitCode).toBe(0);
    expect(dataOf(resumed)['commit']).toBe(head);
    expect(await repo.rev('HEAD')).toBe(head);
    expect(await readState(repo.dir)).toBeUndefined();
  });

  it('continues when the saved migration is missing, broken or no longer applies on the old base', async () => {
    const savedVariants: (Uint8Array | null | undefined)[] = [
      undefined,
      null,
      new TextEncoder().encode('migration: [\n'),
      new TextEncoder().encode(
        'migration: FE-1\ntag: FE-1\ntitle: t\nchanges:\n  - file: schemas/Order.yaml\n    remove:\n      - path: /nothing\n',
      ),
    ];
    for (const saved of savedVariants) {
      const repo = await rebaseRepo({ feature: MINE, target: [THEIRS] });
      const [id = ''] = openIds(await aspec(repo, ['rebase', '--target', 'main']));
      const state = await readState(repo.dir);
      if (state === undefined) throw new Error('no state');
      const map = new Map(state.saved);
      if (saved === undefined) map.delete(repo.file);
      else map.set(repo.file, saved);
      await writeFile(join(repo.dir, REBASE_STATE), stateJson({ ...state, saved: map }));
      await aspec(repo, ['resolve', id, '--take', 'migration']);
      const done = await aspec(repo, ['rebase', '--continue']);
      expect(done.exitCode, JSON.stringify(done.report?.findings)).toBe(0);
      expect((await migrationValue(repo))['base']).toBe(await repo.rev('main'));
    }
  }, 120_000);
});
