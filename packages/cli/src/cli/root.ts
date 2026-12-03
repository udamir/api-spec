/**
 * Commands that read revisions of the tree by repository path (`diff`, `changelog`) run at the root of the repository
 * that holds the tree: below it, the working tree and the revisions would be read at different paths and the report
 * would be wrong without saying so. Outside a repository nothing is required here (the command reports its own error).
 */
import { AspecError } from '../util/index.ts';
import { repositoryPrefix } from '../vcs/index.ts';

/** IN-006 `repository-root` when `cwd` is inside a repository but not at its root. */
export async function requireRepositoryRoot(cwd: string): Promise<void> {
  const prefix = await repositoryPrefix({ cwd });
  if (prefix !== undefined && prefix !== '')
    throw new AspecError('config', { rule: 'IN-006', template: 'repository-root', actual: prefix });
}
