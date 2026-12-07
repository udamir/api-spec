// From parsed arguments to what to do: help, version, a usage error, or a lint with its settings. The checks of
// Spectral CLI's `lint` command (documents, formats and outputs) are reproduced with its messages.

import { itemAt } from '@api-spec/lint/internal';
import { isFormatName } from '@api-spec/lint/reporters';
import { isCompatMode, isEngine, type CompatMode, type EngineChoice } from '@api-spec/lint/internal';
import { invalidChoices, list, parseArgs, type ParsedArgs, type Value } from './args.ts';
import {
  CONFIG_OPTIONS,
  GLOBAL_OPTIONS,
  isEncoding,
  isFailSeverity,
  LINT_OPTIONS,
  type FailSeverity,
} from './options.ts';
import { isRedoclyFormat, type CliFormat } from './redocly.ts';
import { configHelp, convertHelp, explainHelp, lintHelp, mainHelp, migrateHelp } from './usage.ts';
import { convertArguments, type ConvertCommand } from './convertArgs.ts';
import { explainArguments, type ExplainCommand } from './explain.ts';
import { migrateArguments, type MigrateCommand } from './migrate.ts';

export interface LintSettings {
  /** Documents and globs; empty when stdin is read. */
  readonly documents: readonly string[];
  readonly stdin: boolean;
  readonly encoding: BufferEncoding;
  /** Each format with where it goes (`<stdout>` or a file). */
  readonly outputs: readonly (readonly [CliFormat, string])[];
  /** No `--format`: `stylish`, or `codeframe` in the Redocly dialect. */
  readonly defaultFormat: boolean;
  /** `--max-problems`: problems the Redocly formats show per API (default 100, Redocly's). */
  readonly maxProblems: number;
  /** `--compat` (D-54); `--spectral-compat` is `--compat spectral`. */
  readonly compat: CompatMode;
  /** `--compat spectral`: the formats byte-identical to Spectral 6.17.1's, quirks included (D-11). */
  readonly spectralCompat: boolean;
  readonly stdinFilepath: string | undefined;
  readonly resolver: string | undefined;
  /** `--ignore-references`: `$ref`s are plain data (Spectral with a no-op `--resolver`). */
  readonly ignoreReferences: boolean;
  readonly ruleset: string | undefined;
  readonly failSeverity: FailSeverity;
  readonly displayOnlyFailures: boolean;
  readonly ignoreUnknownFormat: boolean;
  readonly failOnUnmatchedGlobs: boolean;
  readonly showDocumentationUrl: boolean;
  readonly verbose: boolean;
  readonly quiet: boolean;
  /** `--cache` (default) / `--no-cache`: the result cache and the compile cache. */
  readonly cache: boolean;
  /** `--cache-dir` or `--cache-location`. */
  readonly cacheDir: string | undefined;
  /** `--engine`: the engine of the native rules. */
  readonly engine: EngineChoice;
  /** `--workers`: a count, or `auto`. */
  readonly workers: number | 'auto';
  /** `--generate-ignore-file`: write the results to the ignore file instead of reporting them. */
  readonly generateIgnoreFile: boolean;
  /** `--report-unused-suppressions`: notes for ignore-file entries that suppressed nothing. */
  readonly reportUnusedSuppressions: boolean;
  /** `--ignore-file` (repeatable): the ignore files, instead of those found or named by the configuration. */
  readonly ignoreFiles: readonly string[] | undefined;
}

export type Command =
  | { readonly kind: 'help'; readonly text: string }
  | { readonly kind: 'version' }
  | { readonly kind: 'usage'; readonly help: string; readonly message: string }
  | { readonly kind: 'lint'; readonly settings: LintSettings }
  | { readonly kind: 'config'; readonly ruleset: string | undefined; readonly json: boolean }
  | ExplainCommand
  | MigrateCommand
  | ConvertCommand;

const STDOUT = '<stdout>';

const text = (values: ReadonlyMap<string, Value>, name: string): string | undefined => {
  const value = values.get(name);
  return typeof value === 'string' ? value : undefined;
};

/** A value the parser checked against the option's choices, or the default. */
const choice = <T extends string>(
  values: ReadonlyMap<string, Value>,
  name: string,
  guard: (value: string) => value is T,
  fallback: T,
): T => {
  const value = text(values, name);
  return value !== undefined && guard(value) ? value : fallback;
};

const flag = (values: ReadonlyMap<string, Value>, name: string): boolean => values.get(name) === true;

