/** Git scenarios for rebase experiments (E-58, E-59, E-62): main = base, a ticket branch, and a moved target. */
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { stateToFiles, type TreeState } from '../../src/change/state.ts';
import { manifestTextOf } from '../../src/entity/version.ts';
import { rebase, type RebaseOptions, type RebaseResult } from '../../src/change/rebase.ts';
import { stateAt } from '../../src/change/delta.ts';

export const filesOf = (s: TreeState): Record<string, string> => stateToFiles(s, manifestTextOf(s));

/** Files of `s` for a commit on top of `prev`: changed files, `null` for deleted ones. */
export function commitFiles(prev: TreeState, s: TreeState): Record<string, string | null> {
  const a = filesOf(prev), b = filesOf(s);
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(b)) if (a[k] !== v) out[k] = v;
  for (const k of Object.keys(a)) if (!(k in b)) out[k] = null;
  return out;
}

export interface Setup { sb: GitSandbox; branch: string }

/** main = B; branch `feature/<ticket>-x` with H; main moved to T (one commit each); the branch is checked out. */
export function setup(B: TreeState, H: TreeState, T: TreeState, ticket = 'LB-123'): Setup {
  const sb = GitSandbox.create(filesOf(B));
  const branch = `feature/${ticket}-x`;
  sb.branch(branch, 'main', [{ files: commitFiles(B, H), message: `${ticket} change` }]);
  sb.checkout('main');
  sb.commit({ files: commitFiles(B, T), message: 'LB-900 other ticket' });
  sb.checkout(branch);
  return { sb, branch };
}

export function run(sb: GitSandbox, o: RebaseOptions = {}): Promise<RebaseResult> {
  return withEnv(sb.env, () => rebase(sb.dir, { onto: 'main', ...o }));
}

export function inSb<T>(sb: GitSandbox, fn: () => Promise<T>): Promise<T> { return withEnv(sb.env, fn); }

export function stateOfRev(sb: GitSandbox, rev: string): Promise<TreeState> { return withEnv(sb.env, () => stateAt(sb.dir, rev)); }
