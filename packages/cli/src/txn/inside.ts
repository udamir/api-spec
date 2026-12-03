/**
 * Where a transaction may write (AD §16.6): canonical repository paths outside `.git/` and `.aspec/txn/`, whose nearest
 * existing folder resolves inside the root. Recovery applies the same test to a journal it reads back, since a journal
 * in a cloned repository is untrusted input.
 */
import { realpath } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { isRepoPath } from '../store/index.ts';
import { AspecError } from '../util/index.ts';

const PRIVATE_FOLDERS: readonly string[] = ['.git/', '.aspec/txn/'];

/** Whether a journal may name a path: canonical, and not inside `.git/` or the journals (`.aspec/txn/`). */
export function isWritablePath(path: string): boolean {
  return isRepoPath(path) && !PRIVATE_FOLDERS.some((folder) => path.startsWith(folder));
}

/** Resolves folders once each (a new tree of 20,000 files shares a few thousand folders). */
export type RealOf = (folder: string) => Promise<string | undefined>;

function realResolver(): RealOf {
  const known = new Map<string, Promise<string | undefined>>();
  return (folder) => {
    const found = known.get(folder) ?? realpath(folder).catch(() => undefined);
    known.set(folder, found);
    return found;
  };
}

function outside(path: string): AspecError {
  return new AspecError('config', { rule: 'RT-004', template: 'symlink-outside-root', actual: path });
}

/** Refuses a target whose nearest existing folder leads out of the root through a symbolic link (RT-004). */
async function assertInside(
  root: { readonly path: string; readonly real: string },
  path: string,
  realOf: RealOf,
): Promise<void> {
  let folder = dirname(join(root.path, ...path.split('/')));
  let real: string | undefined;
  while (real === undefined) {
    real = await realOf(folder);
    folder = dirname(folder);
  }
  if (real === root.real || real.startsWith(`${root.real}${sep}`)) return;
  throw outside(path);
}

/** RT-004 for every target. */
export async function assertAllInside(root: string, changes: readonly { readonly path: string }[]): Promise<void> {
  const real = await realpath(root);
  const realOf = realResolver();
  for (const change of changes) await assertInside({ path: root, real }, change.path, realOf);
}
