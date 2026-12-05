/**
 * `aspec lint`'s report adapter (`--report`): the linter's results as findings of aspec's report envelope. Each result
 * code is an external rule `lint/<code>` (level from the result's severity: error E, warn W, info and hint I); the
 * finding is located at the result's file (relative to the working directory), JSON Pointer and range, and its
 * fingerprint is aspec's (rule, file, pointer, template), stable across line moves. The linter's message and path are
 * API content: they go in `actual`. The exit outcome is the linter's exit status (its `--fail-severity` decides).
 *
 * Only the shape of a result is known here (no import of `@aspec/lint`), so other commands never load the linter.
 */
import { isAbsolute, relative } from 'node:path';
import {
  buildReport,
  createFinding,
  defineExternalRule,
  type Finding,
  type Level,
  type Report,
  type RuleDef,
  type RuleRegistry,
} from '../report/index.ts';
import { renderReport, type ReportFormat } from '../report/render/index.ts';
import { formatPointer, type ExitCondition } from '../util/index.ts';
import type { CommandEnv, CommandResult } from './context.ts';

interface Position {
  readonly line: number;
  readonly character: number;
}

/** What the adapter reads of a lint result (`LintResult` of `@aspec/lint`). */
export interface LintResultShape {
  readonly code: string | number;
  readonly message: string;
  readonly path: readonly (string | number)[];
  /** 0 error, 1 warn, 2 info, 3 hint */
  readonly severity: number;
  readonly source?: string | undefined;
  readonly range: { readonly start: Position; readonly end: Position };
}

const LEVELS: readonly Level[] = ['E', 'W', 'I', 'I'];

/** aspec's exit condition for an exit status of the linter (AD §16.7). */
const CONDITIONS: Readonly<Record<number, ExitCondition>> = {
  0: 'success',
  1: 'findings',
  2: 'config',
  3: 'missing',
  4: 'internal',
};

/** The external rule of a result code. */
export function lintRule(code: string): RuleDef {
  return defineExternalRule({
    namespace: 'lint',
    code,
    level: 'W',
    title: code,
    description: `The aspec lint rule ${code} (aspec lint explain ${code} describes it).`,
    action: `Fix the document as the rule asks, or change the rule's setting in the lint configuration.`,
    templates: { result: 'The lint rule {code} reports a problem.' },
  });
}

function fileOf(source: string | undefined, cwd: string): string | undefined {
  if (source === undefined) return undefined;
  return isAbsolute(source) ? relative(cwd, source).split('\\').join('/') : source;
}

/** One result as a finding of its rule. */
export function lintFinding(result: LintResultShape, cwd: string): Finding {
  const code = String(result.code);
  const file = fileOf(result.source, cwd);
  const { start, end } = result.range;
  return createFinding(lintRule(code), {
    template: 'result',
    vars: { code },
    ...(file === undefined ? {} : { file }),
    pointer: formatPointer(result.path),
    range: {
      startLine: start.line + 1,
      startColumn: start.character + 1,
      endLine: end.line + 1,
      endColumn: end.character + 1,
    },
    level: LEVELS[result.severity] ?? 'I',
    actual: { message: result.message, path: result.path.map(String) },
  });
}

/** The registry with the rules of these findings, for the formats that describe rules (SARIF). */
function withLintRules(rules: RuleRegistry, findings: readonly Finding[]): RuleRegistry {
  const codes = new Set(findings.map((finding) => finding.rule.slice('lint/'.length)));
  return rules.with([...codes].filter((code) => rules.get(`lint/${code}`) === undefined).map(lintRule));
}

const FORMATS: readonly ReportFormat[] = ['text', 'json', 'md', 'sarif', 'gitlab-codequality'];

export interface LintOutcome {
  /** The linter's exit status */
  readonly status: number;
  readonly results: readonly LintResultShape[];
  /** The linter wrote its own output: no default text report */
  readonly written: boolean;
}

/** The report of an `aspec lint` run and its renderers (with the lint rules' metadata). */
export function lintReport(env: CommandEnv, outcome: LintOutcome): CommandResult {
  const findings = outcome.results.map((result) => lintFinding(result, env.cwd));
  const rules = withLintRules(env.rules, findings);
  const report: Report = buildReport({
    command: 'lint',
    arguments: env.arguments,
    findings,
    conditions: [CONDITIONS[outcome.status] ?? 'internal'],
    rules,
  });
  const formats = Object.fromEntries(FORMATS.map((format) => [format, (r: Report) => renderReport(r, format, rules)]));
  return { report, formats, written: outcome.written };
}
