/** The migration format API (the migrate commands, capture and the apply engine come in later modules). */
export { parseConflicts, parseResolutions } from './conflicts.ts';
export {
  migrationFinding,
  parseGroup,
  parseMigration,
  parseMigrationValue,
  versionFragments,
  type DerivedValueHook,
  type MigrationProblem,
  type MigrationProblemCode,
  type ParseMigrationOptions,
  type ParsedMigration,
} from './format.ts';
export {
  appendInventory,
  inventoryJson,
  migrationPath,
  parseInventory,
  tagOfPath,
  writeInventory,
  type Inventory,
} from './inventory.ts';
export { MIGRATION_SCHEMA } from './schema.ts';
export { tagFindings, tagProblem, type TagContext } from './tag.ts';
export {
  CONFLICT_KINDS,
  RESOLUTION_TAKES,
  type ChangeGroup,
  type ChangeLocation,
  type ConflictBlock,
  type ConflictKind,
  type Migration,
  type Resolution,
  type ResolutionTake,
} from './types.ts';
export { diffEdits, migrationJson, writeMigration } from './write.ts';
