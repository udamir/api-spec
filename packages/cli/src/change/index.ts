/** The change module (AD §9.7, §12.4, §16.1): replay of a migration on a moved target, rebase conflicts and resolutions. */
export {
  conflictMigration,
  conflictsData,
  conflictsMarkdown,
  listConflicts,
  readValueFile,
  runResolve,
  type ConflictList,
  type ConflictsInput,
  type ResolveInput,
  type ResolveResult,
} from './conflicts.ts';
export { buildChanges, draftsOf, type BlockSeed, type Draft, type Item, type KeyedItem } from './draft.ts';
export { causedBy, followFile, followPath, targetEvents, targetMigrations, type TargetMigration } from './events.ts';
export {
  choicesOf,
  conflictFindings,
  conflictRecord,
  noteFindings,
  openConflictFindings,
  rbFinding,
  resolveCommand,
} from './findings.ts';
export { ruleConflicts, type RuleConflictInput, type RuleConflicts } from './gate.ts';
export { branchFiles, type BranchFiles, type BranchFilesInput } from './carry.ts';
export { headRef, moveBranch, rebaseCommit, rebaseIdentity, treeWith, type CommitInput } from './git.ts';
export { CONFLICT_ID_LENGTH, conflictId } from './ids.ts';
export { rebaseRefs, same, withoutFragments } from './nodes.ts';
export {
  abortRebase,
  continueRebase,
  REBASE_TRAILER,
  startRebase,
  type RebaseInput,
  type RebaseOutcome,
  type RebaseStatus,
} from './rebase.ts';
export { replayMigration, type ReplayInput } from './replay.ts';
export { offeredChoices, resolveConflict, type ResolveOutcome } from './resolve.ts';
export { CHANGE_REGISTRY, CHANGE_RULES } from './rules.ts';
export { REBASE_STATE, parseState, readState, stateJson } from './state.ts';
export {
  STRATEGIES,
  type Choice,
  type RebasePhase,
  type RebaseState,
  type ReplayCase,
  type ReplayNote,
  type Replayed,
  type Strategy,
  type TargetEvent,
} from './types.ts';
