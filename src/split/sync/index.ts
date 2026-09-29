/** `split --sync` public API (Track D3). */
export { runSync, syncCore, plainSplitRecord, canonicalBase, inputDigestOf, type RunSyncOptions, type SyncResult, type CoreInput, type CoreResult, type RebaselineReport, type MatchSummary } from './sync.ts';
export { matchSides, structuralFingerprint, matchCommand, MATCH_THRESHOLD, MATCH_MARGIN, type SideMatch, type Ambiguity, type MatchBy, type MatchOptions } from './match.ts';
export { pin, type PinResult, type PinInput, type PlacementMigration, type OperationRename } from './pin.ts';
export { mergeSyncFile, mergeTriples, buildTriples, isDocumentationClash, type SyncConflict, type MergeOutput } from './merge.ts';
export { syncGate, modelOf, type SyncGateResult } from './gate.ts';
export { applyPlacementMigration, sp003Finding, type MigrationResult } from './migration.ts';
export { readSyncState, writeSyncState, removeSyncState, syncKey, syncStatePath, type SyncStateFile, type SyncSides } from './state.ts';
export { syncResolve, syncStatus, syncAbortState, hasSyncState } from './resolve.ts';
export { detectSyncRecordDivergence, type Mg012Result } from './mg012.ts';
export { Side, type FileMap, type SFile } from './side.ts';
