/**
 * The manifest's lint section (AD §4.6, §11.3): `severities` overrides the level of a rule that allows it (`off`
 * drops its findings), and `exceptions` waive the findings of such a rule, optionally for one file and pointer, until
 * their expiry date, compared with the reference date (never the clock). An override or exception for a rule that does
 * not allow it is an invalid manifest value (IN-006).
 */
import { MANIFEST_FILE, type LintException, type Manifest } from '../layout/index.ts';
import { CORE_REGISTRY, createFinding, type Finding, type RuleRegistry } from '../report/index.ts';
import { childPointer } from '../util/index.ts';
import { CONFIGURABLE } from './rules.ts';

export interface PolicyInput {
  readonly manifest: Manifest;
  readonly referenceDate: string;
  readonly rules: RuleRegistry;
}

export interface PolicyResult {
  readonly findings: readonly Finding[];
  /** IN-006 findings for overrides and exceptions the rules do not allow */
  readonly problems: readonly Finding[];
  readonly suppressed: number;
}

function invalid(pointer: string, actual: string): Finding {
  return createFinding(CORE_REGISTRY.require('IN-006'), {
    template: 'invalid-manifest',
    file: MANIFEST_FILE,
    pointer,
    actual,
  });
}

function problemsOf(manifest: Manifest, rules: RuleRegistry): Finding[] {
  const allowed = (rule: string): boolean => CONFIGURABLE.has(rule) && rules.get(rule) !== undefined;
  const severities = Object.keys(manifest.lint.severities)
    .filter((rule) => !allowed(rule))
    .map((rule) => invalid(childPointer('/lint/severities', rule), rule));
  const exceptions = manifest.lint.exceptions.flatMap((exception, index) =>
    allowed(exception.rule) ? [] : [invalid(`/lint/exceptions/${index}/rule`, exception.rule)],
  );
  return [...severities, ...exceptions];
}

function waives(exception: LintException, finding: Finding, day: string): boolean {
  return (
    exception.rule === finding.rule &&
    (exception.file === undefined || exception.file === finding.location.file) &&
    (exception.pointer === undefined || exception.pointer === finding.location.pointer) &&
    day <= exception.expires
  );
}

/** Applies severities and exceptions to the findings of configurable rules. */
export function applyPolicy(findings: readonly Finding[], input: PolicyInput): PolicyResult {
  const { severities, exceptions } = input.manifest.lint;
  const day = input.referenceDate.slice(0, 10);
  const kept: Finding[] = [];
  for (const finding of findings) {
    if (!CONFIGURABLE.has(finding.rule)) {
      kept.push(finding);
      continue;
    }
    const level = severities[finding.rule];
    if (level === 'off' || exceptions.some((exception) => waives(exception, finding, day))) continue;
    kept.push(level === undefined ? finding : { ...finding, level });
  }
  return {
    findings: kept,
    problems: problemsOf(input.manifest, input.rules),
    suppressed: findings.length - kept.length,
  };
}
