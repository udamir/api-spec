// The arguments of `aspec lint convert [files..] [--write [path]] [--force] [--keep import|drop] [--json]
// [--verify <document>]` (the command itself, `convert.ts`, loads only when it runs).

import { invalidChoices, list, parseArgs } from './args.ts';
import { CONVERT_KEEP, CONVERT_OPTIONS, GLOBAL_OPTIONS, type ConvertKeep } from './options.ts';

/** The file `--write` writes when it names none. */
export const DEFAULT_OUTPUT = 'aspec-lint.yaml';

export interface ConvertCommand {
  readonly kind: 'convert';
  /** The configuration files to convert; empty: the ones found in the working directory. */
  readonly files: readonly string[];
  /** `--write`: the file to write (relative to the working directory); undefined: print the configuration. */
  readonly write: string | undefined;
  readonly force: boolean;
  readonly keep: ConvertKeep;
  /** `--verify`: the documents to compare the results on. */
  readonly verify: readonly string[];
  readonly json: boolean;
}

const isKeep = (value: unknown): value is ConvertKeep => CONVERT_KEEP.some((name) => name === value);

/** The parsed `convert` arguments (positionals after the command word), or the usage error. */
export const convertArguments = (argv: readonly string[]): ConvertCommand | { readonly message: string } => {
  const args = parseArgs(argv, [...GLOBAL_OPTIONS, ...CONVERT_OPTIONS]);
  if (args.unknown.length > 0) return { message: `Unknown arguments: ${args.unknown.join(', ')}` };
  const invalid = invalidChoices(args, CONVERT_OPTIONS);
  if (invalid.length > 0) return { message: `Invalid values:\n  ${invalid.join('\n  ')}` };
  const write = args.values.get('write');
  const keep = args.values.get('keep');
  const verify = list(args.values, 'verify') ?? [];
  if (verify.some((document) => document === '')) return { message: 'Not enough arguments: --verify needs a document' };
  return {
    kind: 'convert',
    files: args.positionals.slice(1),
    write: typeof write === 'string' ? (write === '' ? DEFAULT_OUTPUT : write) : undefined,
    force: args.values.get('force') === true,
    keep: isKeep(keep) ? keep : 'drop',
    verify,
    json: args.values.get('json') === true,
  };
};
