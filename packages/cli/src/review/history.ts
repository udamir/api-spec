/**
 * The inventory's history (AD §13.2): for each migration, the main-line commit that appended its inventory line (a
 * first-parent log of `migrations.yaml`; on a main line of merges, the merge commit that brought the MR in). The
 * commit's first parent and the commit are the two sides of that migration's change.
 */
import { INVENTORY_FILE } from '../layout/index.ts';
import { parseInventory } from '../migrate/index.ts';
import { firstParentLog, openCatFile, readFileAt, type GitContext } from '../vcs/index.ts';

export interface InventoryCommit {
  readonly commit: string;
  /** First parent; `undefined` for a root commit */
  readonly parent?: string;
  /** The tags this commit appended, in inventory order */
  readonly tags: readonly string[];
}

function tagsOf(bytes: Uint8Array | undefined): readonly string[] {
  return bytes === undefined ? [] : parseInventory(bytes).tags;
}

/** The inventory tags at a revision (none without the file). */
export async function inventoryAt(git: GitContext, revision: string): Promise<readonly string[]> {
  return tagsOf(await readFileAt(git, revision, INVENTORY_FILE));
}

/** For each tag of the inventory history of `revision`, the commit that first appended it. */
export async function inventoryCommits(git: GitContext, revision: string): Promise<Map<string, InventoryCommit>> {
  const log = await firstParentLog(git, revision, INVENTORY_FILE);
  const reader = openCatFile(git);
  const out = new Map<string, InventoryCommit>();
  try {
    let known: ReadonlySet<string> = new Set();
    for (const entry of log) {
      const tags = tagsOf(await reader.read(`${entry.commit}:${INVENTORY_FILE}`));
      const record: InventoryCommit = {
        commit: entry.commit,
        ...(entry.parents[0] === undefined ? {} : { parent: entry.parents[0] }),
        tags: tags.filter((tag) => !known.has(tag)),
      };
      record.tags.filter((tag) => !out.has(tag)).forEach((tag) => out.set(tag, record));
      known = new Set(tags);
    }
  } finally {
    await reader.close();
  }
  return out;
}
