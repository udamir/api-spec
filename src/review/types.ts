/**
 * Review report model (HLD §5.5, DD §6.17). Track D2.
 *
 * `ReviewReport` is the JSON content of `apicli review`; the report envelope (§5.6) wraps it (see `reviewEnvelope`).
 * Every field that carries API content (paths, identity paths, values, names, commit messages) is untrusted and is
 * rendered in Markdown only inside code spans or fenced blocks.
 */
import type { ChangeClass } from '../compare/types.ts';

export const REVIEW_SCHEMA = 'apispectree-review/1';

/** Section a ledger entry is assigned to (sections 2–8 of HLD §5.5, the verdict's "no API change" count, or 10). */
export type SectionId = 'verdict' | 'policy' | 'upstream' | 'shared' | 'copyGroups' | 'operations' | 'renames' | 'decisions' | 'unclassified';

export type FileStatus = 'added' | 'removed' | 'modified' | 'renamed';

/** One ledger entry (DD §6.17.2): a changed file, a changed node, a link line, a comment, or a classified API change. */
export interface LedgerEntry {
  id: string;
  kind: 'file' | 'node' | 'link' | 'comment' | 'api';
  /** head path (base path for removed files); x-untrusted */
  file?: string;
  /** base path of a renamed file; x-untrusted */
  fromFile?: string;
  status?: FileStatus;
  /** identity path inside the file (node/comment entries) or in the model (api entries); x-untrusted */
  identityPath?: string;
  action?: string;
  /** x-untrusted */
  before?: unknown;
  /** x-untrusted */
  after?: unknown;
  /** 1-based line in the head file (base file for removals) */
  line?: number;
  /** link entries */
  link?: { target: string; before?: string; after?: string };
  /** api entries */
  operation?: string;
  class?: ChangeClass;
  rule?: string;
  direction?: string;
  /** formatting-only file change */
  formattingOnly?: boolean;
  section?: SectionId;
  /** id of the section item that lists the entry */
  item?: string;
}

export interface Verdict {
  text: string;
  initialImport: boolean;
  partial: boolean;
  operations: { added: number; removed: number; changed: number };
  highestClass: 'breaking' | 'unclassified' | 'non-breaking' | 'documentation-only' | 'none' | 'unknown';
  noApiChange: boolean;
  noApiChangeCounts: { formatting: number; treeOnly: number };
  policyApprovalRequired: boolean;
  unclassifiedWarning: boolean;
  /** formatting-only file entries (counted, not listed elsewhere) */
  entries: string[];
}

export type PolicyItemType =
  | 'manifest' | 'link-removed' | 'link-added' | 'link-kind-changed' | 'link-removed-with-file' | 'link-added-with-file'
  | 'template-marker-removed' | 'template-marker-changed' | 'template-marker-added' | 'template-file';

export interface PolicyItem {
  id: string;
  type: PolicyItemType;
  file: string;
  /** manifest key path, link target, template marker; x-untrusted */
  subject?: string;
  before?: unknown;
  after?: unknown;
  /** manifest area: lint, sharing, bundle.stripExtensions, split, other */
  area?: string;
  /** copy group (origin path) the link joins or leaves */
  group?: string;
  /** operations whose marked parts a template file concerns */
  operations?: string[];
  approvalRequired: boolean;
  entries: string[];
}

export interface UpstreamRecordItem {
  id: string;
  file: string;
  source: string;
  verified: boolean;
  postSyncTreeDigest?: string;
  /** commit whose tree has the post-sync digest */
  syncCommit?: string;
  /** commits walked and cache statistics */
  walk: { commits: number; blobHits: number; blobMisses: number };
  summary?: unknown;
  changes?: unknown[];
  /** decisions from the sync commit's trailers */
  decisions: { conflictId: string; take: string; by: string }[];
  reason?: string;
}

export interface UpstreamSection {
  verified: boolean;
  records: UpstreamRecordItem[];
  /** ledger entries attributed to the upstream change (up to the sync commit) */
  entries: string[];
}

export interface ImpactOperation { operationId: string; useClasses: string[]; class: ChangeClass | 'unknown' }

