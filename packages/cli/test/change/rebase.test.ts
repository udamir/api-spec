/**
 * `aspec rebase`, `conflicts` and `resolve` through the CLI in git sandboxes: both strategies give byte-identical trees,
 * K3, K4 and K5 found and resolved, every resolve choice, repeated rebases keep conflict ids, `--abort` restores the
 * branch, refusals (rebase in progress, none in progress, detached HEAD, no target, dirty tree, uncaptured edits), and
 * crash safety at every boundary of the transactions a rebase writes.
 */
import { chmod, lstat, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { readText, treeTexts } from '../support/migrate.ts';
import {
  applyAndCommit,
  aspec,
  dataOf,
  migrationValue,
  openIds,
  parentsOf,
  rebaseRepo,
  recordsOf,
  rulesOf,
  type RebaseRepo,
} from '../support/rebase.ts';
import { runCli } from '../support/runCli.ts';
import { cliRegistry } from '../../src/cli/catalog.ts';
import { readManifest } from '../../src/layout/index.ts';
import type { Stage } from '../../src/lint/index.ts';
import { createFinding } from '../../src/report/index.ts';
import type { ChangeGroup } from '../../src/migrate/index.ts';
import { FsStore } from '../../src/store/index.ts';
import { commitCrashpoints, recoverTransactions } from '../../src/txn/index.ts';
import { CrashpointError, configureCrashpoints } from '../../src/util/index.ts';
import { abortRebase, continueRebase, startRebase, type RebaseInput } from '../../src/change/rebase.ts';
import { readState, REBASE_STATE } from '../../src/change/state.ts';

afterEach(() => {
  configureCrashpoints(undefined);
});

const ORDER = 'schemas/Order.yaml';
const NOTE = '/properties/note';

const MINE: ChangeGroup[] = [
  { file: ORDER, add: [{ path: `${NOTE}/description`, value: 'Free-text customer comment' }] },
];
const THEIRS: ChangeGroup[] = [{ file: ORDER, add: [{ path: `${NOTE}/description`, value: 'Delivery instructions' }] }];
const ELSEWHERE: ChangeGroup[] = [{ file: 'schemas/Money.yaml', add: [{ path: '/description', value: 'An amount' }] }];

/** A next version of `GET /orders/{orderId}` (with a description) and the deprecation of v1. */
function version(file: string, description: string): ChangeGroup[] {
  return [
    {
      file,
      new: true,
      from: 'api/orders/getOrder.yaml',
      update: [{ path: '/x-aspec-endpoint', value: 'GET /v2/orders/{orderId}' }],
      add: [{ path: '/description', value: description }],
    },
    { file: 'api/orders/getOrder.yaml', add: [{ path: '/deprecated', value: true }] },
  ];
}

async function input(repo: RebaseRepo, extra: Partial<RebaseInput> = {}): Promise<RebaseInput> {
  const manifest = (await readManifest(new FsStore(repo.dir))).manifest;
  if (manifest === undefined) throw new Error('no manifest');
  return { root: repo.dir, git: { cwd: repo.dir }, manifest, target: 'main', ...extra };
}

async function treeOf(repo: RebaseRepo, revision: string): Promise<string> {
  return (await repo.git(['rev-parse', `${revision}^{tree}`])).stdout.toString().trim();
}

describe('rebase: strategies and git', () => {
  it('commits one commit on the target tip, or a merge commit with the same tree, never pushing', async () => {
    const one = await rebaseRepo({ feature: MINE, target: [ELSEWHERE] });
    const two = await rebaseRepo({ feature: MINE, target: [ELSEWHERE] });
    const rebased = await aspec(one, ['rebase', '--target', 'main']);
    const merged = await aspec(two, ['rebase', '--target', 'main', '--strategy', 'merge']);
    expect([rebased.exitCode, merged.exitCode]).toEqual([0, 0]);
    expect(await treeOf(one, 'HEAD')).toBe(await treeOf(two, 'HEAD'));
    expect(await treeTexts(one.dir)).toEqual(await treeTexts(two.dir));
    expect(await parentsOf(one)).toEqual([await one.rev('main')]);
    expect(await parentsOf(two)).toEqual([await two.rev('feature@{1}'), await two.rev('main')]);
    const message = (await one.git(['log', '-1', '--format=%B'])).stdout.toString();
    expect(message).toContain('FE-1: A change');
    expect(message).toContain('Aspec-Tag: FE-1');
    expect(message).toContain(`Aspec-Rebased-Onto: ${await one.rev('main')}`);
    expect(message).not.toContain('Aspec-Target');
    expect(dataOf(rebased)).toMatchObject({
      status: 'rebased',
      strategy: 'rebase',
      replay: { R4: 1 },
      next: 'aspec prepare --target main',
    });
    expect(dataOf(merged)['strategy']).toBe('merge');
    expect(await readState(one.dir)).toBeUndefined();
    const again = await aspec(one, ['rebase', '--target', 'main']);
    expect(again.exitCode).toBe(0);
    expect(rulesOf(again)).toEqual(['RB-002 up-to-date']);
    expect(dataOf(again)['status']).toBe('up-to-date');
  });

  it('keeps the branch files outside the tree with both strategies, and the target ones', async () => {
    for (const strategy of ['rebase', 'merge']) {
      const repo = await rebaseRepo({ feature: MINE, target: [ELSEWHERE], extra: { 'docs/gone.md': 'old\n' } });
      await writeFile(join(repo.dir, 'NOTES.md'), 'branch notes\n');
      await writeFile(join(repo.dir, 'SAME.md'), 'both\n');
      await repo.remove(['docs/gone.md']);
      await repo.commit('notes');
      await repo.checkout('main');
      await writeFile(join(repo.dir, 'README.md'), 'target readme\n');
      await writeFile(join(repo.dir, 'SAME.md'), 'both\n');
      await repo.commit('readme');
      await repo.checkout('feature');
      const old = await repo.rev();
      const run = await aspec(repo, ['rebase', '--target', 'main', '--strategy', strategy]);
      expect(run.exitCode).toBe(0);
      const listed = (await repo.git(['ls-tree', '-r', '--name-only', 'HEAD'])).stdout.toString().split('\n');
      expect(listed).toContain('NOTES.md');
      expect(listed).toContain('README.md');
      expect(listed).not.toContain('docs/gone.md');
      expect(await readText(repo.dir, 'NOTES.md')).toBe('branch notes\n');
      expect(await readText(repo.dir, 'README.md')).toBe('target readme\n');
      expect((await repo.git(['diff', '--name-only', old, 'HEAD', '--', 'NOTES.md'])).stdout.toString()).toBe('');
      expect((await repo.git(['status', '--porcelain'])).stdout.toString()).toBe('');
    }
  });

  it('refuses before writing anything when the branch and the target changed a file outside the tree', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [ELSEWHERE], extra: { 'NOTES.md': 'notes\n' } });
    await writeFile(join(repo.dir, 'NOTES.md'), 'branch notes\n');
    await repo.commit('notes');
    await repo.checkout('main');
    await writeFile(join(repo.dir, 'NOTES.md'), 'target notes\n');
    await repo.commit('notes');
    await repo.checkout('feature');
    const head = await repo.rev();
    const run = await aspec(repo, ['rebase', '--target', 'main']);
    expect(run.exitCode).toBe(1);
    expect(rulesOf(run)).toEqual(['RB-004 committed']);
    expect(run.report?.findings[0]?.actual).toEqual(['NOTES.md']);
    expect(await repo.rev()).toBe(head);
    expect(await readState(repo.dir)).toBeUndefined();
    expect((await repo.git(['status', '--porcelain'])).stdout.toString()).toBe('');
  });

  it('measures the branch files from the migration base when the branch and the target share no history', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [ELSEWHERE] });
    await repo.git(['checkout', '--quiet', '--orphan', 'loose']);
    await writeFile(join(repo.dir, 'NOTES.md'), 'loose notes\n');
    await repo.commit('loose copy');
    const run = await aspec(repo, ['rebase', '--target', 'main']);
    expect(run.exitCode).toBe(0);
    expect(await readText(repo.dir, 'NOTES.md')).toBe('loose notes\n');
  });
});