/** Spectral's middleware: a missing output is stdout for the first format, a string output belongs to it. */
const outputMap = (args: ParsedArgs, formats: readonly string[]): Record<string, string> => {
  const first = itemAt(formats, 0);
  const outputs = Object.fromEntries(Object.entries(args.outputs).filter(([format]) => isCliFormat(format)));
  if (Object.keys(args.outputs).length === 0) return { [first]: text(args.values, 'output') ?? STDOUT };
  if (Object.keys(outputs).length >= formats.length) return outputs;
  const missing = formats.find((format) => !Object.hasOwn(outputs, format));
  if (missing !== undefined) outputs[missing] = STDOUT;
  return outputs;
};

/** Spectral's check of formats against outputs; the message of the first failure. */
const outputError = (formats: readonly string[], outputs: Record<string, string>): string | undefined => {
  const keys = Object.keys(outputs);
  if (formats.length === 1) {
    return keys.length === 1
      ? undefined
      : 'Output must be either string or unspecified when a single format is specified';
  }
  if (formats.length !== keys.length) return 'The number of outputs must match the number of formats';
  const missing = formats.filter((format) => !keys.includes(format));
  return missing.length === 0 ? undefined : `Missing outputs for the following formats: ${missing.join(', ')}`;
};

/** Spectral's and Redocly's format names. */
const isCliFormat = (name: string): name is CliFormat => isFormatName(name) || isRedoclyFormat(name);

const formatsOf = (values: ReadonlyMap<string, Value>): CliFormat[] => {
  const value = values.get('format');
  return Array.isArray(value) ? value.filter(isCliFormat) : ['stylish'];
};

const settingsOf = (args: ParsedArgs, stdin: boolean, outputs: Record<string, string>): LintSettings => {
  const values = args.values;
  const formats = formatsOf(values);
  return {
    documents: args.positionals.slice(1),
    stdin,
    encoding: choice(values, 'encoding', isEncoding, 'utf8'),
    // the checks gave every format an output
    /* v8 ignore next */
    outputs: formats.map((format) => [format, outputs[format] ?? STDOUT] as const),
    defaultFormat: !values.has('format'),
    maxProblems: Number(text(values, 'max-problems') ?? '100'),
    compat: compatOf(values),
    spectralCompat: compatOf(values) === 'spectral',
    stdinFilepath: text(values, 'stdin-filepath'),
    resolver: text(values, 'resolver'),
    ignoreReferences: flag(values, 'ignore-references'),
    ruleset: text(values, 'ruleset'),
    failSeverity: choice(values, 'fail-severity', isFailSeverity, 'error'),
    displayOnlyFailures: flag(values, 'display-only-failures'),
    ignoreUnknownFormat: flag(values, 'ignore-unknown-format'),
    failOnUnmatchedGlobs: flag(values, 'fail-on-unmatched-globs'),
    showDocumentationUrl: flag(values, 'show-documentation-url'),
    verbose: flag(values, 'verbose'),
    quiet: flag(values, 'quiet'),
    cache: values.get('cache') !== false,
    cacheDir: text(values, 'cache-dir') ?? text(values, 'cache-location'),
    engine: choice(values, 'engine', isEngine, 'auto'),
    workers: workersOf(text(values, 'workers')),
    generateIgnoreFile: flag(values, 'generate-ignore-file'),
    reportUnusedSuppressions: flag(values, 'report-unused-suppressions'),
    ignoreFiles: list(values, 'ignore-file'),
  };
};

/** `--compat`, or `spectral` for `--spectral-compat` (D-11 generalised by D-54). */
const compatOf = (values: ReadonlyMap<string, Value>): CompatMode =>
  flag(values, 'spectral-compat') ? 'spectral' : choice(values, 'compat', isCompatMode, 'auto');

/** `--spectral-compat` with another `--compat`: the two disagree. */
const compatError = (values: ReadonlyMap<string, Value>): string[] => {
  const compat = text(values, 'compat');
  return flag(values, 'spectral-compat') && compat !== undefined && compat !== 'spectral'
    ? [`Arguments spectral-compat and compat=${compat} are mutually exclusive (--spectral-compat is --compat spectral)`]
    : [];
};

const WORKERS = /^(?:auto|[1-9]\d*)$/;

/** `--max-problems` must be a whole number. */
const maxProblemsError = (values: ReadonlyMap<string, Value>): string[] => {
  const value = text(values, 'max-problems');
  return value === undefined || /^\d+$/.test(value)
    ? []
    : [`Argument: max-problems, Given: "${value}", Choices: 0, 1, 2, …`];
};

/** A checked `--workers` value: a count, else `auto`. */
const workersOf = (value: string | undefined): number | 'auto' =>
  value === undefined || value === 'auto' ? 'auto' : Number(value);

