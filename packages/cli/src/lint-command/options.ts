// The options of `fast-lint lint`: Spectral CLI's (same names, aliases, choices and defaults) plus the cache options.

import { FORMAT_NAMES } from '@api-spec/lint/reporters';
import { REDOCLY_FORMATS } from './redocly.ts';
import { COMPAT_MODES, ENGINES } from '@api-spec/lint/internal';

export type OptionType = 'string' | 'boolean' | 'array';

export interface OptionSpec {
  readonly name: string;
  readonly alias?: string;
  readonly type: OptionType;
  readonly description: string;
  readonly choices?: readonly string[];
  readonly default?: string | boolean;
}

export const ENCODINGS: readonly BufferEncoding[] = [
  'utf8',
  'ascii',
  'utf-8',
  'utf16le',
  'ucs2',
  'ucs-2',
  'base64',
  'latin1',
];

export const FAIL_SEVERITIES = ['error', 'warn', 'info', 'hint'] as const;

export type FailSeverity = (typeof FAIL_SEVERITIES)[number];

export const isEncoding = (value: string): value is BufferEncoding => ENCODINGS.some((encoding) => encoding === value);

export const isFailSeverity = (value: string): value is FailSeverity =>
  FAIL_SEVERITIES.some((severity) => severity === value);

/** `--version` and `--help`, which every command has. */
export const GLOBAL_OPTIONS: readonly OptionSpec[] = [
  { name: 'version', type: 'boolean', description: 'Show version number' },
  { name: 'help', type: 'boolean', description: 'Show help' },
];

/** The `--ignore-file` option (of `lint` and `migrate`). */
export const IGNORE_FILE_OPTION: OptionSpec = {
  name: 'ignore-file',
  type: 'array',
  description:
    "ignore file to read (Redocly's .redocly.lint-ignore.yaml format or vacuum's), more than one by repeating the flag; replaces the ignore files found and those aspec-lint.yaml names",
};

/** The ignore-file options of `lint` (Redocly's `.redocly.lint-ignore.yaml`). */
export const IGNORE_OPTIONS: readonly OptionSpec[] = [
  IGNORE_FILE_OPTION,
  {
    name: 'generate-ignore-file',
    type: 'boolean',
    description:
      "write every result to the ignore file (the first --ignore-file, else the one aspec-lint.yaml names, else .redocly.lint-ignore.yaml next to redocly.yaml or in the working directory) instead of reporting, as Redocly's --generate-ignore-file",
    default: false,
  },
  {
    name: 'report-unused-suppressions',
    type: 'boolean',
    description: 'list the ignore-file entries that suppressed no result of the documents linted',
    default: false,
  },
];

/** The options of `lint`, in the order of the help text. */
export const LINT_OPTIONS: readonly OptionSpec[] = [
  {
    name: 'encoding',
    alias: 'e',
    type: 'string',
    description: 'text encoding to use',
    choices: ENCODINGS,
    default: 'utf8',
  },
  {
    name: 'format',
    alias: 'f',
    type: 'array',
    description:
      'formatters to use for outputting results, more than one can be provided by using multiple flags (default codeframe in the Redocly dialect: --compat redocly)',
    choices: [...FORMAT_NAMES, ...REDOCLY_FORMATS.filter((format) => !FORMAT_NAMES.some((name) => name === format))],
    default: 'stylish',
  },
  {
    name: 'output',
    alias: 'o',
    type: 'string',
    description: `where to output results, can be a single file name, multiple "output.<format>" or missing to print to stdout`,
  },
  {
    name: 'compat',
    type: 'string',
    description:
      "vendor profile of results: spectral writes the formats byte for byte as Spectral 6.17.1 does, quirks included; redocly writes Redocly CLI 2.87.0's formats and lines; redocly, vacuum and native select those vendors' rule ids and profiles for catalog rules",
    choices: COMPAT_MODES,
    default: 'auto',
  },
  {
    name: 'max-problems',
    type: 'string',
    description: "problems the Redocly formats show per API, after errors first (Redocly's --max-problems)",
    default: '100',
  },
  {
    name: 'spectral-compat',
    type: 'boolean',
    description: 'same as --compat spectral',
    default: false,
  },
  { name: 'stdin-filepath', type: 'string', description: 'path to a file to pretend that stdin comes from' },
  { name: 'resolver', type: 'string', description: 'path to custom json-ref-resolver instance (not supported)' },
  {
    name: 'ignore-references',
    type: 'boolean',
    description: 'do not read or dereference $refs (what a no-op --resolver does in Spectral)',
    default: false,
  },
  { name: 'ruleset', alias: 'r', type: 'string', description: 'path/URL to a ruleset file' },
  {
    name: 'fail-severity',
    alias: 'F',
    type: 'string',
    description: 'results of this level or above will trigger a failure exit code',
    choices: FAIL_SEVERITIES,
    default: 'error',
  },
  {
    name: 'display-only-failures',
    alias: 'D',
    type: 'boolean',
    description: 'only output results equal to or greater than --fail-severity',
    default: false,
  },
  {
    name: 'ignore-unknown-format',
    type: 'boolean',
    description: 'do not warn about unmatched formats',
    default: false,
  },
  { name: 'fail-on-unmatched-globs', type: 'boolean', description: 'fail on unmatched glob patterns', default: false },
  {
    name: 'show-documentation-url',
    type: 'boolean',
    description: 'show documentation url in output result',
    default: false,
  },
  { name: 'verbose', alias: 'v', type: 'boolean', description: 'increase verbosity' },
  { name: 'quiet', alias: 'q', type: 'boolean', description: 'no logging - output only' },
  {
    name: 'cache',
    type: 'boolean',
    description:
      'reuse the results of unchanged documents and the compiled code of aspec lint and JavaScript rulesets (--no-cache: off)',
    default: true,
  },
  { name: 'cache-dir', type: 'string', description: 'directory of the result and compile caches' },
  { name: 'cache-location', type: 'string', description: 'same as --cache-dir' },
  {
    name: 'engine',
    type: 'string',
    description:
      'engine: auto (per rule), tree (native rules on the tree engine, certified Spectral rules on the tree route), fallback (as auto)',
    choices: ENGINES,
    default: 'auto',
  },
  {
    name: 'workers',
    type: 'string',
    description: 'worker processes for many documents: a number, or auto (by document size and CPUs)',
    default: 'auto',
  },
  ...IGNORE_OPTIONS,
];

