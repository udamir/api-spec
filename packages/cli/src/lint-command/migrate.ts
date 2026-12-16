// `aspec lint migrate [--from …] [--ruleset <file>] [--ignore-file <file>] [--write] [--json]`: the vendor configuration
// of the working directory to an `aspec-lint.yaml` that imports it unchanged, printed (or written with `--write`), with
// what it did on stderr. `--native [documents..]` is `aspec lint convert --keep import` on the files found (or given
// with `--ruleset`): the rules convert to native ones, the others still run from the imported files, and the
// documents verify the conversion.

import { access } from 'node:fs/promises';
import { relative } from 'node:path';
import type { MigrateOptions, MigrationResult } from '@api-spec/lint/internal';
import type { ConvertOptions } from '@api-spec/lint/convert';
import { invalidChoices, list, parseArgs } from './args.ts';
import { DEFAULT_OUTPUT } from './convertArgs.ts';
import { CliError, fail } from './failure.ts';
import type { CliIO } from './io.ts';
import { GLOBAL_OPTIONS, MIGRATE_FROM, MIGRATE_OPTIONS, type MigrateFrom } from './options.ts';

export interface MigrateCommand {
  readonly kind: 'migrate';
  readonly documents: readonly string[];
  readonly from: MigrateFrom;
  readonly files: readonly string[];
  readonly ignoreFiles: readonly string[] | undefined;
  readonly native: boolean;
  readonly write: boolean;
  readonly force: boolean;
  readonly json: boolean;
}

const isFrom = (value: unknown): value is MigrateFrom => MIGRATE_FROM.some((name) => name === value);

/** The parsed `migrate` arguments, or the usage error. */
export const migrateArguments = (argv: readonly string[]): MigrateCommand | { readonly message: string } => {
  const args = parseArgs(argv, [...GLOBAL_OPTIONS, ...MIGRATE_OPTIONS]);
  if (args.unknown.length > 0) return { message: `Unknown arguments: ${args.unknown.join(', ')}` };
  const invalid = invalidChoices(args, MIGRATE_OPTIONS);
  if (invalid.length > 0) return { message: `Invalid values:\n  ${invalid.join('\n  ')}` };
  const from = args.values.get('from');
  const flag = (name: string): boolean => args.values.get(name) === true;
  if (args.positionals.length > 1 && !flag('native'))
    return { message: 'Documents verify a conversion: give them with --native' };
  return {
    kind: 'migrate',
    documents: args.positionals.slice(1),
    from: isFrom(from) ? from : 'auto',
    files: list(args.values, 'ruleset') ?? [],
    ignoreFiles: list(args.values, 'ignore-file'),
    native: flag('native'),
    write: flag('write'),
    force: flag('force'),
    json: flag('json'),
  };
};

const shown = (cwd: string, file: string): string => relative(cwd, file);

/** The summary of a migration, for stderr (or stdout with `--write`). */
export const migrationReport = (result: MigrationResult, cwd: string): string => {
  const sources = result.sources.map((source) => `${shown(cwd, source.file)} (${source.dialect})`);
  const lines = [`Migrated ${sources.join(', ')}: imported unchanged, results stay the same`];
  if (result.ignoreFiles.length > 0)
    lines.push(`Ignore files: ${result.ignoreFiles.map((file) => shown(cwd, file)).join(', ')}`);
  return `${lines.join('\n')}\n`;
};

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

const optionsOf = (command: MigrateCommand, cwd: string): MigrateOptions => ({
  cwd,
  from: command.from,
  ...(command.files.length === 0 ? {} : { files: command.files }),
  ...(command.ignoreFiles === undefined ? {} : { ignoreFiles: command.ignoreFiles }),
});

const output = async (result: MigrationResult, command: MigrateCommand, io: CliIO): Promise<void> => {
  if (command.json) {
    await io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  const summary = migrationReport(result, io.cwd);
  if (!command.write) {
    await io.stdout(result.text);
    await io.stderr(summary);
    return;
  }
  await io.stdout(`Wrote ${shown(io.cwd, result.file)}\n${summary}`);
};

/**
 * The tool that reads the dialect `--from` names, for the converter; undefined for `auto`. A dialect read by another
 * tool has no file name of its own to discover.
 */
const fromTool = async (command: MigrateCommand): Promise<ConvertOptions['from']> => {
  if (command.from === 'auto') return undefined;
  const tool = (await import('@api-spec/lint/convert')).toolOfDialect(command.from);
  if (tool !== command.from && command.files.length === 0)
    throw new CliError(`${command.from} rulesets are not discovered: give the ruleset file\n`);
  return tool;
};

/**
 * `--native`: the conversion of the files found (or given; `--from` selects the dialect), the rules that do not convert
 * kept running; `--ignore-file` names the ignore files in the configuration.
 */
const nativeMigration = async (command: MigrateCommand, io: CliIO): Promise<number> => {
  const { printConversion, runConversion, statusOf, writeConfiguration } = await import('./convert.ts');
  const from = await fromTool(command);
  const request = {
    files: command.files,
    keep: 'import' as const,
    verify: command.documents,
    ...(from === undefined ? {} : { from }),
    ...(command.ignoreFiles === undefined ? {} : { ignoreFiles: command.ignoreFiles }),
  };
  const conversion = await runConversion(request, io.cwd);
  const written = command.write ? DEFAULT_OUTPUT : undefined;
  if (written !== undefined) await writeConfiguration(written, conversion.result.text, command.force, io);
  await printConversion(conversion, { json: command.json, written }, io);
  return statusOf(conversion.result);
};

/** Runs `migrate`. */
export const migrateCommand = async (command: MigrateCommand, io: CliIO): Promise<number> => {
  try {
    if (command.native) return await nativeMigration(command, io);
    const { migrateConfiguration } = await import('@api-spec/lint/internal');
    const result = await migrateConfiguration(optionsOf(command, io.cwd));
    if (command.write) {
      if (!command.force && (await exists(result.file)))
        throw new CliError(`${shown(io.cwd, result.file)} exists: use --force to replace it\n`);
      await io.writeFile(result.file, result.text);
    }
    await output({ ...result, written: command.write }, command, io);
    return 0;
  } catch (error) {
    return fail(error, false, io);
  }
};
