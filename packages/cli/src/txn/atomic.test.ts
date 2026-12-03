/**
 * Per-file atomic writes for large trees (AD §8.3 step 11): the same journal, backups and recovery as a journaled
 * commit, without the per-file fsync. A crash (thrown or a real SIGKILL) at any boundary, followed by recovery, leaves
 * the old tree or the new one; a failing write rolls back only after every write of its batch has settled.
 */
import { spawnSync } from 'node:child_process';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import type * as FsPromises from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { tempDir } from '../../test/support/tempDir.ts';
import { CRASH_CHANGES, NEW_TREE, OLD_TREE, folders, readTree, writeTree } from '../../test/support/txnFixture.ts';
import { CRASHPOINT_ENV, CRASHPOINT_MODE_ENV, CrashpointError, configureCrashpoints } from '../util/index.ts';
import {
  ATOMIC_BATCH,
  ATOMIC_WRITE_THRESHOLD,
  commitCrashpoints,
  commitJournaled,
  recoverTransactions,
  runTransaction,
  type OverlayStore,
  type StagedChange,
} from './index.ts';

vi.mock('node:fs/promises', { spy: true });

const CHILD = fileURLToPath(new URL('../../test/support/txnChild.ts', import.meta.url));
const encoder = new TextEncoder();

afterEach(() => {
  configureCrashpoints(undefined);
  vi.mocked(open).mockClear();
});

/** The fixture's changes plus enough new files for three write batches. */
const MANY: readonly StagedChange[] = [
  ...CRASH_CHANGES,
  ...Array.from({ length: 2 * ATOMIC_BATCH + 5 }, (_, index) => ({
    path: `api/bulk/f${String(index).padStart(3, '0')}.yaml`,
    bytes: encoder.encode(`n: ${index}\n`),
  })),
];

const MANY_TREE: Readonly<Record<string, string>> = {
  ...NEW_TREE,
  ...Object.fromEntries(
    MANY.slice(CRASH_CHANGES.length).map((change) => [
      change.path,
      new TextDecoder().decode(change.bytes ?? undefined),
    ]),
  ),
};

async function oldTree(): Promise<string> {
  const dir = await tempDir();
  await writeTree(dir.path, OLD_TREE);
  return dir.path;
}

function fsyncs(): number {
  return vi.mocked(open).mock.calls.filter(([, flags]) => flags === 'wx').length;
}

describe('atomic commits', () => {
  it('writes the same tree as a journaled commit, with one fsync per folder instead of one per file', async () => {
    const atomic = await oldTree();
    await commitJournaled({ root: atomic, id: 'a', command: 'test', changes: MANY, durability: 'atomic' });
    const atomicOpens = fsyncs();
    // one folder sync each for the root, api, api/bulk, api/orders and the emptied types (gone: skipped)
    expect(vi.mocked(open).mock.calls.filter(([, flags]) => flags === 'r')).toHaveLength(5);
    expect(await readTree(atomic)).toEqual(MANY_TREE);
    expect(await folders(atomic)).toEqual(['api', 'api/bulk', 'api/orders', 'schemas']);
    expect(await recoverTransactions(atomic)).toEqual([]);
    vi.mocked(open).mockClear();
    const journaled = await oldTree();
    await commitJournaled({ root: journaled, id: 'j', command: 'test', changes: MANY });
    expect(await readTree(journaled)).toEqual(MANY_TREE);
    // durable writes: the journal (3) and the backups (2); journaled adds one per written file
    expect(atomicOpens).toBe(5);
    expect(fsyncs()).toBe(5 + MANY.length - 1);
  });

  it('leaves the old or the new tree after a crash at every boundary', async () => {
    const writes = MANY.filter((change) => change.bytes !== null).length;
    const points = commitCrashpoints(MANY.length, 'atomic', writes);
    expect(points).toEqual([
      'txn-prepared',
      'txn-backup',
      'txn-applying',
      'txn-batch-0',
      'txn-batch-1',
      'txn-batch-2',
      'txn-written',
      'txn-synced',
      'txn-committed',
      'txn-cleaned',
    ]);
    for (const point of points) {
      const root = await oldTree();
      configureCrashpoints({ names: new Set([point]), mode: 'throw' });
      const crashed = await commitJournaled({
        root,
        id: 'crash',
        command: 'test',
        changes: MANY,
        durability: 'atomic',
      }).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(crashed, point).toBeInstanceOf(CrashpointError);
      configureCrashpoints(undefined);
      await recoverTransactions(root);
      const committed = point === 'txn-committed' || point === 'txn-cleaned';
      expect(await readTree(root), point).toEqual(committed ? MANY_TREE : OLD_TREE);
    }
  });

  it('survives a real SIGKILL between batches (subprocess)', async () => {
    for (const point of ['txn-batch-0', 'txn-synced']) {
      const root = await oldTree();
      const child = spawnSync(process.execPath, [CHILD, root, 'atomic'], {
        env: { ...process.env, [CRASHPOINT_ENV]: point, [CRASHPOINT_MODE_ENV]: 'kill' },
        encoding: 'utf8',
      });
      expect(child.signal, `${point}: ${child.stderr}`).toBe('SIGKILL');
      await recoverTransactions(root);
      expect(await readTree(root), point).toEqual(OLD_TREE);
    }
  });

  it('rolls back after every write of the failing batch has settled', async () => {
    const root = await oldTree();
    await mkdir(join(root, 'api', 'bulk', 'f010.yaml'), { recursive: true });
    await writeFile(join(root, 'api', 'bulk', 'f010.yaml', 'keep'), 'x');
    await expect(
      commitJournaled({ root, id: 'fail', command: 'test', changes: MANY, durability: 'atomic' }),
    ).rejects.toThrow();
    expect(await readTree(root)).toEqual({ ...OLD_TREE, 'api/bulk/f010.yaml/keep': 'x' });
    expect(await recoverTransactions(root)).toEqual([]);
  });
});