/** The options of `config print`. */
export const CONFIG_OPTIONS: readonly OptionSpec[] = [
  {
    name: 'ruleset',
    alias: 'r',
    type: 'string',
    description: 'path/URL to a configuration file (default: the files found in the working directory)',
  },
  { name: 'json', type: 'boolean', description: 'print the configuration as JSON', default: false },
];

export const MIGRATE_FROM = ['auto', 'spectral', 'redocly', 'vacuum', 'eslint'] as const;

export type MigrateFrom = (typeof MIGRATE_FROM)[number];

/** The options of `migrate`. */
export const MIGRATE_OPTIONS: readonly OptionSpec[] = [
  {
    name: 'from',
    type: 'string',
    description:
      'the vendor configuration to migrate (auto: the .spectral.* file and redocly.yaml found, or --ruleset)',
    choices: MIGRATE_FROM,
    default: 'auto',
  },
  {
    name: 'ruleset',
    alias: 'r',
    type: 'array',
    description: 'vendor configuration file (a vacuum ruleset must be given), more than one by repeating the flag',
  },
  IGNORE_FILE_OPTION,
  {
    name: 'native',
    type: 'boolean',
    description: 'set every rule aspec lint implements natively by its aspec lint id; the vendor file keeps the rest',
    default: false,
  },
  { name: 'write', type: 'boolean', description: 'write aspec-lint.yaml instead of printing it', default: false },
  { name: 'force', type: 'boolean', description: 'with --write, replace an existing aspec-lint.yaml', default: false },
  {
    name: 'json',
    type: 'boolean',
    description: 'print the migration (configuration and changes) as JSON',
    default: false,
  },
];

/** The dialects `convert` reads besides aspec-lint.yaml and buf.yaml (known by their names). */
export const CONVERT_FROM = MIGRATE_FROM;

export type ConvertFrom = (typeof CONVERT_FROM)[number];

/** What `convert --emit` writes converted Spectral rules as. */
export const CONVERT_EMIT = ['yaml', 'ts'] as const;

export type ConvertEmit = (typeof CONVERT_EMIT)[number];

/** The options of `convert`. */
export const CONVERT_OPTIONS: readonly OptionSpec[] = [
  {
    name: 'from',
    type: 'string',
    description: 'the dialect of a vendor configuration (auto: by its name and content)',
    choices: CONVERT_FROM,
    default: 'auto',
  },
  {
    name: 'emit',
    type: 'string',
    description:
      "write converted Spectral rules as YAML declarative rules, or as TypeScript tree rules (aspec-lint.rules.ts) with Spectral's functions hosted",
    choices: CONVERT_EMIT,
    default: 'yaml',
  },
  {
    name: 'ruleset',
    alias: 'r',
    type: 'string',
    description: 'the configuration to convert (then every positional is a document)',
  },
  {
    name: 'accept',
    type: 'array',
    description: 'write approximate conversions too; each must verify identical, else it stays on the fallback route',
    choices: ['approximate'],
  },
  IGNORE_FILE_OPTION,
  {
    name: 'mutations',
    type: 'boolean',
    description: 'verify on generated mutations of the documents too (--no-mutations: the documents only)',
    default: true,
  },
  {
    name: 'strict',
    type: 'boolean',
    description: 'fail when a converted rule reports nothing on the documents and their mutations',
    default: false,
  },
  { name: 'write', type: 'boolean', description: 'write aspec-lint.yaml instead of printing it', default: false },
  { name: 'force', type: 'boolean', description: 'with --write, replace an existing aspec-lint.yaml', default: false },
  { name: 'json', type: 'boolean', description: 'print the conversion and its verification as JSON', default: false },
];
