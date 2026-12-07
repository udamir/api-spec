// `aspec lint migrate <documents..>`: the documents linted with the vendor configuration (as fast-lint runs it without
// `aspec-lint.yaml`) and with the migrated one (read from memory, so nothing needs to be written), and the results
// compared as the converter's verifier compares them (file, code, severity, path, message, range, related, from).

import { readFile } from 'node:fs/promises';
import {
  loadRulesetUncached as loadRuleset,
  loadVendorFiles,
  type LoadedRuleset,
  type MigrationResult,
} from '@api-spec/lint/internal';
import type { Result } from '@api-spec/lint';
import { CliError } from './failure.ts';
import type { CliIO } from './io.ts';
import { listTargets } from './targets.ts';

/** Lines of differences shown at most. */
const SHOWN = 20;

/** The place of a result: its file, pointer and severity (a native rule's result has another code and message). */
const placeKey = (result: Result): string => JSON.stringify([result.source, result.pointer, result.severity]);

/** The results of `a` that `b` has no equal of by place (as many times as `a` has them more often). */
const unplaced = (a: readonly Result[], b: readonly Result[]): Result[] => {
  const counts = new Map<string, number>();
  for (const result of b) counts.set(placeKey(result), (counts.get(placeKey(result)) ?? 0) + 1);
  return a.filter((result) => {
    const left = counts.get(placeKey(result)) ?? 0;
    counts.set(placeKey(result), left - 1);
    return left <= 0;
  });
};

/** Counts by result code. */
const byCode = (results: readonly Result[]): Map<string, number> => {
  const codes = new Map<string, number>();
  for (const result of results) codes.set(result.code, (codes.get(result.code) ?? 0) + 1);
  return codes;
};

/** The vendor configuration as fast-lint ran it: one file, or the files merged without an order. */
const originalOf = (result: MigrationResult): Promise<string | LoadedRuleset> | string => {
  const files = result.sources.map((source) => source.file);
  const [only] = files;
  return files.length === 1 && only !== undefined ? only : loadVendorFiles(files);
};

/** The migrated configuration, read from its text. */
const migratedOf = (result: MigrationResult): Promise<LoadedRuleset> =>
  loadRuleset(result.file, {
    io: { readFile: (file) => (file === result.file ? Promise.resolve(result.text) : readFile(file, 'utf8')) },
  });

/** What the comparison needs of `migrate`'s arguments. */
export interface Comparison {
  readonly documents: readonly string[];
  /** `--ignore-file`: the ignore files the vendor configuration ran with (vacuum's `--ignore-file`). */
  readonly ignoreFiles: readonly string[] | undefined;
  /** Print to stdout (`--write` without `--json`), else stderr. */
  readonly stdout: boolean;
}

/**
 * Lints the documents with both configurations and reports how the results differ: the converter's verifier
 * (`@api-spec/lint/convert`, design chapter 16 §16.7.5), on the documents only.
 */
export const compareMigration = async (result: MigrationResult, command: Comparison, io: CliIO): Promise<void> => {
  const { files } = await listTargets(command.documents, false, io.cwd);
  if (files.length === 0) throw new CliError('No files found to compare. Please check your file path and try again\n');
  const { verify } = await import('@api-spec/lint/convert');
  const original = await originalOf(result);
  const ignoreFiles = command.ignoreFiles === undefined ? {} : { ignoreFiles: command.ignoreFiles };
  const verification = await verify(
    { ruleset: original, ...ignoreFiles },
    { ruleset: await migratedOf(result) },
    {
      documents: files,
      cwd: io.cwd,
      mutations: false,
    },
  );
  const lost = verification.differences.filter((d) => d.side === 'original').map((d) => d.result);
  const added = verification.differences.filter((d) => d.side === 'converted').map((d) => d.result);
  const moved = lost.length - unplaced(lost, added).length;
  const lines = [
    `Compared on ${String(files.length)} documents: ${String(verification.original)} results with the vendor configuration, ${String(verification.converted)} with aspec-lint.yaml; ${String(verification.original - lost.length)} identical, ${String(moved)} more at the same place with another result code or message`,
    ...[...byCode(lost)].map(
      ([code, count]) => `  - ${code}: ${String(count)} differ or only with the vendor configuration`,
    ),
    ...[...byCode(added)].map(([code, count]) => `  + ${code}: ${String(count)} differ or only with aspec-lint.yaml`),
  ];
  const shown =
    lines.length > SHOWN + 1 ? [...lines.slice(0, SHOWN + 1), `  … ${String(lines.length - SHOWN - 1)} more`] : lines;
  const text = `${shown.join('\n')}\n`;
  await (command.stdout ? io.stdout(text) : io.stderr(text));
};
