/**
 * The journal is written a fixed number of times per commit (prepared, applying, committed), not once per operation:
 * rewriting the whole journal after every operation made a commit of n files write O(n²) bytes with n extra fsyncs
 * (init of a 20,000-file tree, found by the many-files load profile).
 */
import { open } from 'node:fs/promises';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { tempDir } from '../support/tempDir.ts';
import { commitJournaled, JOURNAL_FILE } from '../../src/txn/index.ts';

vi.mock('node:fs/promises', { spy: true });

const encoder = new TextEncoder();

describe('commitJournaled journal writes', () => {
  beforeEach(() => {
    vi.mocked(open).mockClear();
  });

  it('writes the journal three times whatever the number of operations', async () => {
    const counts: number[] = [];
    for (const size of [1, 40]) {
      const root = (await tempDir()).path;
      vi.mocked(open).mockClear();
      const changes = Array.from({ length: size }, (_, index) => ({
        path: `f${index}.txt`,
        bytes: encoder.encode(`${index}`),
      }));
      await commitJournaled({ root, id: `t${size}`, command: 'test', changes });
      counts.push(vi.mocked(open).mock.calls.filter(([path]) => String(path).includes(JOURNAL_FILE)).length);
    }
    expect(counts).toEqual([3, 3]);
  });
});
