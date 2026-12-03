/**
 * The git side of a rebase (AD §9.7, §12.5): the commit is built without touching the index or the working tree (the
 * target's tree in a temporary index with the rebase's files written over it), as one commit on the target tip
 * (`--strategy rebase`, like a rebase that squashes the ticket) or as a merge commit with the branch head and the
 * target tip as parents (`--strategy merge`); both have the same tree. The branch moves by compare-and-swap. Never pushes.
 */
import { mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { mapLimit } from '../store/index.ts';
import {
  commitTree,
  committerDate,
  firstLine,
  revParse,
  runGit,
  text,
  updateRef,
  type GitContext,
  type Identity,
  type Trailer,
} from '../vcs/index.ts';
import type { Strategy } from './types.ts';

const EMPTY_OID = '0'.repeat(40);

/** The full ref HEAD points to (`refs/heads/<name>`), `undefined` on a detached HEAD. */
export async function headRef(git: GitContext): Promise<string | undefined> {
  const output = await runGit(git, ['symbolic-ref', '--quiet', 'HEAD'], { okExitCodes: [1] });
  return output.exitCode === 0 ? firstLine(output) : undefined;
}

async function blobOf(git: GitContext, bytes: Uint8Array): Promise<string> {
  return firstLine(await runGit(git, ['hash-object', '-w', '--stdin'], { input: bytes }));
}

/** The tree of `base` with `files` written over it (`null` removes a file). */
export async function treeWith(
  git: GitContext,
  input: { readonly base: string; readonly files: ReadonlyMap<string, Uint8Array | null> },
): Promise<string> {
  const pathOut = firstLine(await runGit(git, ['rev-parse', '--git-path', 'aspec/rebase-index']));
  const index = resolve(git.cwd, pathOut);
  await mkdir(dirname(index), { recursive: true });
  const env = { GIT_INDEX_FILE: index };
  try {
    await runGit(git, ['read-tree', input.base], { env });
    const entries = await mapLimit([...input.files], 16, async ([path, bytes]) =>
      bytes === null ? `0 ${EMPTY_OID}\t${path}\0` : `100644 ${await blobOf(git, bytes)}\t${path}\0`,
    );
    await runGit(git, ['update-index', '-z', '--index-info'], { env, input: entries.join('') });
    return firstLine(await runGit(git, ['write-tree'], { env }));
  } finally {
    await rm(index, { force: true });
  }
}

/**
 * Author and committer of the rebase commit: the branch head's committer, at the later of the head's and the target's
 * committer dates, so the same rebase gives the same commit in every clone (no clock).
 */
export async function rebaseIdentity(git: GitContext, at: { head: string; target: string }): Promise<Identity> {
  const parts = text(await runGit(git, ['log', '-1', '--format=%cn%x00%ce', at.head]))
    .trim()
    .split('\0');
  const [head, target] = await Promise.all([committerDate(git, at.head), committerDate(git, at.target)]);
  return { name: String(parts[0]), email: String(parts[1]), date: target > head ? target : head };
}

export interface CommitInput {
  readonly target: string;
  readonly head: string;
  readonly strategy: Strategy;
  readonly files: ReadonlyMap<string, Uint8Array | null>;
  readonly message: string;
  readonly trailers: readonly Trailer[];
}

/** The rebase commit (no ref moves). */
export async function rebaseCommit(git: GitContext, input: CommitInput): Promise<string> {
  const tree = await treeWith(git, { base: input.target, files: input.files });
  const parents = input.strategy === 'merge' ? [input.head, input.target] : [input.target];
  const identity = await rebaseIdentity(git, { head: input.head, target: input.target });
  return commitTree(git, { tree, parents, message: input.message, trailers: input.trailers, identity });
}

/** Moves the branch from the old head to the rebase commit and makes the index the new HEAD's tree. */
export async function moveBranch(git: GitContext, at: { branch: string; from: string; to: string }): Promise<void> {
  if ((await revParse(git, at.branch)) !== at.to)
    await updateRef(git, { ref: at.branch, to: at.to, from: at.from, reason: 'aspec rebase' });
  await runGit(git, ['reset', '--quiet'], { okExitCodes: [1] });
}
