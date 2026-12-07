// Results to the outputs, as Spectral CLI writes them: `--display-only-failures` filtering, documentation URLs only
// with `--show-documentation-url`, every format to its output, then the exit status or the "No results" line. In the
// Redocly dialect (D-54) as `redocly lint` writes them instead (`redocly.ts`); the exit status is D-41's in both.

import { resolve } from 'node:path';
import type { LintResult, SeverityNumber } from '@api-spec/lint';
import { formatResults, isFormatName, type FormatOptions, type RuleMeta } from '@api-spec/lint/reporters';
import type { RuleInfo } from '@api-spec/lint';
import type { LintSettings } from './command.ts';
import type { CliIO } from './io.ts';
import type { FailSeverity } from './options.ts';
import {
  formatRun,
  isRedoclyDialect,
  isRedoclyFormat,
  textOf,
  wholeText,
  writeRedocly,
  type Formatted,
  type Group,
  type CliFormat,
  type RedoclyFormatName,
  type RedoclyRun,
} from './redocly.ts';

const SEVERITY: Readonly<Record<FailSeverity, SeverityNumber>> = { error: 0, warn: 1, info: 2, hint: 3 };

export const STDOUT = '<stdout>';

export type { CliFormat } from './redocly.ts';

/** True when a result is at or above the fail severity. */
const failing = (result: LintResult, failSeverity: FailSeverity): boolean => result.severity <= SEVERITY[failSeverity];

/** The results as the Spectral formats see them: Spectral's fields only. */
const spectralFields = (results: readonly LintResult[], settings: LintSettings): LintResult[] =>
  results.map(({ code, message, path, severity, source, range, documentationUrl }) => ({
    code,
    message,
    path,
    severity,
    range,
    ...(source === undefined ? {} : { source }),
    ...(settings.showDocumentationUrl && documentationUrl !== undefined ? { documentationUrl } : {}),
  }));

const ruleMetas = (rules: readonly RuleInfo[]): RuleMeta[] =>
  rules.map((rule) => ({
    name: rule.name,
    ...(rule.description === undefined ? {} : { description: rule.description }),
    ...(rule.documentationUrl === undefined ? {} : { documentationUrl: rule.documentationUrl }),
  }));

/** The results of a run, target by target, with the texts of sources the linter did not read from files (stdin). */
export interface Linted {
  readonly groups: readonly Group[];
  readonly texts: ReadonlyMap<string, string>;
}

export interface Outcome extends Linted {
  readonly results: readonly LintResult[];
  readonly rules: readonly RuleInfo[];
  readonly version: string;
  /** The configuration file (a `redocly.yaml`'s `apis` name the APIs in the Redocly dialect's lines). */
  readonly config?: string | null | undefined;
  /** Results the ignore files suppressed. */
  readonly ignored?: number | undefined;
}

const formatOptions = (outcome: Outcome, settings: LintSettings, io: CliIO, toStdout: boolean): FormatOptions => ({
  failSeverity: SEVERITY[settings.failSeverity],
  cwd: io.cwd,
  color: toStdout && io.color,
  width: toStdout ? io.width : undefined,
  rules: ruleMetas(outcome.rules),
  toolVersion: outcome.version,
  spectralCompat: settings.spectralCompat,
});

/** The formats with their outputs; without `--format`, the Redocly dialect writes `codeframe`. */
const outputsOf = (settings: LintSettings, redocly: boolean): (readonly [CliFormat, string])[] =>
  settings.outputs.map(([format, target]) => [redocly && settings.defaultFormat ? 'codeframe' : format, target]);

/** A format written by `src/report/redocly`: Redocly's names in its dialect, Redocly-only names always. */
const isRedoclyOutput = (format: CliFormat, redocly: boolean): format is RedoclyFormatName =>
  isRedoclyFormat(format) && (redocly || !isFormatName(format));

/** Reads the sources of the results (Redocly's code frames and end positions need their text). */
const textsOf = async (outcome: Outcome, settings: LintSettings, io: CliIO): Promise<Map<string, string>> => {
  const texts = new Map(outcome.texts);
  for (const source of new Set(outcome.results.map((result) => result.source))) {
    if (source === undefined || texts.has(source)) continue;
    const text = await io.readFile?.(source, settings.encoding).catch(() => undefined);
    if (text !== undefined) texts.set(source, text);
  }
  return texts;
};

interface Context {
  readonly outcome: Outcome;
  readonly settings: LintSettings;
  readonly io: CliIO;
  readonly redocly: boolean;
  readonly run: RedoclyRun;
}

const formatted = async (format: CliFormat, target: string, context: Context): Promise<Formatted> => {
  const { outcome, settings, io, redocly, run } = context;
  const toStdout = target === STDOUT;
  if (isRedoclyOutput(format, redocly)) return formatRun(format, run, toStdout && io.color);
  // the parser accepts only Spectral's and Redocly's names
  /* v8 ignore next */
  if (!isFormatName(format)) return wholeText('');
  return wholeText(
    formatResults(spectralFields(outcome.results, settings), format, formatOptions(outcome, settings, io, toStdout)),
  );
};

/** Writes every format to its output; the stdout one with Redocly's stderr lines in its dialect. */
const writeOutputs = async (context: Context): Promise<void> => {
  const { settings, io, redocly, run } = context;
  let stdout: Formatted = wholeText('');
  for (const [format, target] of outputsOf(settings, redocly)) {
    const output = await formatted(format, target, context);
    const text = textOf(output);
    if (target !== STDOUT) await io.writeFile(resolve(io.cwd, target), text.output);
    else if (redocly) stdout = output;
    else {
      await io.stdout(text.output);
      if (!settings.quiet) await io.stderr(text.hidden);
    }
  }
  if (redocly) await writeRedocly(run, stdout, io, settings.quiet);
};

/** `--display-only-failures`: the results at or above the fail severity, target by target. */
const shownGroups = (outcome: Outcome, settings: LintSettings): Group[] =>
  outcome.groups.map((group) => ({
    ...group,
    results: group.results.filter((result) => !settings.displayOnlyFailures || failing(result, settings.failSeverity)),
  }));

/** Writes every format to its output and returns the exit status (Spectral's `severeEnoughToFail`). */
export const report = async (outcome: Outcome, settings: LintSettings, io: CliIO): Promise<number> => {
  const groups = shownGroups(outcome, settings);
  const results = groups.flatMap((group) => group.results);
  const redocly = isRedoclyDialect(settings.compat);
  const shown: Outcome = { ...outcome, groups, results };
  const texts = outputsOf(settings, redocly).some(([format]) => isRedoclyOutput(format, redocly))
    ? await textsOf(shown, settings, io)
    : outcome.texts;
  const run: RedoclyRun = {
    groups,
    cwd: io.cwd,
    maxProblems: settings.maxProblems,
    version: outcome.version,
    ignored: outcome.ignored ?? 0,
    texts,
    config: outcome.config,
  };
  await writeOutputs({ outcome: shown, settings, io, redocly, run });
  if (results.length > 0) return results.some((result) => failing(result, settings.failSeverity)) ? 1 : 0;
  if (settings.quiet || redocly) return 0;
  const higher = settings.failSeverity === 'error' ? '' : 'or higher ';
  await io.stdout(`No results with a severity of '${settings.failSeverity}' ${higher}found!\n`);
  return 0;
};
