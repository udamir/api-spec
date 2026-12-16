// The options of `aspec lint`: their names, aliases, choices and defaults, the cache and migration options included.

import { FORMAT_NAMES } from '@api-spec/lint/reporters';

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
    'ignore file to read (.aspec-lint-ignore.yaml format), more than one by repeating the flag; replaces the ignore files found and those aspec-lint.yaml names',
};

/** The ignore-file options of `lint` (the linter's `.aspec-lint-ignore.yaml`). */
export const IGNORE_OPTIONS: readonly OptionSpec[] = [
  IGNORE_FILE_OPTION,
  {
    name: 'generate-ignore-file',
    type: 'boolean',
    description:
      'write every result to the ignore file (the first --ignore-file, else the one aspec-lint.yaml names, else .aspec-lint-ignore.yaml next to the configuration file or in the working directory) instead of reporting',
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
    description: 'formatters to use for outputting results, more than one can be provided by using multiple flags',
    choices: FORMAT_NAMES,
    default: 'stylish',
  },
  {
    name: 'output',
    alias: 'o',
    type: 'string',
    description: `where to output results, can be a single file name, multiple "output.<format>" or missing to print to stdout`,
  },
  { name: 'stdin-filepath', type: 'string', description: 'path to a file to pretend that stdin comes from' },
  {
    name: 'ignore-references',
    type: 'boolean',
    description: 'do not read or dereference $refs',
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

export const MIGRATE_FROM = ['auto', 'spectral', 'redocly', 'vacuum'] as const;

export type MigrateFrom = (typeof MIGRATE_FROM)[number];

/** The options of `migrate`. */
export const MIGRATE_OPTIONS: readonly OptionSpec[] = [
  {
    name: 'from',
    type: 'string',
    description:
      'the configuration format to migrate (auto: the tool configuration files found, or the --ruleset files by their names and content)',
    choices: MIGRATE_FROM,
    default: 'auto',
  },
  {
    name: 'ruleset',
    alias: 'r',
    type: 'array',
    description:
      'a tool configuration file to migrate (a format that is never discovered needs it), more than one by repeating the flag',
  },
  IGNORE_FILE_OPTION,
  {
    name: 'native',
    type: 'boolean',
    description:
      'convert the rules to native ones (aspec lint convert --keep import): the imported tool configuration runs the rest',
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

/** What `convert --keep` does with the rules that do not convert. */
export const CONVERT_KEEP = ['drop', 'import'] as const;

export type ConvertKeep = (typeof CONVERT_KEEP)[number];

/** The options of `convert`. */
export const CONVERT_OPTIONS: readonly OptionSpec[] = [
  {
    name: 'write',
    type: 'string',
    description: 'write the configuration to the file (default: aspec-lint.yaml) instead of printing it',
  },
  { name: 'force', type: 'boolean', description: 'with --write, replace an existing file', default: false },
  {
    name: 'keep',
    type: 'string',
    description:
      'the rules that do not convert: dropped (reported only), or still run from the original files through an import',
    choices: CONVERT_KEEP,
    default: 'drop',
  },
  {
    name: 'verify',
    type: 'array',
    description:
      'documents to lint with both configurations, comparing the results per converted rule, more than one by repeating the flag',
  },
  { name: 'json', type: 'boolean', description: 'print the configuration and the report as JSON', default: false },
];
