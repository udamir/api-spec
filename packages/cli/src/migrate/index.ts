/** The migrate module: the migration format, the apply engine, the expected tree, capture, tidy, show, status and the check stages. */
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
export {
  APPLIED_RECORD,
  appliedRecordText,
  editedSinceApply,
  migrationDigest,
  readRecord,
  runApply,
  stagedGate,
  treeHashes,
  uncapturedFiles,
  unrecordedFinding,
  type AppliedRecord,
  type ApplyInput,
  type ApplyOutcome,
  type ApplyStatus,
} from './apply.ts';
export {
  captureTree,
  compareFile,
  isContentEdit,
  parseRename,
  strippedContent,
  type CaptureInput,
  type CaptureResult,
  type Comparison,
  type RenameSpec,
} from './capture.ts';
export { derive, type Derived, type DeriveInput, type FileVersion } from './derive.ts';
export { diffContent, type ContentDiff, type RenameHint } from './diff.ts';
export { applyGroups, type ChangeOrigin, type EngineInput, type EngineResult } from './engine.ts';
export {
  EXPECTED_CACHE,
  applyToBase,
  baseOfStore,
  cachedExpected,
  computeExpected,
  derivedValueFindings,
  conflictFindings,
  expectedKey,
  layoutOf,
  readBase,
  sameBytes,
  textOf,
  type BaseTree,
  type Expected,
  type ExpectedFailure,
  type ExpectedOk,
} from './expected.ts';
export { applyTreeEdits, editValue } from './edits.ts';
export { foldGroups, foldLists, groupHead, type ContextOf } from './fold.ts';
export {
  changeAt,
  migrationGate,
  stableKey,
  storeOfFiles,
  treeOfFiles,
  withChanges,
  type GateCheck,
  type GateInput,
  type GateResult,
} from './gate.ts';
export {
  inventoryAt,
  mergedIntoHead,
  migrationFiles,
  openMigration,
  openMigrationFiles,
  readMigration,
  resolveTarget,
  type OpenMigration,
  type OpenResult,
  type Target,
} from './open.ts';
export { applyChange, canonicalContent, replayLists, sameContent } from './replay.ts';
export { MIGRATE_REGISTRY, MN_RULES } from './rules.ts';
export { findElement, showElement, type ShowOptions, type ShowOutcome } from './show.ts';
export { initCommit, migrationStages, targetMoved, type MigrationStageOptions } from './stages.ts';
export {
  contentContext,
  fileBytes,
  fileValue,
  isExpectedPath,
  newFile,
  stateOfTree,
  type ModelInfo,
  type StateFile,
  type TreeState,
} from './state.ts';
export { REBASE_STATE_FILE, rebaseInProgress, runStatus, type StatusInput, type StatusOutcome } from './status.ts';
export {
  PREPARE_TRAILERS,
  changedFromCommit,
  isPrepared,
  preparedFiles,
  preparedState,
  type PreparedInput,
  type PreparedState,
} from './prepared.ts';
export { contextResolver, equivalent, tidyMigration, type TidyInput, type TidyResult } from './tidy.ts';
export { baseOfExpected, firstDifference, locatedChanges, replay, treeDifferences, type Difference } from './verify.ts';
export { watchApply, watchFinding, type WatchEnd, type WatchInput } from './watch.ts';
export {
  runCapture,
  runNew,
  runTidy,
  writeMigrationFile,
  type CaptureOutcome,
  type CaptureRunInput,
  type NewInput,
  type NewOutcome,
  type TidyOutcome,
} from './workflow.ts';
export { expectedTreeStore, rangeRecordedChanges } from './review.ts';
