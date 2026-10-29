/**
 * Migrations (docs/old/ASPEC-Migrations-Design.md v0.3): the migration is the only authored artefact; the preview is
 * generated from base + migration; `apply` materializes it on `main`; `rebase` realigns by replay.
 */
export * from './types.ts';
export { OPS, opDef, CATALOGUE_VERSION, OpError, type OpDef, type ChangeSpec } from './ops/index.ts';
export { compile, applyChange, replayNormalized, provenance, checkArgs, type CompileResult, type ChangeFailure } from './normalize.ts';
export { diffPrims, getAt, setAt, eqv } from './idpath.ts';
export { applyChangePrims, invertPrims, resolvedEndpointsOf, endpointsOf, entitiesOf, stripDerived } from './model.ts';
export { applyJsonPatch, mergePatchToJsonPatch, evalJsonPath, overlayTargets, toSelectorPointer, idPathToPointer } from './ops/lowlevel.ts';
export { parseMigration, serializeMigration, parseChangelog, serializeChangelog, migrationId, seqString } from './file.ts';
export { MemWorkspace, DirWorkspace, loadState, loadConfig, stateWrites, treeDigest, type Workspace, PENDING_DIR, APPLIED_DIR, CHANGELOG_PATH, PREVIEW_DIR } from './workspace.ts';
export { derive } from './derive.ts';
export { appliedRefs, readChangelog, lastSeq, readApplied, readPending, pendingPaths, reconstruct, baseState, stateAtCommit, materializingCommit, pendingOrder } from './history.ts';
export { materialize, initMigrations, applyPending, effectiveState, verify, verifyHashes, newBlockingFindings, stampLabel } from './apply.ts';
export type { ApplyOptions, ApplyReport } from './apply.ts';
export { MI_RULES, miFinding } from './rules.ts';
export { buildPreview, changeReport, renderMarkdown, renderHtml, renderJson, writePreview, editedPreviewFiles, watchPreview, showElement, erDiagram, reportDigest } from './preview.ts';
export { migrateCheck, migrateValidate, migrateFix, mergeConsecutive, changeForElement, mapFinding } from './check.ts';
export { migrateNew, addOperation, removeOperation, runWriter, parseWriterArgs, migrateShow } from './authoring.ts';
export { replay, rebaseMigration, listConflicts, resolveIn, resolveFromBlocks, resolveConflict, renamesOf, retarget, mainSince } from './rebase.ts';
export { inverseOf, migrateRevert, migrateBaseline, archiveApplied, changelogItems, renderChangelog, elementHistory } from './lifecycle.ts';
export { diffToChanges, primsToJsonPatch } from './convert.ts';
