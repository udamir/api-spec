/**
 * The branch's own committed changes outside the tree and the migration (AD §9.7 step 1 replaces only the generated
 * files): the rebase commit starts from the target's tree, so every file the branch added, changed or removed since
 * its merge base with the target (documentation, code, CI configuration) is written over it, or the rebase would drop
 * it, and with `--strategy merge` record the loss as merged history. A file the target changed as well, to another
 * content, is a conflict the rebase cannot resolve (RB-004 `committed`).
 */
import { GitTreeStore } from '../store/index.ts';
import { isString, sortCodePoint } from '../util/index.ts';
import { diffNameStatus, mergeBase, type GitContext } from '../vcs/index.ts';

export interface BranchFiles {
  /** Path → the branch head's content (`null`: the branch removed it) */
  readonly files: ReadonlyMap<string, Uint8Array | null>;
  /** Paths both the branch and the target changed, to different contents */
  readonly conflicts: readonly string[];
}

export interface BranchFilesInput {
  readonly head: string;
  readonly target: string;
  /** The migration's base: where the branch's changes are measured from when it shares no history with the target */
  readonly base: string;
  /** Paths the rebase writes itself (tree files, the inventory, the migration) */
  readonly covered: (path: string) => boolean;
}

/** The branch's changes outside the tree since its merge base with the target, and the paths both sides changed. */
export async function branchFiles(git: GitContext, input: BranchFilesInput): Promise<BranchFiles> {
  const base = (await mergeBase(git, input.head, input.target)) ?? input.base;
  const changed = await diffNameStatus(git, base, input.head);
  const paths = sortCodePoint(
    new Set(changed.flatMap((item) => [item.path, item.from].filter((path) => isString(path)))),
  ).filter((path) => !input.covered(path));
  const before = await GitTreeStore.open(git, base);
  const head = await GitTreeStore.open(git, input.head);
  const target = await GitTreeStore.open(git, input.target);
  const stores = [before, head, target];
  try {
    const files = new Map<string, Uint8Array | null>();
    const conflicts: string[] = [];
    for (const path of paths) {
      const mine = head.blobId(path);
      if (mine === target.blobId(path)) continue;
      if (target.blobId(path) !== before.blobId(path)) conflicts.push(path);
      else files.set(path, (await head.read(path)) ?? null);
    }
    return { files, conflicts };
  } finally {
    await Promise.all(stores.map((store) => store.close()));
  }
}
