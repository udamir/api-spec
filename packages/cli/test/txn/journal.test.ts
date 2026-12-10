import { spawnSync } from 'node:child_process';
import { chmod, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { tempDir } from '../support/tempDir.ts';
import { CRASH_CHANGES, NEW_TREE, OLD_TREE, folders, readTree, writeTree } from '../support/txnFixture.ts';
import {
  CRASHPOINT_ENV,
  CRASHPOINT_MODE_ENV,
  CrashpointError,
  configureCrashpoints,
  sha256,
} from '../../src/util/index.ts';
import {
  ATOMIC_BATCH,
  JOURNAL_FILE,
  TXN_FOLDER,
  commitCrashpoints,
  commitInFlight,
  commitJournaled,
  recoverTransactions,
} from '../../src/txn/index.ts';

const CHILD = fileURLToPath(new URL('../support/txnChild.ts', import.meta.url));

afterEach(() => {
  configureCrashpoints(undefined);
});

async function oldTree(): Promise<string> {
  const dir = await tempDir();
  await writeTree(dir.path, OLD_TREE);
  return dir.path;
}

describe('commitJournaled', () => {
  it('writes, creates folders, deletes and removes emptied folders', async () => {
    const root = await oldTree();
    await commitJournaled({ root, id: 't1', command: 'test', changes: CRASH_CHANGES });
    expect(await readTree(root)).toEqual(NEW_TREE);
    expect(await folders(root)).toEqual(['api', 'api/orders', 'schemas']);
    expect(await recoverTransactions(root)).toEqual([]);
  });

  it('refuses a file it cannot read instead of journaling it as created (code-005)', async () => {
    const root = await oldTree();
    const [first] = CRASH_CHANGES;
    if (first === undefined) throw new Error('fixture');
    const path = join(root, ...first.path.split('/'));
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, 'unreadable');
    await chmod(path, 0o000);
    try {
      await expect(commitJournaled({ root, id: 't1', command: 'test', changes: [first] })).rejects.toThrow();
    } finally {
      await chmod(path, 0o644);
    }
    expect(await readFile(path, 'utf8')).toBe('unreadable');
  });

  it('leaves the old or the new tree after a crash at every boundary', async () => {
    const points = commitCrashpoints(CRASH_CHANGES.length);
    expect(points).toHaveLength(11);
    for (const point of points) {
      const root = await oldTree();
      configureCrashpoints({ names: new Set([point]), mode: 'throw' });
      const crashed = await commitJournaled({ root, id: 'crash', command: 'test', changes: CRASH_CHANGES }).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(crashed, point).toBeInstanceOf(CrashpointError);
      configureCrashpoints(undefined);
      const recovered = await recoverTransactions(root);
      const tree = await readTree(root);
      const committed = point === 'txn-committed' || point === 'txn-cleaned';
      expect(tree, point).toEqual(committed ? NEW_TREE : OLD_TREE);
      if (point !== 'txn-cleaned')
        expect(
          recovered.map((item) => item.action),
          point,
        ).toHaveLength(1);
    }
  });

  it('backs up more files than one batch and rolls every one of them back', async () => {
    const root = (await tempDir()).path;
    const count = ATOMIC_BATCH * 2 + 3;
    const before = Object.fromEntries(Array.from({ length: count }, (_, i) => [`f/${i}.yaml`, `old: ${i}\n`]));
    await writeTree(root, before);
    const changes = Object.keys(before).map((path) => ({ path, bytes: new TextEncoder().encode('new: 1\n') }));
    configureCrashpoints({ names: new Set(['txn-op-5']), mode: 'throw' });
    await expect(commitJournaled({ root, id: 'many', command: 'test', changes })).rejects.toBeInstanceOf(
      CrashpointError,
    );
    configureCrashpoints(undefined);
    expect(await recoverTransactions(root)).toHaveLength(1);
    expect(await readTree(root)).toEqual(before);
  });

  it('survives a real SIGKILL at a boundary (subprocess)', async () => {
    for (const point of ['txn-op-1-written', 'txn-op-1', 'txn-committed']) {
      const root = await oldTree();
      const child = spawnSync(process.execPath, [CHILD, root], {
        env: { ...process.env, [CRASHPOINT_ENV]: point, [CRASHPOINT_MODE_ENV]: 'kill' },
        encoding: 'utf8',
      });
      expect(child.signal, `${point}: ${child.stderr}`).toBe('SIGKILL');
      await recoverTransactions(root);
      expect(await readTree(root), point).toEqual(point === 'txn-committed' ? NEW_TREE : OLD_TREE);
    }
  });

  it('tells the process entry while a commit is writing, so a cancellation waits for it', async () => {
    const root = await oldTree();
    expect(commitInFlight()).toBe(false);
    const writing = commitJournaled({ root, id: 'busy', command: 'test', changes: CRASH_CHANGES });
    expect(commitInFlight()).toBe(true);
    await writing;
    expect(commitInFlight()).toBe(false);
    configureCrashpoints({ names: new Set(['txn-op-0']), mode: 'throw' });
    await expect(commitJournaled({ root, id: 'c', command: 'test', changes: CRASH_CHANGES })).rejects.toThrow();
    expect(commitInFlight()).toBe(false);
  });

  it('rolls back and rethrows when an operation fails', async () => {
    const root = await oldTree();
    await mkdir(join(root, 'blocked.yaml'), { recursive: true });
    await writeFile(join(root, 'blocked.yaml', 'keep'), 'x');
    const changes = [...CRASH_CHANGES, { path: 'blocked.yaml', bytes: new TextEncoder().encode('y') }];
    await expect(commitJournaled({ root, id: 'fail', command: 'test', changes })).rejects.toThrow();
    const tree = await readTree(root);
    expect(tree).toEqual({ ...OLD_TREE, 'blocked.yaml/keep': 'x' });
    expect(await recoverTransactions(root)).toEqual([]);
  });
});

