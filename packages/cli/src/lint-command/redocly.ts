// The Redocly dialect of the command line (D-54, design 13 §13.6): Redocly CLI 2.87.0's formats per API (the
// documents in order, `checkstyle` and `junit` once for all), its stderr lines (`validating …`, `… validated in`,
// "more problems hidden", the totals) and `codeframe` as the default format. The reporters' Redocly entry is loaded
// only when a Redocly format is written.

import { basename, relative, resolve } from 'node:path';
import type { LintResult } from '@api-spec/lint';
import type { FormatName } from '@api-spec/lint/reporters';
import type { ApiLine, RedoclyModule } from '@api-spec/lint/internal';
import type {
  RedoclyFormatName as RedoclyName,
  RedoclyFormatOptions,
  RedoclyOutput,
  RedoclyTotals,
} from '@api-spec/lint/reporters/redocly';
import { redoclyApiAlias, redoclyLocator, type CompatMode, type RedoclyLocate } from '@api-spec/lint/internal';
import type { CliIO } from './io.ts';

export type RedoclyFormatName = RedoclyName;

/** A `--format` value: Spectral's formats and Redocly's. */
export type CliFormat = FormatName | RedoclyFormatName;

/** Redocly's `--format` values (a test keeps them equal to the reporters' list). */
export const REDOCLY_FORMATS: readonly RedoclyFormatName[] = [
  'stylish',
  'codeframe',
  'json',
  'checkstyle',
  'codeclimate',
  'summary',
  'markdown',
  'github-actions',
  'junit',
];

export const isRedoclyFormat = (name: string): name is RedoclyFormatName =>
  REDOCLY_FORMATS.some((format) => format === name);

let module: Promise<RedoclyModule> | undefined;

const redocly = (): Promise<RedoclyModule> => {
  module ??= import('@api-spec/lint/internal').then((internal) => internal.loadRedoclyReporters());
  return module;
};

/** A `redocly.yaml` (or `.redocly.yaml`, `redocly.yml`) configuration file. */
const REDOCLY_CONFIG = /^\.?redocly\.ya?ml$/;

/**
 * The Redocly dialect: `--compat redocly` only; under `auto` a `redocly.yaml` is linted with fast-lint's own
 * reporters (owner decision 2026-12-04).
 */
export const isRedoclyDialect = (compat: CompatMode): boolean => compat === 'redocly';

/** The results of one linted target (an API in Redocly's words) and how long it took. */
export interface Group {
  readonly target: string;
  readonly results: readonly LintResult[];
  /** Milliseconds. */
  readonly elapsed: number;
}

export interface RedoclyRun {
  readonly groups: readonly Group[];
  readonly cwd: string;
  readonly maxProblems: number;
  readonly version: string;
  /** Problems the ignore files suppressed (Redocly's "explicitly ignored"). */
  readonly ignored: number;
  readonly texts: ReadonlyMap<string, string>;
  /** The configuration file: a `redocly.yaml`'s `apis` name the APIs whose root a target is. */
  readonly config?: string | null | undefined;
}

/** Formats written once for all APIs. */
const AGGREGATED = new Set<RedoclyFormatName>(['checkstyle', 'junit']);

const totalsOf = (lib: RedoclyModule, results: readonly LintResult[], ignored: number): RedoclyTotals =>
  lib.redoclyTotals(results, ignored);

/** Sources that are not JSON or YAML text: protobuf files and GraphQL schemas keep their own ranges. */
const NOT_YAML = /\.(?:proto|graphql|graphqls|gql)$/i;

/** Redocly's positions from the sources' YAML ASTs (JSON and YAML documents; other sources keep their ranges). */
const locatorOf = (run: RedoclyRun): NonNullable<RedoclyFormatOptions['locate']> => {
  const locators = new Map<string, RedoclyLocate | undefined>();
  return (source, path, onKey) => {
    if (!locators.has(source)) {
      const text = NOT_YAML.test(source) ? undefined : run.texts.get(source);
      locators.set(source, text === undefined ? undefined : redoclyLocator(text));
    }
    return locators.get(source)?.(path, onKey);
  };
};

