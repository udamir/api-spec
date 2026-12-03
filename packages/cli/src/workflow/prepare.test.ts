/**
 * `aspec prepare` through the CLI in git sandboxes with a bare `origin` (AD §9.5): reports, the no-op on a prepared
 * branch, re-applying on a target that moved elsewhere (second parent, files outside the tree carried), RV-009,
 * refusals; and the merge guarantee: prepared tickets that touch different files merge with git's plain text merge
 * (no aspec driver installed) without conflict, with the expected API content, and `check --strict` passes on the
 * merged commit (RV-016 on the target branch included).
 */
import { chmod, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { SCHEDULE, migrationText, readText } from '../../test/support/migrate.ts';
import { runCli, type CliRun } from '../../test/support/runCli.ts';
import { tempDir } from '../../test/support/tempDir.ts';
import {
  GET_ORDER_SUMMARY,
  SCHEDULE_NOTE,
  mergeIntoMain,
  originRepo,
  prepare,
  ticket,
  type OriginRepo,
} from '../../test/support/workflow.ts';
import { parseInventory } from '../migrate/index.ts';
import { isJsonObject, type JsonObject } from '../util/index.ts';
import { text } from '../vcs/index.ts';

function data(run: CliRun): JsonObject {
  const value = run.report?.data;
  return value !== undefined && isJsonObject(value) ? value : {};
}

function rules(run: CliRun): string[] {
  return (run.report?.findings ?? []).map(
    (item) => `${item.rule} ${item.message.template} ${item.location.file ?? ''}`,
  );
}

async function git(repo: OriginRepo, args: readonly string[]): Promise<string> {
  return text(await repo.git(args)).trim();
}

async function inventory(repo: OriginRepo): Promise<readonly string[]> {
  return parseInventory(await readFile(join(repo.dir, 'migrations.yaml'))).tags;
}

/** Commits on `main` and pushes it (another ticket merged meanwhile, or a change outside aspec). */
async function moveMain(repo: OriginRepo, files: Readonly<Record<string, string>>, removed: readonly string[] = []) {
  const branch = await git(repo, ['branch', '--show-current']);
  await repo.checkout('main');
  await repo.git(['pull', '--quiet', '--ff-only', 'origin', 'main']);
  await repo.write(files);
  await repo.remove(removed);
  await repo.commit('main moves');
  await repo.git(['push', '--quiet', 'origin', 'main']);
  await repo.checkout(branch);
}

describe('aspec prepare', () => {
  it('writes the MR reports on a branch at the target tip and is a no-op when run again', async () => {
    const repo = await originRepo();
    expect((await ticket(repo, { branch: 'a', tag: 'LB-1', changes: SCHEDULE_NOTE })).exitCode).toBe(0);
    const head = await repo.rev();
    const first = await prepare(repo);
    expect(first.exitCode).toBe(0);
    expect(data(first)).toMatchObject({ status: 'prepared', applied: false, rebased: false, next: 'merge' });
    const marked = await repo.rev();
    expect(data(first)['commit']).toBe(marked);
    expect(await git(repo, ['log', '-1', '--format=%P'])).toBe(head);
    expect(await git(repo, ['rev-parse', 'HEAD^{tree}'])).toBe(await git(repo, ['rev-parse', `${head}^{tree}`]));
    expect(await git(repo, ['log', '-1', '--format=%(trailers:key=Aspec-Tag,valueonly)'])).toBe('LB-1');
    const mr = await readText(repo.dir, '.aspec/mr/mr.md');
    expect(mr).toContain('## aspec MR report');
    expect(mr).toContain('`LB-1`');
    expect(await readText(repo.dir, '.aspec/mr/changelog.md')).toContain('`LB-1`');
    expect(await readText(repo.dir, '.aspec/mr/diff.md')).toContain('schemas/Schedule.yaml');
    expect(JSON.parse(await readText(repo.dir, '.aspec/mr/check.json'))).toMatchObject({ status: 'passed' });
    expect(JSON.parse(await readText(repo.dir, '.aspec/mr/diff.json'))).toMatchObject({ command: 'diff' });
    expect(await readText(repo.dir, '.aspec/mr/check.md')).toContain('check');
    const again = await runCli(['prepare', '--target', 'origin/main'], repo.dir);
    expect(again.exitCode).toBe(0);
    expect(again.stdout).toContain('migrations/LB-1.yaml up to date for origin/main');
    expect(await repo.rev()).toBe(marked);
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
  });

  it('commits an applied tree that is not committed yet, with the trailers, on the default target', async () => {
    const repo = await originRepo();
    await repo.git(['checkout', '--quiet', '-b', 'a', '--track', 'origin/main']);
    await writeFile(join(repo.dir, 'migrations/LB-1.yaml'), migrationText('LB-1', repo.base, SCHEDULE_NOTE, 'Notes'));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    const run = await runCli(['prepare', '--report', 'json'], repo.dir);
    expect(run.exitCode).toBe(0);
    expect(data(run)).toMatchObject({ status: 'prepared', applied: false, target: { ref: '@{upstream}' } });
    const message = await git(repo, ['log', '-1', '--format=%B']);
    expect(message).toContain('LB-1: Notes');
    expect(message).toContain('Aspec-Tag: LB-1');
    expect(message).toContain(`Aspec-Target: ${repo.base}`);
    expect(await git(repo, ['log', '-1', '--format=%P'])).toBe(repo.base);
    expect(await git(repo, ['log', '-1', '--format=%an %cI'])).toBe('Prepare Test 2026-01-01T00:00:00Z');
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
    expect(await git(repo, ['show', '--name-only', '--format=', 'HEAD'])).toBe(
      'migrations.yaml\nmigrations/LB-1.yaml\nschemas/Schedule.yaml',
    );
  });

  it('re-applies on a target that moved elsewhere, with the target tip as a second parent', async () => {
    const repo = await originRepo({ 'docs/old.md': 'old\n', 'schemas/Spare.yaml': SCHEDULE });
    expect((await ticket(repo, { branch: 'a', tag: 'LB-1', changes: SCHEDULE_NOTE })).exitCode).toBe(0);
    expect((await ticket(repo, { branch: 'b', tag: 'LB-2', changes: GET_ORDER_SUMMARY })).exitCode).toBe(0);
    expect((await prepare(repo)).exitCode).toBe(0);
    expect(await mergeIntoMain(repo, 'b')).toBe(0);
    await moveMain(repo, { 'README.md': 'orders, documented\n' }, ['docs/old.md', 'schemas/Spare.yaml']);
    await repo.checkout('a');
    const head = await repo.rev();
    const tip = await repo.rev('origin/main');
    const status = await runCli(['migration', 'status', '--report', 'json'], repo.dir);
    expect(data(status)).toMatchObject({ next: 'aspec prepare --target @{upstream}', prepared: false });
    const run = await prepare(repo);
    expect(run.exitCode).toBe(0);
    expect(data(run)).toMatchObject({ status: 'prepared', applied: true, rebased: true, base: repo.base });
    expect(await git(repo, ['log', '-1', '--format=%P'])).toBe(`${head} ${tip}`);
    expect(await readText(repo.dir, 'migrations/LB-1.yaml')).toContain(`base: ${tip}`);
    expect(await readText(repo.dir, 'api/orders/getOrder.yaml')).toContain('summary: Get one order');
    expect(await readText(repo.dir, 'README.md')).toBe('orders, documented\n');
    await expect(readText(repo.dir, 'docs/old.md')).rejects.toThrow();
    await expect(readText(repo.dir, 'schemas/Spare.yaml')).rejects.toThrow();
    expect(await readText(repo.dir, 'migrations/LB-2.yaml')).toContain('tag: LB-2');
    expect(await inventory(repo)).toEqual(['LB-2', 'LB-1']);
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
    const prepared = await runCli(['migration', 'status', '--report', 'json'], repo.dir);
    expect(data(prepared)).toMatchObject({ next: 'merge', prepared: true });
    const again = await prepare(repo);
    expect(again.report?.data).toMatchObject({ status: 'up-to-date' });
    expect(await mergeIntoMain(repo, 'a')).toBe(0);
    expect((await runCli(['check', '--strict'], repo.dir)).exitCode).toBe(0);
  });

  it('keeps the git mode of files it carries from the target: executables and symbolic links', async () => {
    const repo = await originRepo();
    expect((await ticket(repo, { branch: 'a', tag: 'LB-1', changes: SCHEDULE_NOTE })).exitCode).toBe(0);
    await repo.checkout('main');
    await repo.git(['pull', '--quiet', '--ff-only', 'origin', 'main']);
    await repo.write({ 'scripts/release.sh': '#!/bin/sh\necho release\n' });
    await chmod(join(repo.dir, 'scripts/release.sh'), 0o755);
    await symlink('scripts/release.sh', join(repo.dir, 'release'));
    await repo.commit('release script');
    await repo.git(['push', '--quiet', 'origin', 'main']);
    await repo.checkout('a');
    expect((await prepare(repo)).exitCode).toBe(0);
    const modes = await git(repo, ['ls-tree', 'HEAD', '--', 'release', 'scripts/release.sh']);
    expect(modes.split('\n').map((line) => line.split(' ')[0])).toEqual(['120000', '100755']);
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
  });

  it('carries the target files when the migration is based on a tip HEAD does not contain', async () => {
    const repo = await originRepo();
    await repo.git(['checkout', '--quiet', '-b', 'b', '--track', 'origin/main']);
    await moveMain(repo, { 'README.md': '# Orders API\n', '.ci.yml': 'ci: true\n' });
    await repo.git(['fetch', '--quiet', 'origin']);
    const tip = await repo.rev('origin/main');
    await writeFile(join(repo.dir, 'migrations/LB-2.yaml'), migrationText('LB-2', tip, SCHEDULE_NOTE));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    await repo.commit('LB-2');
    const head = await repo.rev();
    const run = await prepare(repo);
    expect(run.exitCode).toBe(0);
    expect(await git(repo, ['log', '-1', '--format=%P'])).toBe(`${head} ${tip}`);
    expect(await git(repo, ['show', 'HEAD:.ci.yml'])).toBe('ci: true');
    expect(await readText(repo.dir, 'README.md')).toBe('# Orders API\n');
    expect(await git(repo, ['status', '--porcelain'])).toBe('');
    expect(await mergeIntoMain(repo, 'b')).toBe(0);
    expect(await git(repo, ['show', 'main:.ci.yml'])).toBe('ci: true');
    expect(await git(repo, ['show', 'main:README.md'])).toBe('# Orders API');
    expect(await readText(repo.dir, 'schemas/Schedule.yaml')).toContain('note:');
  });

  it('measures carried files from the migration base when HEAD and the target share no history', async () => {
    const repo = await originRepo();
    await repo.git(['checkout', '--quiet', '--orphan', 'b']);
    await repo.commit('unrelated copy');
    await writeFile(join(repo.dir, 'migrations/LB-2.yaml'), migrationText('LB-2', repo.base, SCHEDULE_NOTE));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    await repo.commit('LB-2');
    const head = await repo.rev();
    const run = await prepare(repo);
    expect(rules(run)).toEqual([]);
    expect(await git(repo, ['log', '-1', '--format=%P'])).toBe(`${head} ${repo.base}`);
  });

  it('carries a force-added file under an ignored folder that the target changed', async () => {
    const repo = await originRepo();
    expect((await ticket(repo, { branch: 'b', tag: 'LB-2', changes: SCHEDULE_NOTE })).exitCode).toBe(0);
    await repo.checkout('main');
    await repo.write({ 'dist/openapi.yaml': 'bundle v2\n' });
    await repo.git(['add', '--force', 'dist/openapi.yaml']);
    await repo.commit('publish bundle', { all: false });
    await repo.git(['push', '--quiet', 'origin', 'main']);
    await repo.checkout('b');
    const run = await prepare(repo);
    expect(rules(run)).toEqual([]);
    expect(run.exitCode).toBe(0);
    expect(await git(repo, ['show', 'HEAD:dist/openapi.yaml'])).toBe('bundle v2');
    expect(await mergeIntoMain(repo, 'b')).toBe(0);
    expect(await git(repo, ['show', 'main:dist/openapi.yaml'])).toBe('bundle v2');
  });

  it('stops with RV-009 when the target changed a file the migration touches', async () => {
    const repo = await originRepo();
    expect((await ticket(repo, { branch: 'a', tag: 'LB-1', changes: GET_ORDER_SUMMARY })).exitCode).toBe(0);
    const other = [{ file: 'api/orders/getOrder.yaml', update: [{ path: '/summary', value: 'Read an order' }] }];
    expect((await ticket(repo, { branch: 'b', tag: 'LB-2', changes: other })).exitCode).toBe(0);
    expect(await mergeIntoMain(repo, 'b')).toBe(0);
    await repo.checkout('a');
    const head = await repo.rev();
    const run = await prepare(repo);
    expect(run.exitCode).toBe(1);
    expect(rules(run)).toEqual(['RV-009 target-changed api/orders/getOrder.yaml']);
    expect(data(run)).toMatchObject({ status: 'refused', next: 'aspec rebase --target origin/main' });
    expect(run.report?.findings[0]?.remediation?.command).toBe('aspec rebase --target origin/main');
    expect(await repo.rev()).toBe(head);
    const status = await runCli(['migration', 'status', '--report', 'json'], repo.dir);
    expect(data(status)).toMatchObject({ next: 'aspec rebase --target @{upstream}' });
  });

  it('stops with RV-009 on a file outside the tree that both sides changed', async () => {
    const repo = await originRepo();
    await ticket(repo, { branch: 'a', tag: 'LB-1', changes: SCHEDULE_NOTE });
    await repo.write({ 'README.md': 'orders, by the ticket\n' });
    await repo.commit('readme');
    await moveMain(repo, { 'README.md': 'orders, by the target\n' });
    const run = await prepare(repo);
    expect(rules(run)).toEqual(['RV-009 target-changed README.md']);
  });

  it('refuses an empty migration (MN-008), uncaptured edits (RV-016), no target (IN-006) and no manifest', async () => {
    const repo = await originRepo();
    await ticket(repo, { branch: 'a', tag: 'LB-1', changes: [] });
    const empty = await prepare(repo);
    expect(rules(empty)).toEqual(['MN-008 empty migrations/LB-1.yaml']);
    expect(data(empty)).toMatchObject({ next: 'edit migrations/LB-1.yaml' });
    await writeFile(join(repo.dir, 'migrations/LB-1.yaml'), migrationText('LB-1', repo.base, SCHEDULE_NOTE));
    await repo.write({
      'schemas/Schedule.yaml': (await readText(repo.dir, 'schemas/Schedule.yaml')).replace('endTs', 'stopTs'),
      'schemas/Extra.yaml': SCHEDULE,
    });
    const uncaptured = await prepare(repo);
    expect(rules(uncaptured)).toEqual(['RV-016 added schemas/Extra.yaml', 'RV-016 changed schemas/Schedule.yaml']);
    expect(data(uncaptured)).toMatchObject({ next: 'aspec migration capture' });
    await repo.git(['checkout', '--quiet', '--force', '-b', 'loose', 'main']);
    await repo.git(['update-ref', '-d', 'refs/remotes/origin/HEAD']);
    const none = await runCli(['prepare', '--report', 'json'], repo.dir);
    expect(none.exitCode).toBe(2);
    expect(rules(none)).toEqual(['IN-006 invalid-option ']);
    const nothing = await runCli(['prepare', '--target', 'main', '--report', 'json'], repo.dir);
    expect(rules(nothing)).toEqual(['MN-002 no-migration ']);
    expect(data(nothing)).toMatchObject({ next: 'aspec migration status' });
    const outside = await tempDir();
    expect((await runCli(['prepare', '--target', 'main'], outside.path)).exitCode).toBe(3);
  });

  it('stops on a blocking check finding, and when the migration does not apply', async () => {
    const repo = await originRepo();
    const broken = [
      { file: 'schemas/Schedule.yaml', add: [{ path: '/properties/other', value: { $ref: './Missing.yaml' } }] },
    ];
    await ticket(repo, { branch: 'a', tag: 'LB-1', changes: broken });
    const run = await prepare(repo);
    expect(run.exitCode).toBe(1);
    expect(rules(run)).toContain('RF-002 missing-file schemas/Schedule.yaml');
    expect(data(run)).toMatchObject({ next: 'aspec check --strict' });
    const failing = [{ file: 'schemas/Schedule.yaml', remove: [{ path: '/properties/absent' }] }];
    await writeFile(join(repo.dir, 'migrations/LB-1.yaml'), migrationText('LB-1', repo.base, failing));
    const refused = await prepare(repo);
    expect(rules(refused)).toEqual(['RV-019 missing migrations/LB-1.yaml']);
    expect(data(refused)).toMatchObject({ next: 'edit migrations/LB-1.yaml' });
  });

  it('stops when the migration does not apply on the moved target', async () => {
    const repo = await originRepo();
    const copy = [{ file: 'types/Code.yaml', new: true as const, from: 'types/OrderStatus.yaml' }];
    expect((await ticket(repo, { branch: 'a', tag: 'LB-1', changes: copy })).exitCode).toBe(0);
    await moveMain(repo, {}, ['types/OrderStatus.yaml']);
    const run = await prepare(repo);
    expect(run.exitCode).toBe(1);
    expect(rules(run).map((line) => line.split(' ')[0])).toEqual(['RV-019']);
    expect(data(run)).toMatchObject({ next: 'edit migrations/LB-1.yaml' });
  });
});

describe('the merge guarantee (AD §9.5)', () => {
  it('merges two prepared tickets on different files with git plain merge, without the aspec driver', async () => {
    const repo = await originRepo();
    expect((await repo.git(['config', '--get-regexp', '^merge\\.aspec'], [1])).exitCode).toBe(1);
    await ticket(repo, { branch: 'a', tag: 'LB-1', changes: SCHEDULE_NOTE });
    expect((await prepare(repo)).exitCode).toBe(0);
    await ticket(repo, { branch: 'b', tag: 'LB-2', changes: GET_ORDER_SUMMARY });
    expect((await prepare(repo)).exitCode).toBe(0);
    expect(await mergeIntoMain(repo, 'a')).toBe(0);
    expect(await mergeIntoMain(repo, 'b')).toBe(0);
    expect(await git(repo, ['diff', '--name-only', '--diff-filter=U'])).toBe('');
    expect(await inventory(repo)).toEqual(['LB-1', 'LB-2']);
    expect(await readText(repo.dir, 'schemas/Schedule.yaml')).toContain('note:');
    expect(await readText(repo.dir, 'api/orders/getOrder.yaml')).toContain('summary: Get one order');
    const check = await runCli(['check', '--strict', '--report', 'json'], repo.dir);
    expect(check.exitCode).toBe(0);
    expect(check.report?.findings).toEqual([]);
    expect(check.report?.coverage).toContainEqual({ stage: 'recorded-changes', state: 'completed', mandatory: true });
  });

  it('merges a ticket re-prepared on the moved target the same way (the merge queue)', async () => {
    const repo = await originRepo();
    await ticket(repo, { branch: 'a', tag: 'LB-1', changes: SCHEDULE_NOTE });
    await ticket(repo, { branch: 'b', tag: 'LB-2', changes: GET_ORDER_SUMMARY });
    expect(await mergeIntoMain(repo, 'a')).toBe(0);
    await repo.checkout('b');
    expect(data(await prepare(repo))).toMatchObject({ status: 'prepared', rebased: true });
    expect(await mergeIntoMain(repo, 'b')).toBe(0);
    expect(await git(repo, ['diff', 'HEAD', 'b', '--stat'])).toBe('');
    expect(await inventory(repo)).toEqual(['LB-1', 'LB-2']);
    expect((await runCli(['check', '--strict', '--report', 'json'], repo.dir)).report?.findings).toEqual([]);
  });
});