describe('rebase: file modes', () => {
  it('writes the target executables and symbolic links with their git mode', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [ELSEWHERE] });
    await repo.checkout('main');
    await repo.write({ 'scripts/release.sh': '#!/bin/sh\necho release\n' });
    await chmod(join(repo.dir, 'scripts/release.sh'), 0o755);
    await symlink('scripts/release.sh', join(repo.dir, 'release'));
    await repo.commit('release script');
    await repo.checkout('feature');
    expect((await aspec(repo, ['rebase', '--target', 'main'])).exitCode).toBe(0);
    expect((await repo.git(['status', '--porcelain'])).stdout.toString()).toBe('');
    expect((await lstat(join(repo.dir, 'release'))).isSymbolicLink()).toBe(true);
    expect((await stat(join(repo.dir, 'scripts/release.sh'))).mode & 0o111).not.toBe(0);
  });

  it('commits the branch executables and symbolic links with their git mode', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [ELSEWHERE] });
    await repo.write({ 'scripts/build.sh': '#!/bin/sh\necho build\n' });
    await chmod(join(repo.dir, 'scripts/build.sh'), 0o755);
    await symlink('scripts/build.sh', join(repo.dir, 'build'));
    await repo.commit('build script');
    expect((await aspec(repo, ['rebase', '--target', 'main'])).exitCode).toBe(0);
    const listed = (await repo.git(['ls-tree', 'HEAD', '--', 'build', 'scripts/build.sh'])).stdout.toString();
    expect(
      listed
        .trim()
        .split('\n')
        .map((line) => line.split(' ')[0]),
    ).toEqual(['120000', '100755']);
    expect((await repo.git(['status', '--porcelain'])).stdout.toString()).toBe('');
    expect((await lstat(join(repo.dir, 'build'))).isSymbolicLink()).toBe(true);
  });
});

