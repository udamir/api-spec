// `aspec lint convert [files..]`: the configuration files given (else the ones found in the working directory)
// converted to one `aspec-lint.yaml` over the native rules, printed on stdout (or written with `--write`) with a report
// row per rule on stderr; `--verify` lints documents with both configurations and compares the results per converted
// rule; `--json` prints the configuration and the report as one JSON object. Exit 0 when every rule converted (or is
// kept running with `--keep import`), 1 when some rule did not convert.

import { access } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import type { ConvertOptions, ConvertResult, Verification } from '@api-spec/lint/convert';
import { itemAt } from '@api-spec/lint/internal';
import type { ConvertCommand } from './convertArgs.ts';
import { CliError, fail } from './failure.ts';
import type { CliIO } from './io.ts';
import { listTargets } from './targets.ts';

/** The conversion `aspec lint convert` and `aspec lint migrate --native` run. */
export interface ConversionRequest {
  readonly files: readonly string[];
  readonly keep: 'import' | 'drop';
  readonly verify: readonly string[];
  /** The tool whose configurations the files are (given files are read as its, discovery finds only its files). */
  readonly from?: ConvertOptions['from'];
  /** Ignore files the configuration names. */
  readonly ignoreFiles?: readonly string[];
}

const COLUMNS = ['rule', 'file', 'outcome', 'target', 'note'] as const;

/** Aligned rows under a header. */
const table = (rows: readonly (readonly string[])[]): string[] => {
  const all = [COLUMNS, ...rows];
  const widths = COLUMNS.map((_, i) => Math.max(...all.map((row) => itemAt(row, i).length)));
  return all.map((row) =>
    row
      .map((cell, i) => cell.padEnd(itemAt(widths, i)))
      .join('  ')
      .trimEnd(),
  );
};

const verificationLines = (verification: Verification): string[] => [
  `Verified on ${String(verification.documents)} documents:`,
  ...verification.rules.map(
    (rule) =>
      `  ${rule.id} → ${rule.target.join(', ')}: ${String(rule.both)} both, ${String(rule.onlyVendor.length)} only ${rule.tool}, ${String(rule.onlyNative.length)} only native`,
  ),
  ...(verification.unmatched.length === 0
    ? []
    : [`  ${String(verification.unmatched.length)} native results of no converted rule`]),
  ...(verification.duplicated.length === 0
    ? []
    : [`  ${String(verification.duplicated.length)} results reported twice (by a kept tool for a converted rule)`]),
  ...(verification.skipped.length === 0
    ? []
    : [`Not verified (run by their tool only): ${verification.skipped.join(', ')}`]),
];

/** The report: one row per rule, the totals, the verification. */
export const conversionReport = (result: ConvertResult, verification?: Verification): string => {
  const rows = result.entries.map((entry) => [
    entry.id,
    entry.file,
    entry.outcome,
    (entry.target ?? []).join(', '),
    [entry.reason, entry.note].filter((part) => part !== undefined).join(': '),
  ]);
  const { totals } = result;
  const lines = [
    ...table(rows),
    '',
    `${String(totals.rules)} rules: ${String(totals.catalog)} catalog, ${String(totals.declarative)} declarative, ${String(totals.approximate)} approximate, ${String(totals.imported)} imported, ${String(totals.unconvertible)} unconvertible`,
    ...(verification === undefined ? [] : verificationLines(verification)),
  ];
  return `${lines.join('\n')}\n`;
};

/** 1 when some rule did not convert, else 0. */
export const statusOf = (result: ConvertResult): number => (result.totals.unconvertible > 0 ? 1 : 0);

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

/** The documents `--verify` names; rejects when a pattern matches nothing. */
const documentsOf = async (patterns: readonly string[], cwd: string): Promise<string[]> => {
  if (patterns.length === 0) return [];
  const { files } = await listTargets(patterns, false, cwd);
  if (files.length === 0)
    throw new CliError('No files found to verify with. Please check your file path and try again\n');
  return [...files];
};

/** Converts (and verifies) as requested. */
export const runConversion = async (request: ConversionRequest, cwd: string) => {
  const documents = await documentsOf(request.verify, cwd);
  const { convert, verify } = await import('@api-spec/lint/convert');
  const result = await convert({
    cwd,
    files: request.files,
    keep: request.keep,
    ...(request.from === undefined ? {} : { from: request.from }),
    ...(request.ignoreFiles === undefined ? {} : { ignoreFiles: request.ignoreFiles }),
  });
  const verification = documents.length === 0 ? undefined : await verify(result, { cwd, documents });
  return { result, verification };
};

/** Writes the configuration to `path`; an existing file is replaced only with `force`. */
export const writeConfiguration = async (path: string, text: string, force: boolean, io: CliIO): Promise<void> => {
  const file = resolve(io.cwd, path);
  if (!force && (await exists(file)))
    throw new CliError(`${relative(io.cwd, file)} exists: use --force to replace it\n`);
  await io.writeFile(file, text);
};

/** Prints the configuration (unless written) and the report, or both as JSON. */
export const printConversion = async (
  conversion: { readonly result: ConvertResult; readonly verification: Verification | undefined },
  options: { readonly json: boolean; readonly written: string | undefined },
  io: CliIO,
): Promise<void> => {
  const { result, verification } = conversion;
  if (options.json) {
    const { cwd: _cwd, ...rest } = result;
    const json = { ...rest, ...(verification === undefined ? {} : { verification }), written: options.written ?? null };
    await io.stdout(`${JSON.stringify(json, null, 2)}\n`);
    return;
  }
  if (options.written === undefined) await io.stdout(result.text);
  const report = conversionReport(result, verification);
  await io.stderr(options.written === undefined ? report : `${report}Wrote ${options.written}\n`);
};

/** Runs `convert`. */
export const convertCommand = async (command: ConvertCommand, io: CliIO): Promise<number> => {
  try {
    const conversion = await runConversion(command, io.cwd);
    if (command.write !== undefined) await writeConfiguration(command.write, conversion.result.text, command.force, io);
    await printConversion(conversion, { json: command.json, written: command.write }, io);
    return statusOf(conversion.result);
  } catch (error) {
    return fail(error, false, io);
  }
};
