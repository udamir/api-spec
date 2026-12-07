// The arguments of `aspec lint convert [configuration] [documents..]` (the command itself, `convert.ts`, loads only when
// it runs).

import { invalidChoices, list, parseArgs } from './args.ts';
import {
  CONVERT_EMIT,
  CONVERT_FROM,
  CONVERT_OPTIONS,
  GLOBAL_OPTIONS,
  type ConvertEmit,
  type ConvertFrom,
} from './options.ts';

export interface ConvertCommand {
  readonly kind: 'convert';
  /** The configuration file (`--ruleset`, else the first positional); undefined: found in the working directory. */
  readonly file: string | undefined;
  readonly documents: readonly string[];
  readonly from: ConvertFrom;
  /** `--emit`: converted Spectral rules as YAML, or as a TypeScript module. */
  readonly emit: ConvertEmit;
  readonly acceptApproximate: boolean;
  readonly ignoreFiles: readonly string[] | undefined;
  readonly mutations: boolean;
  readonly strict: boolean;
  readonly write: boolean;
  readonly force: boolean;
  readonly json: boolean;
}

const isFrom = (value: unknown): value is ConvertFrom => CONVERT_FROM.some((name) => name === value);

const isEmit = (value: unknown): value is ConvertEmit => CONVERT_EMIT.some((name) => name === value);

/** The parsed `convert` arguments, or the usage error. */
export const convertArguments = (argv: readonly string[]): ConvertCommand | { readonly message: string } => {
  const args = parseArgs(argv, [...GLOBAL_OPTIONS, ...CONVERT_OPTIONS]);
  if (args.unknown.length > 0) return { message: `Unknown arguments: ${args.unknown.join(', ')}` };
  const invalid = invalidChoices(args, CONVERT_OPTIONS);
  if (invalid.length > 0) return { message: `Invalid values:\n  ${invalid.join('\n  ')}` };
  const flag = (name: string): boolean => args.values.get(name) === true;
  const ruleset = args.values.get('ruleset');
  const [first, ...rest] = args.positionals.slice(1);
  const from = args.values.get('from');
  const emit = args.values.get('emit');
  return {
    kind: 'convert',
    file: typeof ruleset === 'string' ? ruleset : first,
    documents: typeof ruleset === 'string' ? args.positionals.slice(1) : rest,
    from: isFrom(from) ? from : 'auto',
    emit: isEmit(emit) ? emit : 'yaml',
    acceptApproximate: (list(args.values, 'accept') ?? []).includes('approximate'),
    ignoreFiles: list(args.values, 'ignore-file'),
    mutations: args.values.get('mutations') !== false,
    strict: flag('strict'),
    write: flag('write'),
    force: flag('force'),
    json: flag('json'),
  };
};
