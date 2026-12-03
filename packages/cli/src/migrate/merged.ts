/**
 * The migration-file rules `apply` gates before writing, the same functions `check` runs (MCD §8.1 step 6, §11):
 * RV-004 (the tag: pattern, `BASELINE`, file name, `migration` field) and RV-005 `merged-modified` (a migration merged
 * at the base that the branch modified or deleted).
 */
import { createFinding, type Finding } from '../report/index.ts';
import { GitTreeStore, gitBlobId, type FileStore } from '../store/index.ts';
import type { GitContext } from '../vcs/index.ts';
import type { BaseTree } from './expected.ts';
import { migrationPath } from './inventory.ts';
import type { OpenMigration } from './open.ts';
import { MIGRATE_REGISTRY } from './rules.ts';
import { tagFindings } from './tag.ts';

/** RV-005: a migration merged at the base that the store modified or deleted. */
export async function mergedModified(store: FileStore, git: GitContext, base: BaseTree): Promise<Finding[]> {
  /* v8 ignore next -- a base read from git has its commit */
  if (base.commit === undefined) return [];
  const committed = await GitTreeStore.open(git, base.commit);
  try {
    const findings: Finding[] = [];
    for (const tag of base.inventory) {
      const file = migrationPath(tag);
      const bytes = await store.read(file);
      if (bytes === undefined || gitBlobId(bytes) !== committed.blobId(file))
        findings.push(
          createFinding(MIGRATE_REGISTRY.require('RV-005'), { template: 'merged-modified', file, pointer: '' }),
        );
    }
    return findings;
  } finally {
    await committed.close();
  }
}

/** RV-004 of the open migration: apply refuses a tag check would refuse, before it writes anything. */
export function openTagFindings(open: OpenMigration, tagPattern: string): readonly Finding[] {
  return tagFindings(open.migration, { tagPattern, file: open.file });
}
