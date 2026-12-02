/** Revisions and refs: resolution, ancestry, the current branch, ref updates. */
import { AspecError } from '../util/index.ts';
import { checkRevision, firstLine, runGit, type GitContext } from './exec.ts';

export type ObjectType = 'commit' | 'tree' | 'blob' | 'object';

/** Full object id of a revision peeled to `type` (default commit), or `undefined` when it does not resolve. */
export async function revParse(
  ctx: GitContext,
  revision: string,
  type: ObjectType = 'commit',
): Promise<string | undefined> {
  const name = checkRevision(revision);
  const output = await runGit(ctx, ['rev-parse', '--verify', '--quiet', `${name}^{${type}}`], {
    okExitCodes: [1, 128],
  });
  return output.exitCode === 0 ? firstLine(output) : undefined;
}

function objectMissing(revision: string): AspecError {
  return new AspecError('missing', {
    rule: 'RT-002',
    template: 'object-missing',
    actual: revision,
    command: 'git fetch',
  });
}

/** Commit id of a revision; throws RT-002 (exit 3) when it does not exist. */
export async function resolveRef(ctx: GitContext, revision: string): Promise<string> {
  const oid = await revParse(ctx, revision);
  if (oid === undefined) throw objectMissing(revision);
  return oid;
}

/** The best common ancestor of two commits, or `undefined` when they share no history. */
export async function mergeBase(ctx: GitContext, a: string, b: string): Promise<string | undefined> {
  const [left, right] = await Promise.all([resolveRef(ctx, a), resolveRef(ctx, b)]);
  const output = await runGit(ctx, ['merge-base', left, right], { okExitCodes: [1] });
  return output.exitCode === 0 ? firstLine(output) : undefined;
}

/** Whether `ancestor` is reachable from `descendant` (a commit is its own ancestor). */
export async function isAncestor(ctx: GitContext, ancestor: string, descendant: string): Promise<boolean> {
  const [a, d] = await Promise.all([resolveRef(ctx, ancestor), resolveRef(ctx, descendant)]);
  const output = await runGit(ctx, ['merge-base', '--is-ancestor', a, d], { okExitCodes: [1] });
  return output.exitCode === 0;
}

/** Short name of the checked-out branch, or `undefined` on a detached HEAD. */
export async function currentBranch(ctx: GitContext): Promise<string | undefined> {
  const output = await runGit(ctx, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { okExitCodes: [1] });
  return output.exitCode === 0 ? firstLine(output) : undefined;
}

export interface UpdateRefOptions {
  readonly ref: string;
  readonly to: string;
  /** Expected current value; the update fails when the ref moved (compare-and-swap) */
  readonly from?: string;
  readonly reason?: string;
}

/** Points a ref at a commit, optionally only when it still has the expected value. */
export async function updateRef(ctx: GitContext, options: UpdateRefOptions): Promise<void> {
  const ref = checkRevision(options.ref);
  const expected = options.from === undefined ? [] : [checkRevision(options.from)];
  await runGit(ctx, ['update-ref', '-m', options.reason ?? 'aspec', ref, checkRevision(options.to), ...expected]);
}
