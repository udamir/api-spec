/**
 * The tree root is the repository root (AD §4): commands that read revisions of the tree by repository path run at the
 * root of the repository that holds it. Below it, the working tree and the revisions would be read at different paths
 * and the command would fail with a misleading error (a file "does not exist" that does) or report something wrong
 * without saying so. Outside a repository nothing is required here (the command reports its own error).
 */
import { stat } from 'node:fs/promises';
import { dirname, relative } from 'node:path';
import { AspecError } from '../util/index.ts';
import { repositoryPrefix } from '../vcs/index.ts';

function notAtRoot(prefix: string): AspecError {
  return new AspecError('config', { rule: 'IN-006', template: 'repository-root', actual: prefix });
}

/** IN-006 `repository-root` when `cwd` is inside a repository but not at its root. */
export async function requireRepositoryRoot(cwd: string): Promise<void> {
  const prefix = await repositoryPrefix({ cwd });
  if (prefix !== undefined && prefix !== '') throw notAtRoot(prefix);
}

async function isDirectory(path: string): Promise<boolean> {
  return stat(path).then(
    (info) => info.isDirectory(),
    () => false,
  );
}

/**
 * IN-006 `repository-root` when a folder a tree is written to (`init --out`, which may not exist yet) is inside a
 * repository but not at its root.
 */
export async function requireRootFolder(dir: string): Promise<void> {
  let existing = dir;
  while (!(await isDirectory(existing)) && dirname(existing) !== existing) existing = dirname(existing);
  if (existing === dir) return requireRepositoryRoot(dir);
  const prefix = await repositoryPrefix({ cwd: existing });
  if (prefix !== undefined) throw notAtRoot(`${prefix}${relative(existing, dir).split('\\').join('/')}/`);
}
