/**
 * Report envelope (HLD §5.6, Appendix C; DD §6.11.1–6.11.2).
 * The report object is built by the command, never by a renderer.
 * `schemas/report.schema.json` is generated from this file, `types.ts` and `lint/types.ts` (see schemaGen.ts).
 */
import { codePointCompare } from '../util/canon.ts';
import { SERIALIZER_ID, SERIALIZER_OPTIONS } from '../yaml/serialize.ts';
import type { Coverage } from '../lint/types.ts';
import { contextId, findingsCondition, selectExit, sortFindings, type ExitCondition, type Finding, type Level } from './types.ts';

export const REPORT_SCHEMA_VERSION = '1';
export const APICLI_VERSION = '0.0.0-poc';

export type AsOfSource = 'option' | 'head' | 'head-parents' | 'target' | 'clock';

export interface AsOf {
  /** ISO 8601 date-time */
  date: string;
  source: AsOfSource;
}

export interface Counts {
  total: number;
  byLevel: { E: number; N: number; W: number; I: number };
  byRule: Record<string, number>;
}

export interface Truncation { shown: number; total: number }

export interface Summary {
  /** fingerprints of root-cause findings (empty blockedBy), listed first */
  rootCauses: string[];
  truncated?: Truncation;
}

export interface PlanFile {
  path: string;
  beforeSha?: string;
  afterSha?: string;
}

export interface PlanOpRecord {
  id: string;
  action: 'create' | 'update' | 'rename' | 'move' | 'delete';
  files: PlanFile[];
  /** finding fingerprints */
  resolves: string[];
}

/** x-untrusted: planned changes carry names and locations taken from API content. */
export interface PlannedChangeRecord {
  type: string;
  /** x-untrusted */
  detail: unknown;
}

export interface RecoveredTransaction {
  txnId: string;
  command: string;
  state: string;
  action: 'rolled-back' | 'discarded' | 'completed';
  files: string[];
}

export interface SerializerInfo {
  library: string;
  options: Record<string, unknown>;
}

export interface Report {
  schemaVersion: string;
  command: string;
  /** x-untrusted: arguments can contain operation IDs and names */
  arguments: string[];
  apicliVersion: string;
  serializer: SerializerInfo;
  manifestDigest?: string;
  sourceDigest?: string;
  asOf?: AsOf;
  status: 'passed' | 'failed' | 'incomplete';
  exitCode: number;
  exitReason: ExitCondition;
  counts: Counts;
  summary: Summary;
  coverage: Coverage[];
  findings: Finding[];
  plan?: PlanOpRecord[];
  /** plan operation IDs applied by --write */
  applied?: string[];
  planned?: PlannedChangeRecord[];
  /** finding fingerprints resolved by a fix or patch */
  resolved?: string[];
  /** finding fingerprints that remain after a fix or patch */
  remaining?: string[];
  recovered?: RecoveredTransaction[];
  /** x-untrusted: merge conflicts (Track B) */
  conflicts?: unknown[];
  /** x-untrusted: conflict groups (Track B, D) */
  conflictGroups?: unknown[];
  /** x-untrusted: classified changes (review, impact) */
  changes?: unknown[];
  /** x-untrusted: copy groups (review) */
  copyGroups?: unknown[];
  policyApprovalRequired?: boolean;
  /** x-untrusted: upstream section (review) */
  upstream?: unknown;
  /** x-untrusted: bundle outputs */
  outputs?: unknown[];
  /** x-untrusted: command-specific data (unified diffs of template diff and similar) */
  data?: unknown;
}

export interface ReportFilters {
  file?: string[];
  operation?: string[];
  level?: Level[];
  maxFindings?: number;
}

export interface BuildReportInput {
  command: string;
  arguments?: string[];
  findings: Finding[];
  coverage?: Coverage[];
  strict?: boolean;
  /** extra exit conditions raised by the command */
  conditions?: ExitCondition[];
  asOf?: AsOf;
  manifestDigest?: string;
  sourceDigest?: string;
  filters?: ReportFilters;
  /** a command that informs rather than gates (review) always reports success */
  informOnly?: boolean;
  extra?: Partial<Report>;
}

