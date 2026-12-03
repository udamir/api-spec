/**
 * The inventory's history (AD §13.2): for each migration, the main-line commit that appended its inventory line (a
 * first-parent log of `migrations.yaml`; on a main line of merges, the merge commit that brought the MR in). A
 * migration's change spans from that commit's first parent to the commit before the next migration's listing commit
 * (migrations-006): its first apply lists it, and the commits after that (on a branch, after a fast-forward or rebase
 * merge) carry the rest of its change.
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
  /** The last commit of the change: the first parent of the next commit that appended a tag (`undefined`: the end of the range) */
  readonly end?: string;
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
  const records: InventoryCommit[] = [];
  try {
    let known: ReadonlySet<string> = new Set();
    for (const entry of log) {
      const tags = tagsOf(await reader.read(`${entry.commit}:${INVENTORY_FILE}`));
      const appended = tags.filter((tag) => !known.has(tag));
      if (appended.length > 0)
        records.push({
          commit: entry.commit,
          ...(entry.parents[0] === undefined ? {} : { parent: entry.parents[0] }),
          tags: appended,
        });
      known = new Set(tags);
    }
  } finally {
    await reader.close();
  }
  return byTag(records);
}

/** Each tag's first listing record, ending where the next listing begins. */
function byTag(records: readonly InventoryCommit[]): Map<string, InventoryCommit> {
  const out = new Map<string, InventoryCommit>();
  records.forEach((record, index) => {
    const end = records[index + 1]?.parent;
    const ranged: InventoryCommit = end === undefined ? record : { ...record, end };
    for (const tag of record.tags) if (!out.has(tag)) out.set(tag, ranged);
  });
  return out;
}
