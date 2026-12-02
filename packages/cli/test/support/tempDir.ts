/** Temporary directories that clean up after the test that created them. */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vite-plus/test';

export interface TempDir {
  /** Absolute, symlink-free path (macOS `/var` is a link to `/private/var`) */
  readonly path: string;
  remove(): Promise<void>;
}

/** Creates a fresh directory; it is removed when the current test finishes (or by `remove()`). */
export async function tempDir(prefix = 'aspec-test-'): Promise<TempDir> {
  const path = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  const remove = (): Promise<void> => rm(path, { recursive: true, force: true });
  try {
    onTestFinished(remove);
  } catch {
    // outside a test (a beforeAll hook): the caller removes it
  }
  return { path, remove };
}
