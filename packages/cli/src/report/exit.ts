/**
 * Exit code derivation (AD §16.7). Precedence: cancellation, internal failure, configuration, missing prerequisite,
 * incomplete analysis, conflicts, findings, normalization, success.
 */
import { EXIT_CODES, type ExitCondition } from '../util/index.ts';
import type { CoverageEntry, ExitOutcome, Finding } from './types.ts';

export const EXIT_PRECEDENCE: readonly ExitCondition[] = [
  'cancelled',
  'internal',
  'config',
  'missing',
  'incomplete',
  'conflicts',
  'findings',
  'normalization',
  'success',
];

/** The highest-precedence condition and its code; `success` when there is none. */
export function selectExit(conditions: Iterable<ExitCondition>): ExitOutcome {
  const present = new Set(conditions);
  const condition = EXIT_PRECEDENCE.find((c) => present.has(c)) ?? 'success';
  return { code: EXIT_CODES[condition], condition };
}

export interface ExitInput {
  readonly findings: readonly Finding[];
  /** Conditions the command raised itself */
  readonly conditions?: readonly ExitCondition[];
  readonly coverage?: readonly CoverageEntry[];
  /** `--strict`: warnings block too */
  readonly strict?: boolean;
  /** Informational commands (`diff`, `changelog`) exit 0 whenever the report was produced: findings do not count */
  readonly informational?: boolean;
  /** The exit condition a rule raises instead of its level's default */
  readonly conditionOf: (rule: string) => ExitCondition | undefined;
}

const GATING: ReadonlySet<ExitCondition> = new Set(['findings', 'normalization']);

/** The exit outcome of a report. */
export function deriveExit(input: ExitInput): ExitOutcome {
  const conditions = [...(input.conditions ?? [])];
  for (const finding of input.findings) conditions.push(findingCondition(finding, input));
  if ((input.coverage ?? []).some((entry) => entry.mandatory && entry.state === 'failed'))
    conditions.push('incomplete');
  const kept = input.informational === true ? conditions.filter((c) => !GATING.has(c)) : conditions;
  return selectExit(kept);
}

function findingCondition(finding: Finding, input: ExitInput): ExitCondition {
  const override = input.conditionOf(finding.rule);
  if (override !== undefined) return override;
  return LEVEL_CONDITION[finding.level](input.strict === true);
}

const LEVEL_CONDITION: Readonly<Record<Finding['level'], (strict: boolean) => ExitCondition>> = {
  E: () => 'findings',
  N: () => 'normalization',
  W: (strict) => (strict ? 'findings' : 'success'),
  I: () => 'success',
};