describe('rebase: conflicts and resolutions', () => {
  it('keeps conflict ids across repeated rebases, and --abort restores the branch', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [THEIRS] });
    const before = await treeTexts(repo.dir);
    const head = await repo.rev('HEAD');
    const first = await aspec(repo, ['rebase', '--target', 'main']);
    expect(first.exitCode).toBe(7);
    expect(rulesOf(await aspec(repo, ['rebase', '--target', 'main']))).toEqual(['RB-003 in-progress']);
    const aborted = await aspec(repo, ['rebase', '--abort']);
    expect(aborted.exitCode).toBe(0);
    expect(dataOf(aborted)['status']).toBe('aborted');
    expect(await treeTexts(repo.dir)).toEqual(before);
    expect(await repo.rev('HEAD')).toBe(head);
    expect((await repo.git(['status', '--porcelain'])).stdout.toString()).toBe('');
    await repo.checkout('main');
    await applyAndCommit(repo, { tag: 'TG-2', base: await repo.rev('main'), changes: ELSEWHERE });
    await repo.checkout('feature');
    const second = await aspec(repo, ['rebase', '--target', 'main']);
    expect(second.exitCode).toBe(7);
    expect(openIds(second)).toEqual(openIds(first));
    expect(rulesOf(await aspec(repo, ['rebase', '--abort', '--continue']))).toEqual(['IN-006 conflicting-options']);
  });

  it('--continue refuses while a block remains (RV-020); resolve --take migration writes the migration value', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [THEIRS] });
    const started = await aspec(repo, ['rebase', '--target', 'main']);
    const [id = ''] = openIds(started);
    const refused = await aspec(repo, ['rebase', '--continue']);
    expect(refused.exitCode).toBe(7);
    expect(rulesOf(refused)).toEqual(['RV-020 open']);
    const resolved = await aspec(repo, ['resolve', id, '--take', 'migration']);
    expect(dataOf(resolved)).toMatchObject({ id, take: 'migration', remaining: [] });
    expect((await migrationValue(repo))['changes']).toEqual([
      { file: ORDER, update: [{ path: `${NOTE}/description`, value: 'Free-text customer comment' }] },
    ]);
    expect((await aspec(repo, ['rebase', '--continue'])).exitCode).toBe(0);
    expect(await readText(repo.dir, ORDER)).toContain('Free-text customer comment');
    expect((await aspec(repo, ['check'])).exitCode).toBe(0);
  });

  it('resolve --value-file writes a chosen value and --drop drops the change; bad choices are refused', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [THEIRS] });
    const [id = ''] = openIds(await aspec(repo, ['rebase', '--target', 'main']));
    expect(rulesOf(await aspec(repo, ['resolve', 'nope', '--drop']))).toEqual(['RB-005 unknown-id']);
    expect(rulesOf(await aspec(repo, ['resolve', id]))).toEqual(['IN-006 conflicting-options']);
    expect(rulesOf(await aspec(repo, ['resolve', id, '--drop', '--take', 'target']))).toEqual([
      'IN-006 conflicting-options',
    ]);
    expect((await aspec(repo, ['resolve', id, '--value-file', 'missing.yaml'])).exitCode).toBe(3);
    await writeFile(join(repo.dir, 'bad.yaml'), 'a: [\n');
    expect(rulesOf(await aspec(repo, ['resolve', id, '--value-file', 'bad.yaml']))).toEqual(['RB-005 bad-value']);
    await writeFile(join(repo.dir, 'value.yaml'), "'Both: delivery and comment'\n");
    const valued = await aspec(repo, ['resolve', id, '--value-file', 'value.yaml']);
    expect(valued.exitCode).toBe(0);
    const migration = await migrationValue(repo);
    expect(migration['resolutions']).toEqual([
      expect.objectContaining({ id, take: 'value', value: 'Both: delivery and comment' }),
    ]);
    const other = await rebaseRepo({ feature: MINE, target: [THEIRS] });
    const [dropId = ''] = openIds(await aspec(other, ['rebase', '--target', 'main']));
    expect((await aspec(other, ['resolve', dropId, '--drop'])).exitCode).toBe(0);
    expect((await migrationValue(other))['changes']).toEqual([]);
    expect((await aspec(other, ['rebase', '--continue'])).exitCode).toBe(0);
  });

  it('lists conflicts as JSON and Markdown with values and exact commands', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [THEIRS] });
    const [id = ''] = openIds(await aspec(repo, ['rebase', '--target', 'main']));
    const md = await runCli(['conflicts', '--only-open', '--report', 'md'], repo.dir);
    expect(md.exitCode).toBe(7);
    expect(md.stdout).toContain(`\`aspec resolve ${id} --take target\``);
    expect(md.stdout).toContain('Delivery instructions');
    expect(md.stdout).toContain('- caused by: `TG-1`');
    expect(md.stdout).toContain('- base: absent');
    expect(md.stdout).not.toContain('## Resolved');
    const text = await runCli(['conflicts'], repo.dir);
    expect(text.stdout).toContain('## Resolved (0)');
    await aspec(repo, ['resolve', id, '--take', 'target']);
    const listed = await aspec(repo, ['conflicts']);
    expect(listed.exitCode).toBe(0);
    expect(dataOf(listed)['resolved']).toEqual([expect.objectContaining({ id, take: 'target' })]);
    const after = await runCli(['conflicts', '--report', 'md'], repo.dir);
    expect(after.stdout).toContain('## Open (0)');
    expect(after.stdout).toContain(`- \`${id}\` K1 \`schemas/Order.yaml\``);
  });

  it('K3: the endpoint version exists on the target; --take target retargets the changes onto it', async () => {
    const repo = await rebaseRepo({
      feature: version('api/orders/getOrderV2.yaml', 'Mine'),
      target: [
        version('api/orders/getOrderNext.yaml', 'Theirs').map((group, index) =>
          index === 0 ? { ...group, add: [] } : group,
        ),
      ],
    });
    const run = await aspec(repo, ['rebase', '--target', 'main']);
    expect(rulesOf(run).sort()).toEqual(['RB-001 K3', 'RB-002 R3']);
    const [id = ''] = openIds(run);
    expect(rulesOf(await aspec(repo, ['resolve', id, '--take', 'migration']))).toEqual(['RB-005 not-applicable']);
    expect((await aspec(repo, ['resolve', id, '--take', 'target'])).exitCode).toBe(0);
    expect((await migrationValue(repo))['changes']).toEqual([
      {
        file: 'api/orders/getOrderNext.yaml',
        update: [{ path: '/x-aspec-endpoint', value: 'GET /v2/orders/{orderId}' }],
        add: [{ path: '/description', value: 'Mine' }],
      },
    ]);
    const done = await aspec(repo, ['rebase', '--continue']);
    expect(done.exitCode, JSON.stringify(done.report?.findings)).toBe(0);
    expect(await readText(repo.dir, 'api/orders/getOrderNext.yaml')).toContain('description: Mine');
  });

  it('K4: the combination breaks a rule each side passes alone (a reference to a file the target deleted)', async () => {
    const repo = await rebaseRepo({
      feature: [
        { file: 'schemas/Money.yaml', add: [{ path: '/properties/plan', value: { $ref: './Schedule.yaml' } }] },
      ],
      target: [[{ file: 'schemas/Schedule.yaml', delete: true }]],
    });
    const run = await aspec(repo, ['rebase', '--target', 'main']);
    expect(run.exitCode, JSON.stringify(run.report?.findings)).toBe(7);
    expect(rulesOf(run)).toEqual(['RB-001 K4']);
    const [block] = recordsOf(run, 'conflicts');
    expect(block).toMatchObject({ kind: 'K4', file: 'schemas/Money.yaml', path: '/properties/plan' });
    const [id = ''] = openIds(run);
    expect(JSON.stringify(block?.['commands'])).not.toContain('--take migration');
    const kept = await aspec(repo, ['resolve', id, '--take', 'migration']);
    expect(rulesOf(kept)).toEqual(['RB-005 not-applicable']);
    expect(openIds(await aspec(repo, ['conflicts']))).toEqual([id]);
    expect((await aspec(repo, ['rebase', '--abort'])).exitCode).toBe(0);
    const again = await aspec(repo, ['rebase', '--target', 'main']);
    expect(openIds(again)).toEqual([id]);
    expect((await aspec(repo, ['resolve', id, '--drop'])).exitCode).toBe(0);
    expect((await aspec(repo, ['rebase', '--continue'])).exitCode).toBe(0);
  });

  it('K5: the change became breaking for an endpoint the target published meanwhile', async () => {
    const notes = {
      'x-aspec-endpoint': 'POST /orders/{orderId}/plans',
      summary: 'Plan an order',
      parameters: [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string' } }],
      requestBody: { content: { 'application/json': { schema: { $ref: '../../schemas/Schedule.yaml' } } } },
      responses: { '204': { description: 'Planned' } },
    };
    const repo = await rebaseRepo({
      feature: [{ file: 'schemas/Schedule.yaml', add: [{ path: '/required/-', value: 'endTs' }] }],
      target: [[{ file: 'api/orders/postOrderPlan.yaml', new: true, content: notes }]],
    });
    const run = await aspec(repo, ['rebase', '--target', 'main']);
    expect(run.exitCode, JSON.stringify(run.report?.findings)).toBe(7);
    expect(rulesOf(run)).toEqual(['RB-001 K5']);
    expect(run.report?.findings[0]?.remediation.action).toContain('next version of the endpoint');
    expect(dataOf(run)['conflicts']).toEqual([
      expect.objectContaining({
        kind: 'K5',
        file: 'schemas/Schedule.yaml',
        endpoints: ['POST /orders/{orderId}/plans'],
      }),
    ]);
    const [id = ''] = openIds(run);
    expect((await aspec(repo, ['resolve', id, '--take', 'target'])).exitCode).toBe(0);
    expect((await aspec(repo, ['rebase', '--continue'])).exitCode).toBe(0);
  });
});

