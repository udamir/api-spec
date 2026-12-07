// Help texts in yargs' layout (what Spectral CLI prints), with aspec lint's name.

import {
  CONFIG_OPTIONS,
  CONVERT_OPTIONS,
  GLOBAL_OPTIONS,
  LINT_OPTIONS,
  MIGRATE_OPTIONS,
  type OptionSpec,
} from './options.ts';

export const NAME = 'aspec lint';

const LINT_DESCRIPTION = 'lint JSON/YAML documents and protobuf modules from files';

const CONFIG_DESCRIPTION = "print the configuration: each rule's setting and the files that set it";

const MIGRATE_DESCRIPTION = 'migrate a Spectral, Redocly or vacuum configuration to aspec-lint.yaml';

const CONVERT_DESCRIPTION = "convert a configuration's custom rules to native tree rules and verify the results";

const EXPLAIN_DESCRIPTION =
  'explain a rule: what it checks, where it comes from, the presets and the configuration that set it';

const quoted = (values: readonly string[]): string => values.map((value) => `"${value}"`).join(', ');

const defaultText = (value: OptionSpec['default']): string => {
  if (value === undefined) return '';
  return ` [default: ${typeof value === 'string' ? `"${value}"` : String(value)}]`;
};

const typeText = (spec: OptionSpec): string =>
  `[${spec.type === 'array' ? 'string' : spec.type}]${spec.choices === undefined ? '' : ` [choices: ${quoted(spec.choices)}]`}${defaultText(spec.default)}`;

/** One option table: `  -e, --encoding  description  [string] …`, the first column padded as yargs pads it. */
const optionTable = (specs: readonly OptionSpec[]): string[] => {
  const none = specs.some((spec) => spec.alias !== undefined) ? '    ' : '';
  const left = (spec: OptionSpec): string => `  ${spec.alias === undefined ? none : `-${spec.alias}, `}--${spec.name}`;
  const width = Math.max(...specs.map((spec) => left(spec).length)) + 2;
  return specs.map((spec) => `${left(spec).padEnd(width)}${spec.description}  ${typeText(spec)}`);
};

/** `aspec lint --help` without a command. */
export const mainHelp = (): string =>
  [
    `${NAME} [command]`,
    '',
    'Commands:',
    `  ${NAME} [documents..]      ${LINT_DESCRIPTION}`,
    `  ${NAME} config print       ${CONFIG_DESCRIPTION}`,
    `  ${NAME} explain <rule-id>  ${EXPLAIN_DESCRIPTION}`,
    `  ${NAME} migrate            ${MIGRATE_DESCRIPTION}`,
    `  ${NAME} convert            ${CONVERT_DESCRIPTION}`,
    '',
    'Options:',
    ...optionTable(GLOBAL_OPTIONS),
  ].join('\n');

/** `aspec lint --help`. */
export const lintHelp = (): string =>
  [
    `${NAME} [documents..]`,
    '',
    LINT_DESCRIPTION,
    '',
    'Positionals:',
    '  documents  Location of JSON/YAML documents, .proto files or buf.yaml files. Can be either a file or a glob.  [array] [default: []]',
    '',
    'Options:',
    ...optionTable([...GLOBAL_OPTIONS, ...LINT_OPTIONS]),
  ].join('\n');

/** `aspec lint config --help`. */
export const configHelp = (): string =>
  [
    `${NAME} config print`,
    '',
    CONFIG_DESCRIPTION,
    '',
    'Options:',
    ...optionTable([...GLOBAL_OPTIONS, ...CONFIG_OPTIONS]),
  ].join('\n');

/** `aspec lint explain --help`. */
export const explainHelp = (): string =>
  [
    `${NAME} explain <rule-id>`,
    '',
    EXPLAIN_DESCRIPTION,
    '',
    'Positionals:',
    "  rule-id  a canonical rule id or any vendor's id of a rule (Spectral, Redocly, vacuum, buf, …)  [string]",
    '',
    'Options:',
    ...optionTable([...GLOBAL_OPTIONS, ...CONFIG_OPTIONS]),
  ].join('\n');

/** `aspec lint migrate --help`. */
export const migrateHelp = (): string =>
  [
    `${NAME} migrate [documents..]`,
    '',
    MIGRATE_DESCRIPTION,
    '',
    'Positionals:',
    '  documents  documents to lint with both configurations, comparing the results  [array] [default: []]',
    '',
    'Options:',
    ...optionTable([...GLOBAL_OPTIONS, ...MIGRATE_OPTIONS]),
  ].join('\n');

/** `aspec lint convert --help`. */
export const convertHelp = (): string =>
  [
    `${NAME} convert [configuration] [documents..]`,
    '',
    CONVERT_DESCRIPTION,
    '',
    'Positionals:',
    '  configuration  the Spectral, Redocly, vacuum, ESLint, aspec-lint.yaml or buf.yaml file (default: the one found)  [string]',
    '  documents      documents to lint with both configurations, comparing the results (exit 1 on a difference)  [array] [default: []]',
    '',
    'Options:',
    ...optionTable([...GLOBAL_OPTIONS, ...CONVERT_OPTIONS]),
  ].join('\n');