const optionsOf = (run: RedoclyRun, color: boolean): RedoclyFormatOptions => ({
  cwd: run.cwd,
  color,
  maxProblems: run.maxProblems,
  version: run.version,
  readSource: (source) => run.texts.get(source),
  locate: locatorOf(run),
});

/** Ignored problems per API: all of them on a single API (the ignore files report a total only). */
const ignoredOf = (run: RedoclyRun): number => (run.groups.length === 1 ? run.ignored : 0);

/** One format: its output per API (`perApi`), or once for all APIs (`whole`) with its "more problems hidden" line. */
export interface Formatted {
  readonly perApi: readonly RedoclyOutput[];
  readonly whole: RedoclyOutput;
}

/** Formats the run's results in a Redocly format. */
export const formatRun = async (format: RedoclyFormatName, run: RedoclyRun, color: boolean): Promise<Formatted> => {
  const lib = await redocly();
  const options = optionsOf(run, color);
  if (AGGREGATED.has(format)) {
    const results = run.groups.flatMap((group) => group.results);
    const whole = lib.formatRedocly(results, format, { ...options, totals: totalsOf(lib, results, run.ignored) });
    return { perApi: [], whole };
  }
  const perApi = run.groups.map((group) =>
    lib.formatRedocly(group.results, format, { ...options, totals: totalsOf(lib, group.results, ignoredOf(run)) }),
  );
  return { perApi, whole: { output: '', hidden: '' } };
};

/** Text written once for all APIs (a Spectral format in the Redocly dialect). */
export const wholeText = (text: string): Formatted => ({ perApi: [], whole: { output: text, hidden: '' } });

/** Everything a format writes to its output, and its "more problems hidden" lines. */
export const textOf = (formatted: Formatted): RedoclyOutput => {
  const parts = [...formatted.perApi, formatted.whole];
  return { output: parts.map((part) => part.output).join(''), hidden: parts.map((part) => part.hidden).join('') };
};

/** The `validating` line's API: the target as Redocly prints it (`path.relative(process.cwd(), path)`), its alias. */
const apiLineOf = async (run: RedoclyRun, target: string, color: boolean): Promise<ApiLine> => {
  const file = resolve(run.cwd, target);
  const alias =
    typeof run.config === 'string' && REDOCLY_CONFIG.test(basename(run.config))
      ? await redoclyApiAlias(run.config, file)
      : undefined;
  return { path: relative(run.cwd, file), color, ...(alias === undefined ? {} : { alias }) };
};

/** Redocly's elapsed time; `<test>ms` under `NODE_ENV=test`, as its tests print it. */
const elapsedOf = (group: Group, io: CliIO): string =>
  io.env['NODE_ENV'] === 'test' ? '<test>ms' : `${String(Math.ceil(group.elapsed))}ms`;

/**
 * Writes the stdout format API by API between the stderr lines, as `redocly lint` does: `validating`, the API's
 * output, "more problems hidden", `validated in`; then a format written once for all, and the totals.
 */
export const writeRedocly = async (run: RedoclyRun, stdout: Formatted, io: CliIO, quiet: boolean): Promise<void> => {
  const lib = await redocly();
  const stderr = (text: string): Promise<void> => (quiet ? Promise.resolve() : io.stderr(text));
  for (const [index, group] of run.groups.entries()) {
    const line = await apiLineOf(run, group.target, io.errorColor);
    await stderr(lib.validatingLine(line));
    const output = stdout.perApi[index];
    await io.stdout(output?.output ?? '');
    await stderr((output?.hidden ?? '') + lib.validatedLine(line, elapsedOf(group, io)));
  }
  await io.stdout(stdout.whole.output);
  await stderr(stdout.whole.hidden);
  const results = run.groups.flatMap((group) => group.results);
  await stderr(lib.lintSummary(totalsOf(lib, results, run.ignored), run.groups.length, io.errorColor));
};
