/**
 * The prepare commit (AD §9.5 step 5): the given paths of the working tree committed on top of HEAD without touching
 * anything else the person staged. A temporary index starts from HEAD's tree and takes only those paths; the commit
 * gets the parents and trailers it is given; then the real index takes the committed state of those paths and the
 * checked-out ref (the branch, or a detached HEAD) moves to the commit, compare-and-swap on HEAD.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  commitTree,
  configGet,
  firstLine,
  runGit,
  updateRef,
  type GitContext,
  type Identity,
  type Trailer,
} from '../vcs/index.ts';

export interface PrepareCommitInput {
  readonly git: GitContext;
  /** HEAD when prepare read it (the ref update fails if it moved) */
  readonly head: string;
  /** Repository paths to take from the working tree (added, changed or deleted) */
  readonly paths: readonly string[];
  readonly parents: readonly string[];
  readonly message: string;
  readonly trailers: readonly Trailer[];
  readonly identity: Identity;
}

function pathspec(paths: readonly string[]): { readonly input: string } {
  return { input: paths.map((path) => `${path}\0`).join('') };
}

const FROM_FILE = ['--pathspec-from-file=-', '--pathspec-file-nul'];

/** The tree of HEAD with `paths` taken from the working tree, built in a temporary index. */
async function treeWith(git: GitContext, head: string, paths: readonly string[]): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'aspec-prepare-'));
  const env = { GIT_INDEX_FILE: join(folder, 'index') };
  try {
    await runGit(git, ['read-tree', head], { env });
    if (paths.length > 0) await runGit(git, ['add', ...FROM_FILE, '--'], { env, ...pathspec(paths) });
    return firstLine(await runGit(git, ['write-tree'], { env }));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Commits the paths and moves HEAD; returns the commit id. */
export async function commitPrepared(input: PrepareCommitInput): Promise<string> {
  const { git, head, paths } = input;
  const tree = await treeWith(git, head, paths);
  const commit = await commitTree(git, {
    tree,
    parents: input.parents,
    message: input.message,
    trailers: input.trailers,
    identity: input.identity,
  });
  if (paths.length > 0) await runGit(git, ['reset', '--quiet', ...FROM_FILE, commit], pathspec(paths));
  await updateRef(git, { ref: 'HEAD', to: commit, from: head, reason: 'aspec prepare' });
  return commit;
}

/** The person's configured identity (`user.name`, `user.email`; `aspec` when unset) with a fixed date. */
export async function identityAt(git: GitContext, date: string): Promise<Identity> {
  const name = (await configGet(git, 'user.name')) ?? 'aspec';
  const email = (await configGet(git, 'user.email')) ?? 'aspec@localhost.invalid';
  return { name, email, date };
}
