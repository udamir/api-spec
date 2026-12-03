/**
 * The report envelope (AD §16.6): sorting, counts, exit derivation on ALL findings, then filtering and truncation,
 * which never change pass or fail (AD §11.1).
 */
import { codePointCompare, optional, type ExitCondition, type Json, type Sha256 } from '../util/index.ts';
import { deriveExit } from './exit.ts';
import type { RuleRegistry } from './registry.ts';
import type {
  Counts,
  CoverageEntry,
  ExitOutcome,
  Finding,
  Level,
  PlannedOperation,
  ReferenceDate,
  Report,
  ReportStatus,
  Summary,
} from './types.ts';
import { ASPEC_VERSION, REPORT_SCHEMA_VERSION } from './version.ts';

/** Narrows what a report lists; never what is checked. */
export interface ReportFilter {
  /** Glob patterns (`*` within a segment, `**` across segments) matched against primary and related files */
  readonly files?: readonly string[];
  readonly levels?: readonly Level[];
  /** Endpoints (`operationId` or route) matched against the finding's API context */
  readonly endpoints?: readonly string[];
  readonly maxFindings?: number;
}

export interface ReportInput {
  readonly command: string;
  readonly arguments?: readonly string[];
  readonly findings?: readonly Finding[];
  readonly coverage?: readonly CoverageEntry[];
  readonly conditions?: readonly ExitCondition[];
  readonly strict?: boolean;
  readonly informational?: boolean;
  readonly referenceDate?: ReferenceDate;
  readonly manifestDigest?: Sha256;
  readonly sourceDigest?: Sha256;
  readonly plan?: readonly PlannedOperation[];
  readonly data?: Json;
  readonly filter?: ReportFilter;
  /** Registry used to find rule-specific exit conditions */
  readonly rules: RuleRegistry;
}

/** Contract order: file, pointer, rule, fingerprint (code point). */
export function sortFindings(findings: readonly Finding[]): readonly Finding[] {
  return [...findings].sort(compareFindings);
}

function compareFindings(a: Finding, b: Finding): number {
  return (
    codePointCompare(a.location.file ?? '', b.location.file ?? '') ||
    codePointCompare(a.location.pointer ?? '', b.location.pointer ?? '') ||
    codePointCompare(a.rule, b.rule) ||
    codePointCompare(a.id, b.id)
  );
}

export function countFindings(findings: readonly Finding[]): Counts {
  const byLevel = { E: 0, N: 0, W: 0, I: 0 };
  const byRule = new Map<string, number>();
  for (const finding of findings) {
    byLevel[finding.level] += 1;
    byRule.set(finding.rule, (byRule.get(finding.rule) ?? 0) + 1);
  }
  const sortedRules = [...byRule].sort(([a], [b]) => codePointCompare(a, b));
  return { total: findings.length, byLevel, byRule: Object.fromEntries(sortedRules) };
}

/** Glob match on a repository path: `*` matches within a segment, `**` across segments, `?` one character. */
export function globMatch(glob: string, path: string): boolean {
  const pattern = glob
    .replaceAll(/[.+^${}()|[\]\\]/g, '\\$&')
    .replaceAll('**/', '\u0000')
    .replaceAll('**', '\u0001')
    .replaceAll('*', '[^/]*')
    .replaceAll('?', '[^/]')
    .replaceAll('\u0000', '(?:.*/)?')
    .replaceAll('\u0001', '.*');
  return new RegExp(`^${pattern}$`).test(path);
}

function matchesEndpoint(finding: Finding, endpoints: readonly string[]): boolean {
  const { endpoint, route } = finding.context ?? {};
  return endpoints.length === 0 || endpoints.some((name) => name === endpoint || name === route);
}

function matchesFilter(finding: Finding, filter: ReportFilter): boolean {
  const levels = filter.levels ?? [];
  if (levels.length > 0 && !levels.includes(finding.level)) return false;
  return matchesEndpoint(finding, filter.endpoints ?? []) && matchesFiles(finding, filter);
}

function matchesFiles(finding: Finding, filter: ReportFilter): boolean {
  const globs = filter.files ?? [];
  if (globs.length === 0) return true;
  const files = [finding.location, ...(finding.related ?? [])].flatMap((location) => location.file ?? []);
  return files.some((file) => globs.some((glob) => globMatch(glob, file)));
}

interface Selection {
  readonly shown: readonly Finding[];
  readonly summary: Summary;
}

function isRoot(finding: Finding): boolean {
  return (finding.blockedBy ?? []).length === 0;
}

/** Filter, then truncate keeping root causes first; the list keeps contract order. */
function selectFindings(all: readonly Finding[], filter: ReportFilter): Selection {
  const matched = all.filter((finding) => matchesFilter(finding, filter));
  const limit = filter.maxFindings ?? matched.length;
  const keep = new Set([...matched.filter(isRoot), ...matched.filter((f) => !isRoot(f))].slice(0, limit));
  const shown = matched.filter((finding) => keep.has(finding));
  const truncated = shown.length === all.length ? undefined : { shown: shown.length, total: all.length };
  const rootCauses = shown.filter(isRoot).map((finding) => finding.id);
  return { shown, summary: { rootCauses, ...optional('truncated', truncated) } };
}

const STATUS: Readonly<Partial<Record<ExitCondition, ReportStatus>>> = {
  success: 'passed',
  incomplete: 'incomplete',
  cancelled: 'cancelled',
};

function statusOf(exit: ExitOutcome): ReportStatus {
  return STATUS[exit.condition] ?? 'failed';
}

/** Builds the report of a command run. */
export function buildReport(input: ReportInput): Report {
  const all = sortFindings(input.findings ?? []);
  const exit = deriveExit({
    findings: all,
    conditionOf: (rule) => input.rules.get(rule)?.condition,
    ...optional('conditions', input.conditions),
    ...optional('coverage', input.coverage),
    ...optional('strict', input.strict),
    ...optional('informational', input.informational),
  });
  const { shown, summary } = selectFindings(all, input.filter ?? {});
  const coverage = [...(input.coverage ?? [])].sort((a, b) => codePointCompare(a.stage, b.stage));
  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    command: input.command,
    arguments: input.arguments ?? [],
    aspecVersion: ASPEC_VERSION,
    ...optional('manifestDigest', input.manifestDigest),
    ...optional('sourceDigest', input.sourceDigest),
    ...optional('referenceDate', input.referenceDate),
    status: statusOf(exit),
    exit,
    counts: countFindings(all),
    summary,
    coverage,
    findings: shown,
    ...optional('plan', input.plan),
    ...optional('data', input.data),
  };
}