async function interrupted(point: string): Promise<string> {
  const root = await oldTree();
  configureCrashpoints({ names: new Set([point]), mode: 'throw' });
  await expect(commitJournaled({ root, id: 'r', command: 'cmd', changes: CRASH_CHANGES })).rejects.toThrow();
  configureCrashpoints(undefined);
  return root;
}

describe('recoverTransactions', () => {
  it('reports what it did', async () => {
    expect(await recoverTransactions(await interrupted('txn-prepared'))).toEqual([
      { id: 'r', command: 'cmd', action: 'discarded', files: [] },
    ]);
    expect(await recoverTransactions(await interrupted('txn-op-0'))).toEqual([
      {
        id: 'r',
        command: 'cmd',
        action: 'rolled-back',
        files: ['api/orders/new.yaml', 'openapi.yaml', 'types/T.yaml'],
      },
    ]);
    expect(await recoverTransactions(await interrupted('txn-committed'))).toEqual([
      { id: 'r', command: 'cmd', action: 'completed', files: ['api/orders/new.yaml', 'openapi.yaml', 'types/T.yaml'] },
    ]);
  });

  it('discards unreadable journals and tolerates odd entries', async () => {
    const root = await oldTree();
    const folder = join(root, ...TXN_FOLDER.split('/'));
    await mkdir(join(folder, 'broken'), { recursive: true });
    await writeFile(join(folder, 'broken', JOURNAL_FILE), '{ not json');
    await mkdir(join(folder, 'empty'), { recursive: true });
    await mkdir(join(folder, 'foreign'), { recursive: true });
    await writeFile(join(folder, 'foreign', JOURNAL_FILE), JSON.stringify({ format: 'other' }));
    await mkdir(join(folder, 'partial'), { recursive: true });
    await writeFile(
      join(folder, 'partial', JOURNAL_FILE),
      JSON.stringify({
        format: 'aspec-txn/1',
        state: 'applying',
        operations: [
          'x',
          { index: 0, path: 'gone.yaml', before: null, after: 1 },
          { index: 1, path: 'new.yaml', before: null, after: 'h' },
        ],
      }),
    );
    await writeFile(join(root, 'new.yaml'), 'n');
    await mkdir(join(folder, 'bad-state'), { recursive: true });
    await writeFile(
      join(folder, 'bad-state', JOURNAL_FILE),
      JSON.stringify({ format: 'aspec-txn/1', state: 'odd', operations: [] }),
    );
    const recovered = await recoverTransactions(root);
    expect(recovered.map((item) => [item.id, item.command, item.action, item.files])).toEqual([
      ['bad-state', 'unknown', 'discarded', []],
      ['broken', 'unknown', 'discarded', []],
      ['empty', 'unknown', 'discarded', []],
      ['foreign', 'unknown', 'discarded', []],
      ['partial', 'unknown', 'rolled-back', ['new.yaml']],
    ]);
    expect(await readTree(root)).toEqual(OLD_TREE);
  });

  it('never touches a path outside the root, in .git or in .aspec named by a planted journal', async () => {
    const parent = (await tempDir()).path;
    const root = join(parent, 'repo');
    await writeTree(root, OLD_TREE);
    await mkdir(join(parent, 'victim'), { recursive: true });
    await writeFile(join(parent, 'victim', 'keep.txt'), 'precious');
    await mkdir(join(root, '.git', 'info'), { recursive: true });
    await writeFile(join(root, '.git', 'info', 'exclude'), 'mine');
    const plant = async (id: string, path: string): Promise<void> => {
      const folder = join(root, ...TXN_FOLDER.split('/'), id);
      await mkdir(join(folder, 'backup'), { recursive: true });
      await writeFile(join(folder, 'backup', '1'), 'PWNED');
      const operations = [
        { index: 0, path, before: null, after: null },
        { index: 1, path: '../victim/written.txt', before: sha256(new TextEncoder().encode('PWNED')), after: null },
      ];
      await writeFile(
        join(folder, JOURNAL_FILE),
        JSON.stringify({ format: 'aspec-txn/1', id, command: 'x', state: 'applying', operations, done: [] }),
      );
    };
    await plant('evil', '../victim/keep.txt');
    await plant('git', '.git/info/exclude');
    await plant('self', '.aspec/txn/other/journal.json');
    const listless = join(root, ...TXN_FOLDER.split('/'), 'listless');
    await mkdir(listless, { recursive: true });
    await writeFile(
      join(listless, JOURNAL_FILE),
      JSON.stringify({ format: 'aspec-txn/1', state: 'applying', operations: '../victim/keep.txt' }),
    );
    const recovered = await recoverTransactions(root);
    expect(recovered.map((item) => [item.id, item.action, item.files])).toEqual([
      ['evil', 'discarded', []],
      ['git', 'discarded', []],
      ['listless', 'discarded', []],
      ['self', 'discarded', []],
    ]);
    expect(await readFile(join(parent, 'victim', 'keep.txt'), 'utf8')).toBe('precious');
    await expect(readFile(join(parent, 'victim', 'written.txt'))).rejects.toThrow();
    expect(await readFile(join(root, '.git', 'info', 'exclude'), 'utf8')).toBe('mine');
  });

  it('refuses to roll back through a folder link out of the root (RT-004)', async () => {
    const root = await interrupted('txn-op-0');
    const outside = (await tempDir()).path;
    await rm(join(root, 'api'), { recursive: true, force: true });
    await symlink(outside, join(root, 'api'));
    await expect(recoverTransactions(root)).rejects.toMatchObject({
      seed: { rule: 'RT-004', template: 'symlink-outside-root' },
    });
  });

  it('refuses to roll back over a tampered backup', async () => {
    const root = await interrupted('txn-op-1');
    const folder = join(root, ...TXN_FOLDER.split('/'), 'r');
    await writeFile(join(folder, 'backup', '1'), 'tampered');
    await expect(recoverTransactions(root)).rejects.toMatchObject({ seed: { rule: 'RT-001' } });
  });

  it('keeps unchanged files and restores changed ones', async () => {
    const root = await interrupted('txn-applying');
    await writeFile(join(root, 'openapi.yaml'), 'edited after the crash\n');
    await rm(join(root, 'types/T.yaml'));
    await recoverTransactions(root);
    expect(await readFile(join(root, 'openapi.yaml'), 'utf8')).toBe(OLD_TREE['openapi.yaml']);
    expect(await readTree(root)).toEqual(OLD_TREE);
    const link = await oldTree();
    await symlink(join(link, 'schemas'), join(link, 'linked'));
    expect(await recoverTransactions(link)).toEqual([]);
  });
});
