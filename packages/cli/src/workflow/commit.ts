/**
 * The prepare commit (AD §9.5 step 5), in two parts. `commitPrepared` makes the commit object before anything is
 * written: HEAD's tree with the prepared files written over it from their bytes in a temporary index (so a path under
 * an ignored folder is committed like any other, and the person's staged changes are left alone), the parents and
 * trailers it is given; no ref moves. `landPrepared`, after the transaction wrote the working tree, gives the real
 * index the committed state of those paths and moves the checked-out ref (the branch, or a detached HEAD) to the
 * commit, compare-and-swap on HEAD.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  commitTree,
  configGet,
  runGit,
  treeWithFiles,
  updateRef,
  type GitContext,
  type Identity,
  type Trailer,
} from '../vcs/index.ts';

export interface PrepareCommitInput {
  readonly git: GitContext;
  /** HEAD when prepare read it */
  readonly head: string;
  /** Repository path → the committed content (`null`: removed); every other path keeps HEAD's */
  readonly files: ReadonlyMap<string, Uint8Array | null>;
  /** The commit the carried files come from (the target tip): a written file takes its mode from there first */
  readonly modes: string;
  readonly parents: readonly string[];
  readonly message: string;
  readonly trailers: readonly Trailer[];
  readonly identity: Identity;
}

/** The commit object of HEAD's tree with the files written over it; returns its id. No ref moves. */
export async function commitPrepared(input: PrepareCommitInput): Promise<string> {
  const { git, head, files } = input;
  const folder = await mkdtemp(join(tmpdir(), 'aspec-prepare-'));
  try {
    const tree = await treeWithFiles(git, { base: head, files, modes: input.modes, index: join(folder, 'index') });
    return await commitTree(git, {
      tree,
      parents: input.parents,
      message: input.message,
      trailers: input.trailers,
      identity: input.identity,
    });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** The real index takes the commit's state of `paths`, then HEAD moves from `head` to the commit (compare-and-swap). */
export async function landPrepared(
  git: GitContext,
  at: { readonly head: string; readonly commit: string; readonly paths: readonly string[] },
): Promise<void> {
  if (at.paths.length > 0) {
    const input = at.paths.map((path) => `${path}\0`).join('');
    await runGit(git, ['reset', '--quiet', '--pathspec-from-file=-', '--pathspec-file-nul', at.commit], { input });
  }
  await updateRef(git, { ref: 'HEAD', to: at.commit, from: at.head, reason: 'aspec prepare' });
}

/** The person's configured identity (`user.name`, `user.email`; `aspec` when unset) with a fixed date. */
export async function identityAt(git: GitContext, date: string): Promise<Identity> {
  const name = (await configGet(git, 'user.name')) ?? 'aspec';
  const email = (await configGet(git, 'user.email')) ?? 'aspec@localhost.invalid';
  return { name, email, date };
}
