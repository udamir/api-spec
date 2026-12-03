/**
 * The check stages of the apply engine through `aspec check`: recorded changes on a ticket branch and on the target
 * branch (RV-016), the migration rules, and `--verify-history` (RV-017).
 */
import { chmod, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vite-plus/test';
import { gitSandbox, type GitSandbox } from '../../test/support/gitSandbox.ts';
import { tempDir } from '../../test/support/tempDir.ts';
import { json, object } from '../../test/support/json.ts';
import { migrationText, ordersRepo, readText, SCHEDULE } from '../../test/support/migrate.ts';
import { runCli, type CliRun } from '../../test/support/runCli.ts';
import { treeDir } from '../../test/support/lint.ts';
import { fixtureFiles } from '../../test/support/tree.ts';
import { GitTreeStore } from '../store/index.ts';
import { sortCodePoint } from '../util/index.ts';
import { EXPECTED_CACHE } from './expected.ts';
import type { ChangeGroup } from './types.ts';

const FILE = 'migrations/LB-3101.yaml';
const ORDER = 'schemas/Order.yaml';
const MONEY = 'schemas/Money.yaml';
const INVENTORY = 'migrations.yaml';

function found(run: CliRun, rule?: string): string[] {
  return (run.report?.findings ?? [])
    .filter((finding) => rule === undefined || finding.rule === rule)
    .map(
      (finding) =>
        `${finding.rule} ${finding.message.template} ${finding.location.file ?? ''} ${finding.location.pointer ?? ''}`,
    );
}

function stage(run: CliRun, id: string): unknown {
  return run.report?.coverage.find((entry) => entry.stage === id);
}

async function applied(changes: readonly ChangeGroup[]): Promise<Awaited<ReturnType<typeof ordersRepo>>> {
  const repo = await ordersRepo();
  await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, changes));
  expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
  return repo;
}

const DESCRIBE: ChangeGroup = { file: ORDER, add: [{ path: '/description', value: 'An order' }] };