describe('rebase: refusals', () => {
  it('refuses without a rebase in progress, on a detached HEAD, without a target or a manifest', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [ELSEWHERE] });
    expect(rulesOf(await aspec(repo, ['rebase', '--continue']))).toEqual(['RB-003 not-in-progress']);
    expect(rulesOf(await aspec(repo, ['rebase', '--abort']))).toEqual(['RB-003 not-in-progress']);
    await repo.git(['branch', '--unset-upstream']);
    expect(rulesOf(await aspec(repo, ['rebase']))).toEqual(['RB-003 no-target']);
    await repo.git(['checkout', '--quiet', '--detach']);
    expect(rulesOf(await aspec(repo, ['rebase', '--target', 'main']))).toEqual(['RB-003 detached']);
    await repo.checkout('feature');
    await repo.remove(['aspec.yaml']);
    for (const command of [['rebase'], ['conflicts'], ['resolve', 'x', '--drop']])
      expect((await aspec(repo, command)).exitCode).toBe(3);
  });

  it('refuses on a blocking finding the migration causes on its old base as well (no K4)', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [ELSEWHERE] });
    const always: Stage = {
      id: 'always',
      rules: ['RT-001'],
      needs: [],
      mandatory: false,
      run: (ctx) => ({
        findings: JSON.stringify(ctx.tree.files.get(ORDER)?.value ?? null).includes('Free-text')
          ? [createFinding(cliRegistry().require('RT-001'), { template: 'exception' })]
          : [],
      }),
    };
    const base = await input(repo);
    const check = { manifest: base.manifest, stages: [always], rules: cliRegistry(), referenceDate: '2026-06-01' };
    const run = await startRebase({ ...base, check });
    expect(run.status).toBe('refused');
    expect(run.findings.map((item) => item.rule)).toEqual(['RT-001']);
    expect(run.conflicts).toEqual([]);
  });

  it('refuses a dirty tree, uncaptured edits and a migration that does not apply on its base', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [ELSEWHERE] });
    await writeFile(join(repo.dir, 'aspec.yaml'), `${await readText(repo.dir, 'aspec.yaml')}# local\n`);
    expect(rulesOf(await aspec(repo, ['rebase', '--target', 'main']))).toEqual(['RB-004 dirty']);
    await repo.git(['checkout', '--', 'aspec.yaml']);
    await writeFile(
      join(repo.dir, 'schemas/Money.yaml'),
      (await readText(repo.dir, 'schemas/Money.yaml')).replace('minimum: 0', 'minimum: 2'),
    );
    expect(rulesOf(await aspec(repo, ['rebase', '--target', 'main']))).toEqual(['RV-016 changed']);
    await repo.git(['checkout', '--', 'schemas/Money.yaml']);
    await writeFile(join(repo.dir, 'scratch.txt'), 'untracked\n');
    const text = await readText(repo.dir, repo.file);
    await writeFile(join(repo.dir, repo.file), text.replace('add:', 'update:'));
    expect(rulesOf(await aspec(repo, ['rebase', '--target', 'main']))).toEqual(['RV-019 missing']);
    await writeFile(join(repo.dir, repo.file), text);
    expect((await aspec(repo, ['rebase', '--target', 'main'])).exitCode).toBe(0);
    expect(await readText(repo.dir, 'scratch.txt')).toBe('untracked\n');
    expect(rulesOf(await aspec(repo, ['conflicts', '--migration', 'migrations/NONE-1.yaml']))).toEqual([
      'MN-002 migration-missing',
    ]);
  });
});

