/** Commit history queries (`git log`). */
import { runGit, splitNul, text, type GitContext } from './exec.ts';
import { resolveRef } from './refs.ts';

export interface LogEntry {
  /** Full commit id */
  readonly commit: string;
  /** Parent commit ids, first parent first (none for a root commit) */
  readonly parents: readonly string[];
}

/** One `%H %P` record. */
export function parseLogRecord(record: string): LogEntry {
  const [commit = '', ...parents] = record.trim().split(' ');
  return { commit, parents: parents.filter((parent) => parent !== '') };
}

/**
 * The first-parent history of `revision` limited to the commits that changed `path` against their first parent, oldest
 * first. On a main line of merge commits this is the commit that brought each change in (the merge, not the branch
 * commit). Throws RT-002 for a missing revision.
 */
export async function firstParentLog(ctx: GitContext, revision: string, path: string): Promise<LogEntry[]> {
  const commit = await resolveRef(ctx, revision);
  const output = await runGit(ctx, ['log', '--first-parent', '--reverse', '-z', '--format=%H %P', commit, '--', path]);
  return splitNul(text(output)).map(parseLogRecord);
}