/** `--workers` must be `auto` or a positive integer. */
const workersError = (values: ReadonlyMap<string, Value>): string[] => {
  const value = text(values, 'workers');
  return value === undefined || WORKERS.test(value)
    ? []
    : [`Argument: workers, Given: "${value}", Choices: "auto", 1, 2, …`];
};

const unknownMessage = (unknown: readonly string[]): string =>
  `Unknown argument${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}`;

const usage = (message: string): Command => ({ kind: 'usage', help: lintHelp(), message });

const lintCommand = (args: ParsedArgs, stdinIsTTY: boolean): Command => {
  if (args.unknown.length > 0) return usage(unknownMessage(args.unknown));
  const invalid = [
    ...invalidChoices(args, LINT_OPTIONS),
    ...workersError(args.values),
    ...maxProblemsError(args.values),
    ...compatError(args.values),
  ];
  if (invalid.length > 0) return usage(`Invalid values:\n  ${invalid.join('\n  ')}`);
  const stdin = args.positionals.length === 1 && !stdinIsTTY;
  if (args.positionals.length === 1 && !stdin) return usage('No documents provided.');
  const formats = formatsOf(args.values);
  const outputs = outputMap(args, formats);
  const error = outputError(formats, outputs);
  return error === undefined ? { kind: 'lint', settings: settingsOf(args, stdin, outputs) } : usage(error);
};

const configUsage = (message: string): Command => ({ kind: 'usage', help: configHelp(), message });

/** `config print [--ruleset <file>] [--json]`. */
const configCommand = (argv: readonly string[]): Command => {
  const args = parseArgs(argv, [...GLOBAL_OPTIONS, ...CONFIG_OPTIONS]);
  if (args.values.get('help') === true) return { kind: 'help', text: configHelp() };
  if (args.unknown.length > 0) return configUsage(unknownMessage(args.unknown));
  const [, sub, ...rest] = args.positionals;
  if (sub !== 'print' || rest.length > 0)
    return configUsage(sub === undefined ? 'Missing command: print' : `Unknown command: ${[sub, ...rest].join(' ')}`);
  return { kind: 'config', ruleset: text(args.values, 'ruleset'), json: flag(args.values, 'json') };
};

/** `explain <rule-id> [--ruleset <file>] [--json]`. */
const explainCommand = (argv: readonly string[]): Command => {
  if (parseArgs(argv, [...GLOBAL_OPTIONS, ...CONFIG_OPTIONS]).values.get('help') === true)
    return { kind: 'help', text: explainHelp() };
  const parsed = explainArguments(argv);
  return 'message' in parsed ? { kind: 'usage', help: explainHelp(), message: parsed.message } : parsed;
};

/** `migrate [documents..] [--from …] [--ruleset <file>] [--ignore-file <file>] [--native] [--write] [--json]`. */
const migrateCommand = (argv: readonly string[]): Command => {
  if (parseArgs(argv, GLOBAL_OPTIONS).values.get('help') === true) return { kind: 'help', text: migrateHelp() };
  const parsed = migrateArguments(argv);
  return 'message' in parsed ? { kind: 'usage', help: migrateHelp(), message: parsed.message } : parsed;
};

/** `convert [configuration] [documents..] [--from …] [--accept approximate] [--strict] [--write] [--json]`. */
const convertCommand = (argv: readonly string[]): Command => {
  if (parseArgs(argv, GLOBAL_OPTIONS).values.get('help') === true) return { kind: 'help', text: convertHelp() };
  const parsed = convertArguments(argv);
  return 'message' in parsed ? { kind: 'usage', help: convertHelp(), message: parsed.message } : parsed;
};

/** What the arguments ask for. `stdinIsTTY`: without documents, stdin is read unless it is a terminal. */
export const commandOf = (argv: readonly string[], stdinIsTTY: boolean): Command => {
  const first = parseArgs(argv, [...GLOBAL_OPTIONS, ...CONFIG_OPTIONS]).positionals[0];
  if (first === 'config') return configCommand(argv);
  if (first === 'explain') return explainCommand(argv);
  if (first === 'migrate') return migrateCommand(argv);
  if (first === 'convert') return convertCommand(argv);
  const args = parseArgs(argv, [...GLOBAL_OPTIONS, ...LINT_OPTIONS]);
  const command = args.positionals[0];
  if (args.values.get('version') === true) return { kind: 'version' };
  if (args.values.get('help') === true) return { kind: 'help', text: command === 'lint' ? lintHelp() : mainHelp() };
  if (command === undefined) return { kind: 'usage', help: mainHelp(), message: '' };
  if (command !== 'lint') return { kind: 'usage', help: mainHelp(), message: `Unknown command: ${command}` };
  return lintCommand(args, stdinIsTTY);
};