function stageMany(count: number): (overlay: OverlayStore) => Promise<void> {
  return async (overlay) => {
    for (let index = 0; index < count; index++) await overlay.write(`f/${index}.yaml`, `n: ${index}\n`);
  };
}

describe('backups', () => {
  it('skips a file that vanished after its hash was taken (nothing to keep), and new files', async () => {
    const root = await oldTree();
    const reads = new Map<string, number>();
    const actual = await vi.importActual<typeof FsPromises>('node:fs/promises');
    vi.mocked(readFile).mockImplementation(async (...args: Parameters<typeof readFile>) => {
      const path = typeof args[0] === 'string' ? args[0] : '';
      reads.set(path, (reads.get(path) ?? 0) + 1);
      if (path.endsWith('openapi.yaml') && reads.get(path) === 2)
        throw Object.assign(new Error('vanished'), { code: 'ENOENT' });
      return actual.readFile(...args);
    });
    try {
      await commitJournaled({ root, id: 'b', command: 'test', changes: CRASH_CHANGES });
    } finally {
      vi.mocked(readFile).mockRestore();
    }
    expect(await readTree(root)).toEqual(NEW_TREE);
    // read for its hash, then (vanished) for the backup
    expect([...reads].filter(([path]) => path.endsWith('openapi.yaml')).map(([, count]) => count)).toEqual([2]);
  });
});

describe('runTransaction durability', () => {
  it(`writes trees over ${ATOMIC_WRITE_THRESHOLD} files atomically when asked, else journaled`, async () => {
    const runs = [
      { count: ATOMIC_WRITE_THRESHOLD + 1, atomicLargeTrees: true, point: 'txn-batch-0' },
      { count: ATOMIC_WRITE_THRESHOLD, atomicLargeTrees: true, point: 'txn-op-0' },
      { count: ATOMIC_WRITE_THRESHOLD + 1, atomicLargeTrees: false, point: 'txn-op-0' },
    ];
    for (const { count, atomicLargeTrees, point } of runs) {
      const root = (await tempDir()).path;
      configureCrashpoints({ names: new Set([point]), mode: 'throw' });
      const run = runTransaction({
        root,
        command: 'init',
        mode: 'planned',
        stage: stageMany(count),
        write: true,
        atomicLargeTrees,
      });
      await expect(run, `${count} ${atomicLargeTrees}`).rejects.toBeInstanceOf(CrashpointError);
      configureCrashpoints(undefined);
      expect(await recoverTransactions(root)).toHaveLength(1);
      expect(await readTree(root)).toEqual({});
    }
  });
});
