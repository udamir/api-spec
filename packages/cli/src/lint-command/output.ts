// Results to the outputs: `--display-only-failures` filtering, documentation URLs only with `--show-documentation-url`,
// every format to its output, then the exit status or the "No results" line.

import { resolve } from 'node:path';
import type { LintResult, RuleInfo, SeverityNumber } from '@api-spec/lint';
import { formatResults, type FormatOptions, type RuleMeta } from '@api-spec/lint/reporters';
import type { LintSettings } from './command.ts';
import type { CliIO } from './io.ts';
import type { FailSeverity } from './options.ts';

const SEVERITY: Readonly<Record<FailSeverity, SeverityNumber>> = { error: 0, warn: 1, info: 2, hint: 3 };

export const STDOUT = '<stdout>';

/** The results of one target. */
export interface Group {
  readonly target: string;
  readonly results: readonly LintResult[];
}

/** True when a result is at or above the fail severity. */
const failing = (result: LintResult, failSeverity: FailSeverity): boolean => result.severity <= SEVERITY[failSeverity];

/** The results as the formats see them: documentation URLs only with `--show-documentation-url`. */
const shownFields = (results: readonly LintResult[], settings: LintSettings): LintResult[] =>
  results.map(({ code, message, path, severity, source, range, documentationUrl, tool }) => ({
    code,
    message,
    path,
    severity,
    range,
    ...(source === undefined ? {} : { source }),
    ...(tool === undefined ? {} : { tool }),
    ...(settings.showDocumentationUrl && documentationUrl !== undefined ? { documentationUrl } : {}),
  }));

const ruleMetas = (rules: readonly RuleInfo[]): RuleMeta[] =>
  rules.map((rule) => ({
    name: rule.name,
    ...(rule.description === undefined ? {} : { description: rule.description }),
    ...(rule.documentationUrl === undefined ? {} : { documentationUrl: rule.documentationUrl }),
  }));

/** The results of a run, target by target. */
export interface Linted {
  readonly groups: readonly Group[];
}

export interface Outcome extends Linted {
  readonly results: readonly LintResult[];
  readonly rules: readonly RuleInfo[];
  readonly version: string;
}

const formatOptions = (outcome: Outcome, settings: LintSettings, io: CliIO, toStdout: boolean): FormatOptions => ({
  failSeverity: SEVERITY[settings.failSeverity],
  cwd: io.cwd,
  color: toStdout && io.color,
  rules: ruleMetas(outcome.rules),
  toolVersion: outcome.version,
});

/** Writes every format to its output. */
const writeOutputs = async (outcome: Outcome, settings: LintSettings, io: CliIO): Promise<void> => {
  for (const [format, target] of settings.outputs) {
    const options = formatOptions(outcome, settings, io, target === STDOUT);
    const text = formatResults(shownFields(outcome.results, settings), format, options);
    if (target === STDOUT) await io.stdout(text);
    else await io.writeFile(resolve(io.cwd, target), text);
  }
};

/** Writes every format to its output and returns the exit status. */
export const report = async (outcome: Outcome, settings: LintSettings, io: CliIO): Promise<number> => {
  const results = outcome.groups
    .flatMap((group) => group.results)
    .filter((result) => !settings.displayOnlyFailures || failing(result, settings.failSeverity));
  await writeOutputs({ ...outcome, results }, settings, io);
  if (results.length > 0) return results.some((result) => failing(result, settings.failSeverity)) ? 1 : 0;
  if (settings.quiet) return 0;
  const higher = settings.failSeverity === 'error' ? '' : 'or higher ';
  await io.stdout(`No results with a severity of '${settings.failSeverity}' ${higher}found!\n`);
  return 0;
};
