// `aspec lint migrate [documents..] [--from …] [--ruleset <file>] [--ignore-file <file>] [--native] [--write]`
// (STATUS stage M): the vendor configuration of the working directory to a `aspec-lint.yaml`, printed (or written with
// `--write`), with what changed on stderr; with documents, both configurations lint them and the results are compared.

import { access } from 'node:fs/promises';
import { relative } from 'node:path';
import type { RuleConversion } from '@api-spec/lint/convert';
import type {
  MigrateOptions,
  MigrationDialect,
  MigrationResult,
  NativeRuleMigration,
  VendorRuleMigration,
} from '@api-spec/lint/internal';
import { invalidChoices, list, parseArgs } from './args.ts';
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

const VENDOR_NAMES: Readonly<Record<MigrationDialect, string>> = {
  spectral: 'Spectral',
  redocly: 'Redocly',
  vacuum: 'vacuum',
  eslint: 'ESLint',
};

const shown = (cwd: string, file: string): string => relative(cwd, file);

const nativeLine = (rule: NativeRuleMigration): string =>
  [`  ${rule.rule} (${rule.setting.severity}) ← ${rule.vendorIds.join(', ')}`, ...rule.differences].join('; ');

/** What `--native` changed: the rules set natively, those left to the vendor, the custom rules. */
const nativeReport = (result: MigrationResult, cwd: string): string[] => {
  const native = result.rules.filter((rule): rule is NativeRuleMigration => rule.native);
  const vendor = result.rules.filter((rule): rule is VendorRuleMigration => !rule.native);
  const lines = [`Native rules (${String(native.length)}), set in aspec-lint.yaml:`, ...native.map(nativeLine)];
  if (vendor.length > 0)
    lines.push(
      `Rules kept with the vendor's semantics through the import (${String(vendor.length)}):`,
      ...vendor.map((rule) => `  ${rule.vendorIds.join(', ')} (${rule.rule}): ${rule.reason}`),
    );
  return [...lines, ...customLines(result, cwd)];
};

const customLines = (result: MigrationResult, cwd: string): string[] => {
  if (result.custom.length === 0) return [];
  const line = ({ name, file, functions }: MigrationResult['custom'][number]): string =>
    `  ${name} (${shown(cwd, file)})${functions.length === 0 ? '' : `: custom functions ${functions.join(', ')}`}`;
  return [`Custom rules, kept as they are (${String(result.custom.length)}):`, ...result.custom.map(line)];
};

/** The summary of a migration, for stderr (or stdout with `--write`). */
export const migrationReport = (result: MigrationResult, cwd: string, native: boolean): string => {
  const sources = result.sources.map((source) => `${shown(cwd, source.file)} (${VENDOR_NAMES[source.dialect]})`);
  const lines = [`Migrated ${sources.join(', ')}${native ? '' : ': imported unchanged, results stay the same'}`];
  if (result.ignoreFiles.length > 0)
    lines.push(`Ignore files: ${result.ignoreFiles.map((file) => shown(cwd, file)).join(', ')}`);
  lines.push(...(native ? nativeReport(result, cwd) : customLines(result, cwd)));
  for (const note of result.notes) lines.push(`Note: ${note}`);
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
  native: command.native,
  ...(command.files.length === 0 ? {} : { files: command.files }),
  ...(command.ignoreFiles === undefined ? {} : { ignoreFiles: command.ignoreFiles }),
});

const output = async (result: MigrationResult, command: MigrateCommand, io: CliIO): Promise<void> => {
  if (command.json) {
    await io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  const summary = migrationReport(result, io.cwd, command.native);
  if (!command.write) {
    await io.stdout(result.text);
    await io.stderr(summary);
    return;
  }
  await io.stdout(`Wrote ${shown(io.cwd, result.file)}\n${summary}`);
};

const convertedLine = (rule: RuleConversion): string =>
  `  ${rule.rule}: ${rule.fidelity}${rule.route === 'tree' ? ', a native tree rule' : `, kept: ${String(rule.reason)}`}`;

/** The custom rules `--native` converted, and those the import keeps, with why. */
const convertedLines = (rules: readonly RuleConversion[]): string => {
  const line = convertedLine;
  return `${['Custom rules through aspec lint convert:', ...rules.map(line)].join('\n')}\n`;
};

/**
 * `--native`: the custom rules converted by `aspec lint convert` (design chapter 16 §16.7.1): those whose conversion is
 * exact become native tree rules of the file, the others stay with the import.
 */
const withConvertedRules = async (result: MigrationResult, command: MigrateCommand, cwd: string) => {
  if (!command.native || result.sources.some((source) => source.dialect === 'eslint')) return { result, converted: [] };
  const { convertRules } = await import('@api-spec/lint/internal');
  const conversion = await convertRules({
    cwd,
    from: command.from,
    native: true,
    ...(command.files.length === 0 ? {} : { files: command.files }),
  });
  const custom = new Set(result.custom.map((rule) => rule.name));
  const converted = conversion.rules.filter((rule) => custom.has(rule.rule));
  return { result: { ...result, text: conversion.text }, converted };
};

/** Runs `migrate`. */
export const migrateCommand = async (command: MigrateCommand, io: CliIO): Promise<number> => {
  try {
    const { migrateConfiguration } = await import('@api-spec/lint/internal');
    const migrated = await withConvertedRules(await migrateConfiguration(optionsOf(command, io.cwd)), command, io.cwd);
    const result = migrated.result;
    if (command.write) {
      if (!command.force && (await exists(result.file)))
        throw new CliError(`${shown(io.cwd, result.file)} exists: use --force to replace it\n`);
      await io.writeFile(result.file, result.text);
    }
    await output({ ...result, written: command.write }, command, io);
    if (migrated.converted.length > 0) await io.stderr(convertedLines(migrated.converted));
    // ESLint configurations are not run by aspec lint, so there is nothing to compare with
    if (command.documents.length > 0 && result.sources.every((source) => source.dialect !== 'eslint'))
      await (
        await import('./migrateCompare.ts')
      ).compareMigration(result, { ...command, stdout: command.write && !command.json }, io);
    return 0;
  } catch (error) {
    return fail(error, false, io);
  }
};