describe('rebase: crash safety', () => {
  it('leaves the old or the new state at every boundary of the commit transaction; --continue or a new rebase ends it', async () => {
    const reference = await rebaseRepo({ feature: MINE, target: [ELSEWHERE] });
    const old = await treeTexts(reference.dir);
    expect((await startRebase(await input(reference))).status).toBe('rebased');
    const fresh = await treeTexts(reference.dir);
    for (const point of commitCrashpoints(6)) {
      const repo = await rebaseRepo({ feature: MINE, target: [ELSEWHERE] });
      configureCrashpoints({ names: new Set([point]), mode: 'throw' });
      const crashed = await startRebase(await input(repo)).then(
        () => false,
        (error: unknown) => error instanceof CrashpointError,
      );
      configureCrashpoints(undefined);
      await recoverTransactions(repo.dir);
      const state = await readState(repo.dir);
      expect([old, fresh]).toContainEqual(await treeTexts(repo.dir));
      if (crashed && state === undefined) expect(await treeTexts(repo.dir)).toEqual(old);
      if (state !== undefined) {
        expect(state.phase).toBe('commit');
        expect(await treeTexts(repo.dir)).toEqual(fresh);
        const resumed = await continueRebase(await input(repo));
        expect(resumed.status).toBe('rebased');
      } else if (crashed) expect((await startRebase(await input(repo))).status).toBe('rebased');
      expect(await treeTexts(repo.dir)).toEqual(fresh);
      expect(await treeOf(repo, 'HEAD')).toBe(await treeOf(reference, 'HEAD'));
    }
  }, 300_000);

  it('--abort after a crash past the commit transaction restores the branch', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [ELSEWHERE] });
    const old = await treeTexts(repo.dir);
    configureCrashpoints({ names: new Set(['txn-cleaned']), mode: 'throw' });
    await expect(startRebase(await input(repo))).rejects.toBeInstanceOf(CrashpointError);
    configureCrashpoints(undefined);
    await recoverTransactions(repo.dir);
    expect((await readState(repo.dir))?.phase).toBe('commit');
    const aborted = await abortRebase(await input(repo));
    expect(aborted.status).toBe('aborted');
    expect(await treeTexts(repo.dir)).toEqual(old);
    expect((await repo.git(['status', '--porcelain'])).stdout.toString()).toBe('');
  });

  it('--abort after a crash past the branch move moves the branch back', async () => {
    const repo = await rebaseRepo({ feature: MINE, target: [ELSEWHERE] });
    const old = await treeTexts(repo.dir);
    const head = await repo.rev();
    configureCrashpoints({ names: new Set(['txn-cleaned']), mode: 'throw' });
    await expect(startRebase(await input(repo))).rejects.toBeInstanceOf(CrashpointError);
    configureCrashpoints(undefined);
    await recoverTransactions(repo.dir);
    const state = await readState(repo.dir);
    if (state?.commit === undefined) throw new Error('no commit recorded');
    await repo.git(['update-ref', state.branch, state.commit, head]);
    await repo.git(['reset', '--quiet']);
    const aborted = await abortRebase(await input(repo));
    expect(aborted.status).toBe('aborted');
    expect(await repo.rev()).toBe(head);
    expect(await treeTexts(repo.dir)).toEqual(old);
    expect((await repo.git(['status', '--porcelain'])).stdout.toString()).toBe('');
    expect(await readState(repo.dir)).toBeUndefined();
  });

  it('writes the conflicts and the state in one transaction', async () => {
    for (const point of ['txn-prepared', 'txn-applying', 'txn-op-0', 'txn-committed']) {
      const repo = await rebaseRepo({ feature: MINE, target: [THEIRS] });
      const migration = await readText(repo.dir, repo.file);
      configureCrashpoints({ names: new Set([point]), mode: 'throw' });
      await expect(startRebase(await input(repo))).rejects.toBeInstanceOf(CrashpointError);
      configureCrashpoints(undefined);
      await recoverTransactions(repo.dir);
      const state = await readState(repo.dir);
      const text = await readText(repo.dir, repo.file);
      if (state === undefined) expect(text).toBe(migration);
      else expect(text).toContain('conflict:');
      const resolved = await readText(repo.dir, REBASE_STATE).catch(() => undefined);
      expect(resolved === undefined).toBe(state === undefined);
    }
  }, 120_000);
});
