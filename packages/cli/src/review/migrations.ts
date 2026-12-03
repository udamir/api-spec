/**
 * Section 2 (AD §13.1): the migrations in the range (the head inventory's tags the base inventory does not list, in
 * merge order), migration files that changed otherwise, and the recorded-change verification (RV-016), which the apply
 * engine computes through a hook.
 */
import { migrationPath, tagOfPath } from '../migrate/index.ts';
import type { Finding } from '../report/index.ts';
import { optional } from '../util/index.ts';
import type { ChangedFile } from './files.ts';
import type { Side } from './side.ts';
import type { MigrationItem, MigrationsSection } from './types.ts';

export interface MigrationsInput {
  readonly base: Side;
  readonly head: Side;
  readonly files: readonly ChangedFile[];
  /** RV-016 findings; `undefined` when the verification was not computed */
  readonly recorded?: readonly Finding[];
}

function item(input: MigrationsInput, tag: string, status: MigrationItem['status']): MigrationItem {
  const migration = input.head.migrations.get(tag) ?? input.base.migrations.get(tag);
  return { tag, ...optional('title', migration?.title), file: migrationPath(tag), status };
}

export function migrationsSection(input: MigrationsInput): MigrationsSection {
  const known = new Set(input.base.inventory);
  const merged = input.head.inventory.filter((tag) => !known.has(tag));
  const listed = new Set(merged.map(migrationPath));
  const changed = input.files
    .filter((file) => file.kind === 'migration' && !listed.has(file.path))
    .map((file) => ({ ...item(input, tagOfPath(file.path) ?? file.path, 'changed'), file: file.path }));
  return {
    recorded: { computed: input.recorded !== undefined, findings: input.recorded?.length ?? 0 },
    items: [...merged.map((tag) => item(input, tag, 'merged')), ...changed],
    inventoryChanged: input.files.some((file) => file.kind === 'inventory'),
  };
}
