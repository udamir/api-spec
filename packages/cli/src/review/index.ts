/** The review module: `aspec diff`, `aspec changelog` and the MR report renderer (AD §13.1, §13.2, §13.4). */
export { buildChangelog, entryOf, expectedDiff, type ChangelogOptions } from './changelog.ts';
export { entryBody, renderChangelogMarkdown } from './changelogMarkdown.ts';
export { diffSides, type DiffInput } from './diff.ts';
export { decisionLine, renderDiffMarkdown, reviewSections, type DiffMarkdownOptions } from './diffMarkdown.ts';
export { inventoryAt, inventoryCommits, type InventoryCommit } from './history.ts';
export type {
  ExpectedTreeInput,
  ExpectedTreeProvider,
  RecordedChangeCheck,
  RecordedInput,
  ReviewHooks,
} from './hooks.ts';
export { mrReport, type CheckSummary, type MrReportInput } from './mr.ts';
export {
  closeSideCaches,
  emptySide,
  loadRevision,
  loadSide,
  sideCaches,
  type Side,
  type SideCaches,
  type SideLabel,
} from './side.ts';
export * from './types.ts';