/** Glob match for --file (`*` within a segment, `**` across segments). */
export function globMatch(glob: string, path: string): boolean {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++; } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`).test(path);
}

function matchesFilters(f: Finding, flt: ReportFilters): boolean {
  if (flt.level?.length && !flt.level.includes(f.level)) return false;
  if (flt.file?.length) {
    const files = [f.location.file, ...(f.related ?? []).map((r) => r.file)].filter((x): x is string => !!x);
    if (!files.some((p) => flt.file!.some((g) => globMatch(g, p)))) return false;
  }
  if (flt.operation?.length) {
    const op = f.context?.operationId;
    const inFolder = (id: string) => (f.location.file ?? '').includes(`/operations/${id}/`) || (f.location.file ?? '').startsWith(`operations/${id}/`);
    if (!flt.operation.some((id) => op === id || inFolder(id))) return false;
  }
  return true;
}

export function countFindings(findings: Finding[]): Counts {
  const byLevel = { E: 0, N: 0, W: 0, I: 0 };
  const byRule: Record<string, number> = {};
  for (const f of findings) {
    byLevel[f.level]++;
    byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
  }
  const sorted: Record<string, number> = {};
  for (const k of Object.keys(byRule).sort(codePointCompare)) sorted[k] = byRule[k]!;
  return { total: findings.length, byLevel, byRule: sorted };
}

/**
 * Build the envelope: sort, decide pass/fail on ALL findings, then filter and truncate (DD §6.11.2).
 */
export function buildReport(i: BuildReportInput): Report {
  const all = sortFindings(i.findings);
  const conds = new Set<ExitCondition>(i.conditions ?? []);
  conds.add(findingsCondition(all, i.strict));
  for (const c of i.coverage ?? []) if (c.state === 'failed' && c.reason?.startsWith('mandatory')) conds.add('incomplete');
  const exit = i.informOnly ? { code: 0, reason: 'success' as ExitCondition } : selectExit(conds);
  const flt = i.filters ?? {};
  let shown = all.filter((f) => matchesFilters(f, flt));
  // root causes first in the summary; the findings list keeps the contract order
  const rootCauses = shown.filter((f) => !f.blockedBy?.length);
  let truncated: Truncation | undefined;
  if (flt.maxFindings !== undefined && shown.length > flt.maxFindings) {
    // keep root causes preferentially, then the rest, in contract order
    const keep = new Set([...rootCauses, ...shown.filter((f) => f.blockedBy?.length)].slice(0, flt.maxFindings));
    truncated = { shown: keep.size, total: shown.length };
    shown = shown.filter((f) => keep.has(f));
  } else if (shown.length !== all.length) {
    truncated = { shown: shown.length, total: all.length };
  }
  const status: Report['status'] = exit.reason === 'incomplete' ? 'incomplete' : exit.code === 0 ? 'passed' : 'failed';
  const report: Report = {
    schemaVersion: REPORT_SCHEMA_VERSION,
    command: i.command,
    arguments: i.arguments ?? [],
    apicliVersion: APICLI_VERSION,
    serializer: { library: SERIALIZER_ID, options: { ...SERIALIZER_OPTIONS } as Record<string, unknown> },
    ...(i.manifestDigest ? { manifestDigest: i.manifestDigest } : {}),
    ...(i.sourceDigest ? { sourceDigest: i.sourceDigest } : {}),
    ...(i.asOf ? { asOf: i.asOf } : {}),
    status,
    exitCode: exit.code,
    exitReason: exit.reason,
    counts: countFindings(all),
    summary: { rootCauses: rootCauses.filter((f) => shown.includes(f)).map((f) => f.id), ...(truncated ? { truncated } : {}) },
    coverage: [...(i.coverage ?? [])].sort((a, b) => codePointCompare(a.rule, b.rule)),
    findings: shown,
    ...(i.extra ?? {}),
  };
  return report;
}

/** The context ID used in fingerprints and ordering (re-export for renderers). */
export { contextId };
