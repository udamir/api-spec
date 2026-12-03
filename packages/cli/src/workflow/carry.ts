/**
 * Files outside the migration's tree that the target changed since the base (AD §9.5 step 1, "the target moved only
 * elsewhere"): the other migration files, `.gitattributes`, documentation, CI configuration. The prepare commit has
 * the target tip as a second parent, so its tree must hold the target's version of each of them, or a merge would
 * revert them; a file the branch changed as well (committed or only in the working tree) to a third content is a
 * conflict prepare cannot resolve.
 */
import { FsStore, GitTreeStore, gitBlobId } from '../store/index.ts';
import { isString, sortCodePoint } from '../util/index.ts';
import { diffNameStatus, type GitContext } from '../vcs/index.ts';

export interface Carried {
  /** Path → the target's content (`null`: the target deleted it) */
  readonly files: ReadonlyMap<string, Uint8Array | null>;
  /** Paths the branch changed to something else than the target */
  readonly conflicts: readonly string[];
}

export interface CarryInput {
  readonly git: GitContext;
  readonly root: string;
  readonly base: string;
  readonly target: string;
  /** Paths the expected tree covers (tree files, the inventory, the migration file) */
  readonly covered: (path: string) => boolean;
}

/** The target's version of every file outside the tree it changed since the base, and the conflicting ones. */
export async function carriedFiles(input: CarryInput): Promise<Carried> {
  const changed = await diffNameStatus(input.git, input.base, input.target);
  const paths = sortCodePoint(
    new Set(changed.flatMap((item) => [item.path, item.from].filter((path) => isString(path)))),
  ).filter((path) => !input.covered(path));
  const working = new FsStore(input.root);
  const base = await GitTreeStore.open(input.git, input.base);
  const target = await GitTreeStore.open(input.git, input.target);
  try {
    const files = new Map<string, Uint8Array | null>();
    const conflicts: string[] = [];
    for (const path of paths) {
      const mine = await working.read(path);
      const id = mine === undefined ? undefined : gitBlobId(mine);
      if (id !== base.blobId(path) && id !== target.blobId(path)) conflicts.push(path);
      else files.set(path, (await target.read(path)) ?? null);
    }
    return { files, conflicts };
  } finally {
    await base.close();
    await target.close();
  }
}
