/**
 * Findings of `init` and the stop signal of its pipeline: a stage that cannot go on throws `InitStop` with the findings
 * that explain why; `runInit` turns it into the report.
 */
import { CORE_RULES, createFinding, createRuleRegistry, type Finding, type FindingInput } from '../report/index.ts';
import { RV_RULES } from '../revision/index.ts';
import type { ExitCondition } from '../util/index.ts';
import { INIT_RULES } from './rules.ts';

const REGISTRY = createRuleRegistry([...CORE_RULES, ...RV_RULES, ...INIT_RULES]);

/** A finding of a rule `init` reports. */
export function initFinding(rule: string, input: FindingInput): Finding {
  return createFinding(REGISTRY.require(rule), input);
}

/** Stops the pipeline; nothing is written. */
export class InitStop extends Error {
  readonly findings: readonly Finding[];

  constructor(findings: readonly Finding[]) {
    super(`init stopped: ${findings.map((finding) => finding.rule).join(', ')}`);
    this.name = 'InitStop';
    this.findings = findings;
  }
}

/** Throws `InitStop` when any finding blocks (level E). */
export function stopOnErrors(findings: readonly Finding[]): void {
  if (findings.some((finding) => finding.level === 'E')) throw new InitStop(findings);
}

/**
 * Input refusals that are not verdicts on the API: a reference `init` may not follow is a configuration matter (exit
 * 2), one that does not resolve a missing prerequisite (exit 3). The rules are shared with `check`, where they are
 * findings (exit 1), so the condition is raised here and not by the rule definition.
 */
const INPUT_CONDITIONS: Readonly<Record<string, ExitCondition>> = { 'RF-001': 'config', 'RF-002': 'missing' };

/** The exit conditions the blocking input findings of an `init` run raise. */
export function initConditions(findings: readonly Finding[]): ExitCondition[] {
  return findings.flatMap((finding) => (finding.level === 'E' ? (INPUT_CONDITIONS[finding.rule] ?? []) : []));
}
