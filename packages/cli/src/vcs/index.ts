export { openCatFile, parseBatchAnswer, type CatFileReader } from './catFile.ts';
export {
  commitTree,
  formatMessage,
  treeWithFiles,
  writeTree,
  type CommitTreeOptions,
  type Identity,
  type Trailer,
  type TreeWithFiles,
} from './commit.ts';
export { configGet, configSet } from './config.ts';
export { driverCommand, gitCommonDir, runDriver, type DriverFiles } from './driver.ts';
export { committerDate, parseAsOf, resolveReferenceDate, type ReferenceDateInput } from './date.ts';
export {
  checkRevision,
  firstLine,
  gitEnv,
  gitFailure,
  runGit,
  splitNul,
  text,
  type GitContext,
  type GitOutput,
  type GitRunOptions,
} from './exec.ts';
export { firstParentLog, parseLogRecord, type LogEntry } from './log.ts';
export {
  currentBranch,
  isAncestor,
  mergeBase,
  resolveRef,
  revParse,
  updateRef,
  type ObjectType,
  type UpdateRefOptions,
} from './refs.ts';
export {
  diffNameStatus,
  lsIndex,
  lsTree,
  parseIndexRecord,
  parseNameStatus,
  parseTreeRecord,
  readFileAt,
  restoreModes,
  tracksAny,
  type ChangeStatus,
  type IndexEntry,
  type NameStatus,
  type TreeEntry,
} from './tree.ts';
export {
  add,
  initRepo,
  isWorkTree,
  parseStatus,
  repoRoot,
  repositoryPrefix,
  statusPorcelain,
  type StatusEntry,
} from './worktree.ts';