export interface SharedItem {
  id: string;
  file: string;
  name?: string;
  kind: string;
  status: FileStatus;
  classification: { request?: ChangeClass; response?: ChangeClass; overall?: ChangeClass | 'unknown' };
  changes: { identityPath: string; action: string; class: ChangeClass; direction?: string; rule?: string }[];
  operations: ImpactOperation[];
  copies: { file: string; updated: boolean }[];
  derived: { file: string; updated: boolean }[];
  entries: string[];
}

export interface NormEdit { p: string; a: string; b?: unknown; c?: unknown }

export interface CopyPartition {
  members: { file: string; operationId?: string }[];
  edits: NormEdit[];
  /** YAML diff of one member (the first) */
  diff: string;
}

export interface CopyGroupItem {
  id: string;
  kind: 'copy' | 'template';
  /** origin path (copy) or `<template>/<part>` (template); x-untrusted */
  key: string;
  identical?: CopyPartition;
  variants: CopyPartition[];
  notUpdated: { file: string; operationId?: string }[];
  derivedNotUpdated: { file: string; operationId?: string }[];
  derivedUpdated: { file: string; operationId?: string }[];
  entries: string[];
}

export interface OperationChange {
  identityPath: string;
  action: string;
  class: ChangeClass;
  rule?: string;
  direction?: string;
  text: string;
  before?: unknown;
  after?: unknown;
}

export interface OperationItem {
  id: string;
  /** operationId, or `#document` (root file), `#exports` (exports/) */
  operationId: string;
  route?: string;
  status: 'added' | 'removed' | 'changed' | 'files-only';
  class: ChangeClass | 'none' | 'unknown';
  changes: OperationChange[];
  copyGroups: string[];
  file?: string;
  line?: number;
  files: string[];
  entries: string[];
}

export interface RenameItem {
  id: string;
  kind: 'operation' | 'schema' | 'file';
  from: string;
  to: string;
  nameChanged: boolean;
  breakingForGeneratedClients: boolean;
  entries: string[];
}

export interface MergeConflictDecision {
  id: string;
  groupId?: string;
  members?: string[];
  rule: string;
  file: string;
  identityPath: string;
  take: 'current' | 'incoming' | 'base' | 'both' | 'custom';
  by: string;
  byTrailer: boolean;
  classification?: Record<string, ChangeClass>;
  /** x-untrusted */
  values?: Record<string, unknown>;
}

export interface MergeDecisionItem {
  id: string;
  commit: string;
  parents: string[];
  author: string;
  conflicts: MergeConflictDecision[];
  auto: { rule: string; file: string; identityPath: string; detail?: string; side?: string }[];
  /** files that changed on both sides but could not be replayed (file-level conflicts) */
  skipped: { file: string; reason: string }[];
}

export interface DecisionsSection { merges: MergeDecisionItem[]; sync: { commit: string; decisions: { conflictId: string; take: string; by: string }[] }[] }

export interface FindingRef { id: string; rule: string; level: string; file?: string; text: string }

export interface CheckStatus { engine: 'runCheck' | 'fallback' | 'skipped'; newFindings: FindingRef[]; resolvedFindings: FindingRef[] }

export interface SideInfo {
  rev: string;
  commit?: string;
  state: 'tree' | 'no-tree' | 'migrated' | 'unbundled' | 'migration-failed';
  format?: number;
  reason?: string;
}

export interface ReviewReport {
  schema: typeof REVIEW_SCHEMA;
  base: SideInfo;
  head: SideInfo;
  status: 'complete' | 'incomplete';
  partialReason?: string;
  verdict: Verdict;
  policyApprovalRequired: boolean;
  policy: PolicyItem[];
  upstream: UpstreamSection | null;
  shared: SharedItem[];
  copyGroups: CopyGroupItem[];
  operations: OperationItem[];
  renames: RenameItem[];
  decisions: DecisionsSection;
  checkStatus: CheckStatus;
  unclassified: LedgerEntry[];
  ledger: LedgerEntry[];
  /** P-2 limit used by the md renderer (option, else manifest `review.mdMaxChars`, else 60,000) */
  mdMaxChars: number;
  stats: { files: number; nodes: number; apiChanges: number; ms: number; phases: Record<string, number> };
}