describe('recorded-changes (RV-016)', () => {
  it('passes an applied tree and names the file, pointer, expected and actual value and change of an edit', async () => {
    const repo = await applied([DESCRIBE]);
    expect(found(await runCli(['check', '--report', 'json'], repo.dir))).toEqual([]);
    expect(found(await runCli(['check', '--report', 'json'], repo.dir))).toEqual([]);
    await writeFile(
      join(repo.dir, ORDER),
      (await readText(repo.dir, ORDER)).replace('description: An order', 'description: Edited'),
    );
    const check = await runCli(['check', '--report', 'json'], repo.dir);
    expect(check.exitCode).toBe(1);
    expect(check.report?.findings.find((finding) => finding.rule === 'RV-016')).toMatchObject({
      location: { file: ORDER, pointer: '/v1.1/description', change: { group: 0, list: 'add', index: 0 } },
      expected: 'An order',
      actual: 'Edited',
    });
    await repo.write({ 'schemas/Extra.yaml': 'v1.0: {}\nmigrations: {}\n', 'migrations.yaml': 'x: 1\n' });
    await repo.remove(['types/OrderId.yaml']);
    const more = found(await runCli(['check', '--report', 'json'], repo.dir), 'RV-016');
    expect(more).toEqual(
      expect.arrayContaining(['RV-016 added schemas/Extra.yaml ', 'RV-016 removed types/OrderId.yaml ']),
    );
    expect(found(await runCli(['check', '--report', 'json'], repo.dir), 'RV-005')).toContain(
      'RV-005 inventory migrations.yaml ',
    );
  });

  it('keys the expected-tree cache by the resolved base commit: a moving base never reuses a stale tree', async () => {
    const repo = await ordersRepo({ '.gitignore': '.aspec/\n' });
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', 'main', [DESCRIBE]));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    await repo.commit('applied');
    expect(found(await runCli(['check', '--report', 'json'], repo.dir), 'RV-016')).toEqual([]);
    await repo.git(['checkout', '-q', 'main']);
    await repo.write({ [MONEY]: (await readText(repo.dir, MONEY)).replace('minLength: 3', 'minLength: 2') });
    await repo.commit('moved main');
    await repo.git(['checkout', '-q', 'feature']);
    const stale = await runCli(['check', '--report', 'json'], repo.dir);
    expect(found(stale, 'RV-016')).toEqual([`RV-016 changed ${MONEY} /v1.0/properties/currency/minLength`]);
    await rm(join(repo.dir, EXPECTED_CACHE), { recursive: true });
    const uncached = await runCli(['check', '--no-cache', '--report', 'json'], repo.dir);
    expect(found(uncached, 'RV-016')).toEqual(found(stale, 'RV-016'));
    await expect(readdir(join(repo.dir, EXPECTED_CACHE))).rejects.toThrow();
  });

  it('never trusts an expected-tree cache that git tracks, and survives a cache it cannot write', async () => {
    const repo = await ordersRepo({ '.gitignore': '.aspec/\n' });
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, [DESCRIBE]));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    await repo.commit('applied');
    expect(found(await runCli(['check', '--report', 'json'], repo.dir))).toEqual([]);
    const edited = (await readText(repo.dir, ORDER)).replace('description: An order', 'description: Edited');
    const forged = (await readdir(join(repo.dir, EXPECTED_CACHE)))[0] ?? '';
    const cachePath = join(repo.dir, EXPECTED_CACHE, forged);
    const entry = object(json(await readText(repo.dir, `${EXPECTED_CACHE}/${forged}`)));
    const files = { ...object(entry['files']), [ORDER]: Buffer.from(edited).toString('base64') };
    await writeFile(cachePath, JSON.stringify({ ...entry, files }));
    await writeFile(join(repo.dir, ORDER), edited);
    await repo.git(['add', '-f', EXPECTED_CACHE]);
    expect(found(await runCli(['check', '--report', 'json'], repo.dir), 'RV-016')).toHaveLength(1);
    expect(found(await runCli(['bundle', '--report', 'json'], repo.dir), 'RV-016')).toHaveLength(1);
    await repo.git(['rm', '-r', '-q', '--cached', EXPECTED_CACHE]);
    await rm(join(repo.dir, EXPECTED_CACHE), { recursive: true });
    await writeFile(join(repo.dir, EXPECTED_CACHE), 'not a folder');
    const blocked = await runCli(['check', '--report', 'json'], repo.dir);
    expect(found(blocked, 'RV-016')).toHaveLength(1);
    expect(stage(blocked, 'recorded-changes')).toMatchObject({ state: 'completed' });
  });

  it('checks the index with --staged, and the target branch against the first parent plus the added migrations', async () => {
    const repo = await applied([DESCRIBE]);
    await repo.commit('LB-3101');
    await repo.checkout('main');
    await repo.merge('feature');
    const main = await runCli(['check', '--report', 'json'], repo.dir);
    expect(found(main)).toEqual([]);
    await writeFile(join(repo.dir, ORDER), (await readText(repo.dir, ORDER)).replace('An order', 'Changed'));
    await repo.commit('stray');
    expect(found(await runCli(['check', '--report', 'json'], repo.dir), 'RV-016')).toEqual([
      'RV-016 changed schemas/Order.yaml /v1.1/description',
    ]);
    await repo.git(['reset', '--hard', 'HEAD~1']);
    await writeFile(join(repo.dir, ORDER), (await readText(repo.dir, ORDER)).replace('An order', 'Staged'));
    await repo.git(['add', ORDER]);
    expect(found(await runCli(['check', '--staged', '--report', 'json'], repo.dir), 'RV-016')).toEqual([
      'RV-016 changed schemas/Order.yaml /v1.1/description',
    ]);
    const history = await runCli(['check', '--verify-history', '--report', 'json'], repo.dir);
    expect(found(history, 'RV-017')).toEqual(['RV-017 drift schemas/Order.yaml ']);
    await repo.git(['checkout', '--', ORDER]);
    await repo.git(['reset', '--quiet', 'HEAD']);
    await repo.git(['checkout', '--', '.']);
    const clean = await runCli(['check', '--verify-history', '--report', 'json'], repo.dir);
    expect(found(clean, 'RV-017')).toEqual([]);
    expect(stage(clean, 'history')).toMatchObject({ state: 'completed' });
  });

  it('verifies nothing on the init commit, whose parent holds no tree (committed or staged)', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'contract/openapi.yaml': 'openapi: 3.1.0\n' });
    await repo.commit('contract');
    await repo.write({ ...fixtureFiles('orders/shared'), 'schemas/Schedule.yaml': SCHEDULE });
    await repo.git(['add', '-A']);
    const staged = await runCli(['check', '--staged', '--report', 'json'], repo.dir);
    expect(found(staged, 'RV-016')).toEqual([]);
    await repo.commit('init');
    const committed = await runCli(['check', '--report', 'json'], repo.dir);
    expect(found(committed, 'RV-016')).toEqual([]);
    expect(stage(committed, 'recorded-changes')).toMatchObject({ state: 'completed' });
  });

  it('reports unsupported only without a repository; an open migration that does not parse fails both stages', async () => {
    const outside = await runCli(
      ['check', '--verify-history', '--report', 'json'],
      await treeDir(fixtureFiles('orders/shared')),
    );
    expect(stage(outside, 'recorded-changes')).toMatchObject({
      state: 'unsupported',
      reason: 'migration verification needs a git repository',
    });
    expect(stage(outside, 'history')).toMatchObject({ state: 'unsupported' });
    const repo = await ordersRepo();
    expect(stage(await runCli(['check', '--report', 'json'], repo.dir), 'history')).toMatchObject({
      state: 'unsupported',
    });
    await writeFile(join(repo.dir, FILE), 'nope: [\n');
    const unparsable = await runCli(['check', '--report', 'json'], repo.dir);
    expect(stage(unparsable, 'migration-rules')).toMatchObject({
      state: 'failed',
      reason: 'the open migration does not parse',
    });
    expect(unparsable.exitCode).toBe(6);
    await writeFile(
      join(repo.dir, FILE),
      migrationText('LB-3101', repo.base, [{ file: ORDER, remove: [{ path: '/nope' }] }]),
    );
    const failing = await runCli(['check', '--report', 'json'], repo.dir);
    expect(stage(failing, 'recorded-changes')).toMatchObject({ state: 'unsupported' });
    expect(found(failing, 'RV-019')).toEqual(['RV-019 missing migrations/LB-3101.yaml /changes/0/remove/0']);
  });
});

