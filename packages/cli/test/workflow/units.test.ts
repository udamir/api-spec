/**
 * The workflow pieces outside the CLI paths: a migration file changed while prepare ran (RT-005, nothing written),
 * a commit of no paths (only the second parent is new), and the identity fallback when git has none configured.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vite-plus/test';
import { tempDir } from '../support/tempDir.ts';
import { SCHEDULE_NOTE, originRepo, ticket } from '../support/workflow.ts';
import { readManifest } from '../../src/layout/index.ts';
import { CORE_REGISTRY, buildReport } from '../../src/report/index.ts';
import { FsStore } from '../../src/store/index.ts';
import { text } from '../../src/vcs/index.ts';
import { commitPrepared, identityAt, landPrepared } from '../../src/workflow/commit.ts';
import { runPrepare } from '../../src/workflow/prepare.ts';

describe('workflow units', () => {
  it('refuses when the migration file changed while prepare ran (RT-005) and writes nothing', async () => {
    const repo = await originRepo();
    await ticket(repo, { branch: 'a', tag: 'LB-1', changes: SCHEDULE_NOTE });
    const file = join(repo.dir, 'migrations/LB-1.yaml');
    const read = await readManifest(new FsStore(repo.dir));
    if (read.manifest === undefined) throw new Error('no manifest');
    const rules = CORE_REGISTRY;
    const outcome = await runPrepare({
      root: repo.dir,
      git: repo,
      manifest: read.manifest,
      target: 'origin/main',
      rules,
      clock: () => new Date('2026-06-01T00:00:00Z'),
      hooks: {
        check: async () => {
          await writeFile(file, `${await readFile(file, 'utf8')}# edited meanwhile\n`);
          return buildReport({ command: 'check', rules });
        },
        render: () => 'report\n',
      },
    });
    expect(outcome.status).toBe('refused');
    expect(outcome.findings.map((item) => item.rule)).toEqual(['RT-005']);
    expect(outcome.next).toBe('aspec prepare');
    await expect(readFile(join(repo.dir, '.aspec/mr/mr.md'))).rejects.toThrow();
  });

  it('commits no paths with a second parent, and falls back to a neutral identity', async () => {
    const repo = await originRepo();
    const head = await repo.rev();
    await repo.write({ 'README.md': 'moved\n' });
    const other = await repo.commit('other');
    await repo.git(['reset', '--quiet', '--hard', head]);
    const commit = await commitPrepared({
      git: repo,
      head,
      files: new Map(),
      modes: other,
      parents: [head, other],
      message: 'LB-1: t',
      trailers: [],
      identity: { name: 'A', email: 'a@example.invalid', date: '2026-01-01T00:00:00Z' },
    });
    expect(await repo.rev()).toBe(head);
    await landPrepared(repo, { head, commit, paths: [] });
    expect(text(await repo.git(['log', '-1', '--format=%P %T', commit])).trim()).toBe(
      `${head} ${other} ${text(await repo.git(['rev-parse', `${head}^{tree}`])).trim()}`,
    );
    expect(await repo.rev()).toBe(commit);
    const home = await tempDir();
    vi.stubEnv('HOME', home.path);
    vi.stubEnv('XDG_CONFIG_HOME', home.path);
    try {
      await repo.git(['config', '--unset', 'user.name']);
      await repo.git(['config', '--unset', 'user.email']);
      expect(await identityAt(repo, 'D')).toEqual({ name: 'aspec', email: 'aspec@localhost.invalid', date: 'D' });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