const HAND_EDIT = (text: string): string => text.replace('Buyer of the order', 'Hand edited');

/** The applied and committed branch with an unrecorded hand edit (RV-016 when verified). */
async function handEdited(): Promise<Awaited<ReturnType<typeof applied>>> {
  const repo = await applied([DESCRIBE]);
  await repo.commit('LB-3101');
  await writeFile(join(repo.dir, ORDER), HAND_EDIT(await readText(repo.dir, ORDER)));
  expect(found(await runCli(['check', '--report', 'json'], repo.dir), 'RV-016')).toHaveLength(1);
  return repo;
}

describe('recorded-change verification never passes what it could not verify', () => {
  it('fails with RV-005 at each open migration when a second migration is open (issues-01)', async () => {
    const repo = await handEdited();
    await writeFile(join(repo.dir, 'migrations/LB-3102.yaml'), migrationText('LB-3102', repo.base, []));
    for (const args of [['check'], ['check', '--strict', '--rules', 'RV'], ['check', '--target', 'main']]) {
      const check = await runCli([...args, '--report', 'json'], repo.dir);
      expect(check.exitCode, args.join(' ')).toBe(6);
      expect(found(check, 'RV-005')).toEqual([
        'RV-005 several-open migrations/LB-3101.yaml ',
        'RV-005 several-open migrations/LB-3102.yaml ',
      ]);
      expect(stage(check, 'recorded-changes')).toMatchObject({
        state: 'failed',
        mandatory: true,
        reason: 'more than one migration is open (RV-005)',
      });
      expect(stage(check, 'migration-rules')).toMatchObject({ state: 'failed' });
    }
    const bundle = await runCli(['bundle', '--out-dir', 'out', '--report', 'json'], repo.dir);
    expect(bundle.exitCode).toBe(6);
    expect(bundle.report?.data).toMatchObject({ written: [] });
  });

  it('stops with MN-009 (exit 3, git fetch) when the base commit is not available (issues-02, code-001)', async () => {
    const repo = await handEdited();
    const text = await readText(repo.dir, FILE);
    await writeFile(join(repo.dir, FILE), text.replace(repo.base, 'abcdef'.repeat(6) + 'abcd'));
    for (const args of [['check'], ['check', '--strict', '--target', 'main']]) {
      const check = await runCli([...args, '--report', 'json'], repo.dir);
      expect(check.exitCode, args.join(' ')).toBe(3);
      const finding = check.report?.findings.find((item) => item.rule === 'MN-009');
      expect(finding).toMatchObject({ message: { template: 'base-missing' }, actual: 'abcdef'.repeat(6) + 'abcd' });
      expect(check.report?.findings.find((item) => item.rule === 'MN-009')?.remediation.command).toBe('git fetch');
      expect(stage(check, 'recorded-changes')).toMatchObject({
        state: 'failed',
        reason: 'the base commit of the migration is not available (git fetch)',
      });
    }
    expect((await runCli(['bundle', '--out-dir', 'out'], repo.dir)).exitCode).toBe(3);
    // the migration committed with the base: the branch is not taken for the target branch either
    await repo.commit('unfetched base');
    expect((await runCli(['check'], repo.dir)).exitCode).toBe(3);
  });

  it('stops with MN-009 for a migration without a base; a base whose manifest blob is gone is still verified', async () => {
    const fresh = await ordersRepo();
    const unapplied = migrationText('LB-3101', fresh.base, [DESCRIBE]).replace(/^base: .*\n/m, '');
    await writeFile(join(fresh.dir, FILE), unapplied);
    const unset = await runCli(['check', '--report', 'json'], fresh.dir);
    expect(unset.exitCode).toBe(3);
    expect(unset.report?.findings.find((item) => item.rule === 'MN-009')).toMatchObject({ actual: null });
    const repo = await handEdited();
    // the base's manifest blob is gone from the object store: the commit is there and holds a tree (default layout)
    const blob = (await repo.git(['rev-parse', `${repo.base}:aspec.yaml`])).stdout.toString().trim();
    await rm(join(repo.dir, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
    const broken = await runCli(['check', '--report', 'json'], repo.dir);
    const verified = found(broken).map((item) => item.slice(0, 6));
    expect(verified).toContain('RV-016');
    expect(verified.filter((rule) => rule.startsWith('MN-'))).toEqual([]);
  });

  it('stops with MN-009 in a shallow clone of a ticket branch or of the target branch (issues-02)', async () => {
    const repo = await handEdited();
    await repo.commit('hand edit');
    const ticket = await shallowClone(repo, 'feature');
    const check = await runCli(['check', '--report', 'json'], ticket);
    expect(check.exitCode).toBe(3);
    expect(found(check, 'MN-009')).toEqual(['MN-009 base-missing  ']);
    await repo.checkout('main');
    await repo.write({ [ORDER]: HAND_EDIT(await readText(repo.dir, ORDER)) });
    await repo.commit('stray edit on main');
    const main = await shallowClone(repo, 'main');
    const target = await runCli(['check', '--report', 'json'], main);
    expect(target.exitCode).toBe(3);
    expect(found(target, 'MN-009')).toEqual(['MN-009 shallow  ']);
    expect(target.report?.findings.find((item) => item.rule === 'MN-009')?.remediation.command).toBe(
      'git fetch --unshallow',
    );
    expect(stage(target, 'recorded-changes')).toMatchObject({ state: 'failed' });
  });

  it('fails the target-branch verification when the added migrations do not replay on the parent', async () => {
    const repo = await applied([DESCRIBE]);
    await repo.commit('LB-3101');
    await repo.checkout('main');
    await repo.merge('feature');
    await writeFile(
      join(repo.dir, FILE),
      migrationText('LB-3101', repo.base, [{ file: ORDER, remove: [{ path: '/nope' }] }]),
    );
    const check = await runCli(['check', '--report', 'json'], repo.dir);
    expect(stage(check, 'recorded-changes')).toMatchObject({
      state: 'failed',
      reason: 'the added migrations do not apply',
    });
    expect(check.exitCode).toBe(6);
  });

  it('verifies uncommitted edits on the init commit against the init commit (issues-09)', async () => {
    const repo = await gitSandbox();
    await repo.write({ ...fixtureFiles('orders/shared'), 'schemas/Schedule.yaml': SCHEDULE });
    await repo.commit('init');
    await writeFile(join(repo.dir, ORDER), HAND_EDIT(await readText(repo.dir, ORDER)));
    const check = await runCli(['check', '--report', 'json'], repo.dir);
    expect(found(check, 'RV-016')).toEqual(['RV-016 changed schemas/Order.yaml /v1.0/properties/customer/description']);
    expect(stage(check, 'recorded-changes')).toMatchObject({ state: 'completed' });
  });
});

/** A repository whose only commit is the init commit of the orders tree. */
async function initOnly(): Promise<GitSandbox> {
  const repo = await gitSandbox();
  await repo.write({ ...fixtureFiles('orders/shared'), 'schemas/Schedule.yaml': SCHEDULE });
  await repo.commit('init');
  return repo;
}

/**
 * The RV-016 findings of a check on the init commit, after asserting that they name exactly the files a full replay of
 * the init commit finds drifted (`--verify-history`, RV-017), so verifying only the files that differ misses none.
 */
async function initUnrecorded(repo: GitSandbox, flags: readonly string[] = []): Promise<string[]> {
  const check = await runCli(['check', '--verify-history', '--report', 'json', ...flags], repo.dir);
  const files = (rules: readonly string[]): string[] =>
    sortCodePoint(
      (check.report?.findings ?? [])
        .filter((item) => rules.includes(item.rule))
        .map((item) => item.location.file ?? ''),
    );
  // the inventory is RV-005 `inventory`, not RV-016
  expect(files(['RV-016', 'RV-005'])).toEqual(files(['RV-017']));
  expect(stage(check, 'recorded-changes')).toMatchObject({ state: 'completed' });
  return found(check, 'RV-016');
}

/** The paths of the init commit's tree read from git objects while `run` runs. */
async function committedReads(run: () => Promise<unknown>): Promise<string[]> {
  const read = vi.spyOn(GitTreeStore.prototype, 'read');
  try {
    await run();
    return sortCodePoint(new Set(read.mock.calls.map(([path]) => path)));
  } finally {
    read.mockRestore();
  }
}

describe('recorded-changes on the init commit (check-speed)', () => {
  it('reads no committed tree file when the working tree equals the init commit', async () => {
    const repo = await initOnly();
    const reads = await committedReads(async () => expect(await initUnrecorded(repo)).toEqual([]));
    // the full replay of --verify-history reads the tree: check without it reads only the manifest and the inventory
    expect(await committedReads(() => runCli(['check'], repo.dir))).toEqual(['aspec.yaml', INVENTORY]);
    expect(reads.length).toBeGreaterThan(1);
  });

  it('reads only the edited files of the init commit to verify them', async () => {
    const repo = await initOnly();
    await writeFile(join(repo.dir, ORDER), HAND_EDIT(await readText(repo.dir, ORDER)));
    expect(await committedReads(() => runCli(['check'], repo.dir))).toEqual(['aspec.yaml', INVENTORY, ORDER]);
  });

  it('reports every uncommitted edit, deletion, new file and rename, and no mode change', async () => {
    const repo = await initOnly();
    await writeFile(join(repo.dir, ORDER), HAND_EDIT(await readText(repo.dir, ORDER)));
    await repo.remove(['types/OrderId.yaml']);
    await repo.write({ 'schemas/Extra.yaml': 'v1.0: {}\nmigrations: {}\n', 'notes/README.md': 'not a tree file\n' });
    await repo.git(['mv', MONEY, 'schemas/Cash.yaml']);
    await chmod(join(repo.dir, 'schemas/Schedule.yaml'), 0o755);
    expect(await initUnrecorded(repo)).toEqual([
      'RV-016 added schemas/Cash.yaml ',
      'RV-016 added schemas/Extra.yaml ',
      'RV-016 removed schemas/Money.yaml ',
      'RV-016 changed schemas/Order.yaml /v1.0/properties/customer/description',
      'RV-016 removed types/OrderId.yaml ',
    ]);
  });

  it('reports a mode change alone as nothing, like the full replay', async () => {
    const repo = await initOnly();
    await chmod(join(repo.dir, ORDER), 0o755);
    expect(await initUnrecorded(repo)).toEqual([]);
    expect(await initUnrecorded(repo, ['--staged'])).toEqual([]);
  });

  it('verifies the working tree with staged-only and unstaged-only edits, and the index with --staged', async () => {
    const repo = await initOnly();
    const order = await readText(repo.dir, ORDER);
    const edited = 'RV-016 changed schemas/Order.yaml /v1.0/properties/customer/description';
    // staged only: the index and the working tree both hold the edit
    await writeFile(join(repo.dir, ORDER), HAND_EDIT(order));
    await repo.git(['add', ORDER]);
    expect(await initUnrecorded(repo)).toEqual([edited]);
    expect(await initUnrecorded(repo, ['--staged'])).toEqual([edited]);
    // staged, then undone in the working tree: only the index differs from the init commit
    await writeFile(join(repo.dir, ORDER), order);
    expect(await initUnrecorded(repo)).toEqual([]);
    expect(await initUnrecorded(repo, ['--staged'])).toEqual([edited]);
    // unstaged only: only the working tree differs
    await repo.git(['reset', '--quiet', '--', ORDER]);
    await repo.write({ 'schemas/Extra.yaml': 'v1.0: {}\nmigrations: {}\n' });
    expect(await initUnrecorded(repo)).toEqual(['RV-016 added schemas/Extra.yaml ']);
    expect(await initUnrecorded(repo, ['--staged'])).toEqual([]);
  });

  it('replays a migration added to the inventory on the init commit as before', async () => {
    const repo = await initOnly();
    await repo.write({
      [FILE]: migrationText('LB-3101', await repo.rev(), [DESCRIBE]),
      'migrations.yaml': '# Generated\nmigrations:\n  - $ref: ./migrations/LB-3101.yaml\n',
    });
    expect(await initUnrecorded(repo)).toContainEqual('RV-016 changed schemas/Order.yaml /migrations/v1.1');
  });
});

/** A depth-1 clone of one branch of a repository. */
async function shallowClone(repo: GitSandbox, branch: string): Promise<string> {
  const target = join((await tempDir('aspec-shallow-')).path, 'clone');
  await repo.git(['clone', '--quiet', '--depth', '1', '--branch', branch, `file://${repo.dir}`, target]);
  return target;
}

describe('migration-rules', () => {
  it('reports version mismatches (RV-002), entries that do not replay (RV-003) and ineffective changes (RV-018)', async () => {
    const repo = await applied([
      DESCRIBE,
      { file: 'schemas/Money.yaml', update: [{ path: '/type', value: 'object' }] },
    ]);
    const check = await runCli(['check', '--report', 'json'], repo.dir);
    expect(found(check, 'RV-018')).toEqual(['RV-018 no-effect migrations/LB-3101.yaml /changes/1/update/0']);
    const order = await readText(repo.dir, ORDER);
    await writeFile(
      join(repo.dir, ORDER),
      order.replace('v1.1:\n', 'v1.2:\n').replace('  v1.1:\n    tag: LB-3101', '  v1.2:\n    tag: LB-3101'),
    );
    expect(found(await runCli(['check', '--report', 'json'], repo.dir), 'RV-002')).toContain(
      'RV-002 version-mismatch schemas/Order.yaml /v1.2',
    );
    await writeFile(join(repo.dir, ORDER), order.replace('value: An order', 'value: Another'));
    expect(found(await runCli(['check', '--report', 'json'], repo.dir), 'RV-003')).toEqual([
      'RV-003 replay schemas/Order.yaml /migrations/v1.1',
    ]);
  });

  it('reports a remove and an add of the same value (RV-018), a modified merged migration (RV-005) and a moved target (RV-009)', async () => {
    const repo = await ordersRepo();
    await repo.write({
      'migrations/LB-1.yaml': migrationText('LB-1', repo.base, []),
      'migrations.yaml': '# Generated\nmigrations:\n  - $ref: ./migrations/LB-1.yaml\n',
    });
    const base = await repo.commit('LB-1 merged');
    await repo.git(['branch', '-f', 'main', 'HEAD']);
    const pair: ChangeGroup = {
      file: 'schemas/Schedule.yaml',
      remove: [{ path: '/properties/endTs' }],
      add: [{ path: '/properties/endsAt', value: { type: 'string' } }],
    };
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', base, [pair]));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    // apply refuses a modified merged migration (RV-005); one modified afterwards is check's to report
    await repo.write({ 'migrations/LB-1.yaml': migrationText('LB-1', repo.base, [], 'Edited') });
    await repo.commit('LB-3101 applied');
    const check = await runCli(['check', '--report', 'json'], repo.dir);
    expect(found(check, 'RV-018')).toEqual(['RV-018 remove-add migrations/LB-3101.yaml /changes/0/remove/0']);
    expect(found(check, 'RV-005')).toEqual(['RV-005 merged-modified migrations/LB-1.yaml ']);
    await repo.checkout('main');
    await writeFile(
      join(repo.dir, 'schemas/Schedule.yaml'),
      (await readText(repo.dir, 'schemas/Schedule.yaml')).replace('endTs:\n', 'end:\n'),
    );
    // another migration merged on the target appends to the inventory, which merges as an append-only list
    await repo.write({
      'migrations.yaml':
        '# Generated\nmigrations:\n  - $ref: ./migrations/LB-1.yaml\n  - $ref: ./migrations/LB-2.yaml\n',
    });
    await repo.commit('main moves');
    await repo.checkout('feature');
    const target = await runCli(['check', '--target', 'main', '--report', 'json'], repo.dir);
    expect(found(target, 'RV-009')).toEqual(['RV-009 target-changed schemas/Schedule.yaml ']);
  });

  it('warns about an added field its object has examples for, none showing it (RV-011 field-without-example)', async () => {
    const money = (await readText(join(process.cwd(), 'test/fixtures/orders/shared'), MONEY)).replace(
      '      maxLength: 3\n',
      '      maxLength: 3\n  examples:\n    - amount: 1\n      currency: EUR\n',
    );
    const scale = { path: '/properties/scale', value: { type: 'integer' } };
    expect(money).toContain('currency: EUR');
    const repo = await ordersRepo({ [MONEY]: money });
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, [{ file: MONEY, add: [scale] }]));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    const check = await runCli(['check', '--report', 'json'], repo.dir);
    expect(found(check, 'RV-011')).toEqual(['RV-011 field-without-example schemas/Money.yaml /v1.1/properties/scale']);
    const finding = check.report?.findings.find((item) => item.rule === 'RV-011');
    expect(finding?.level).toBe('W');
    expect(finding?.location.change).toMatchObject({ group: 0, list: 'add', index: 0 });
    expect(check.exitCode).toBe(0);
    expect((await runCli(['check', '--strict'], repo.dir)).exitCode).toBe(1);
    const shown = { path: '/examples', value: [{ amount: 1, currency: 'EUR', scale: 2 }] };
    const both = [{ file: MONEY, update: [shown], add: [scale] }];
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, both));
    const again = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
    expect(again.exitCode, JSON.stringify(found(again))).toBe(0);
    expect(found(await runCli(['check', '--report', 'json'], repo.dir), 'RV-011')).toEqual([]);
  });

  it('completes the migration rules on a tree that does not parse or resolve', async () => {
    const repo = await applied([
      { file: 'schemas/Money.yaml', add: [{ path: '/properties/scale', value: { type: 'integer' } }] },
    ]);
    await writeFile(join(repo.dir, ORDER), 'v1.0: [\n');
    await rm(join(repo.dir, MONEY));
    await writeFile(
      join(repo.dir, 'api/orders/getOrder.yaml'),
      (await readText(repo.dir, 'api/orders/getOrder.yaml')).replaceAll('Order.yaml', 'Nope.yaml'),
    );
    const check = await runCli(['check', '--report', 'json'], repo.dir);
    expect(stage(check, 'migration-rules')).toMatchObject({ state: 'completed' });
    expect(found(check, 'RV-011')).toEqual([]);
  });

  it('reports a change that constrains a value a type file owns (RV-012 wrong-layer)', async () => {
    const repo = await ordersRepo();
    const bound = { file: ORDER, add: [{ path: '/properties/status/maxLength', value: 8 }] };
    await writeFile(join(repo.dir, FILE), migrationText('LB-3101', repo.base, [DESCRIBE, bound]));
    const check = await runCli(['check', '--report', 'json'], repo.dir);
    expect(found(check, 'RV-012')).toEqual([`RV-012 wrong-layer ${FILE} /changes/1/add/0`]);
    const finding = check.report?.findings.find((item) => item.rule === 'RV-012');
    expect(finding?.related).toEqual([expect.objectContaining({ file: 'types/OrderStatus.yaml', role: 'owner' })]);
  });

  it('reports examples that no longer validate in files the migration wrote (RV-011)', async () => {
    const repo = await applied([DESCRIBE]);
    await writeFile(join(repo.dir, ORDER), (await readText(repo.dir, ORDER)).replace('- Leave at the door', '- 12'));
    const check = await runCli(['check', '--report', 'json'], repo.dir);
    expect(found(check, 'RV-011')).toEqual(
      expect.arrayContaining([expect.stringContaining('RV-011 invalid schemas/Order.yaml')]),
    );
  });
});
