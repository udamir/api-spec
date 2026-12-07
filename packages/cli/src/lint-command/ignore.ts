// Ignore files on the command line: notes about entries that could not be read, `--report-unused-suppressions`, and
// `--generate-ignore-file` (Redocly CLI 2.87.0's: every result written to the ignore file, nothing reported, exit 0).

import { itemAt } from '@api-spec/lint/internal';
import type { Linter, LintedResults } from '@api-spec/lint';
import { CliError } from './failure.ts';
import type { LintSettings } from './command.ts';
import type { CliIO } from './io.ts';

const PROTO = /(?:\.proto|(?:^|[\\/])buf(?:\.work)?\.yaml)$/;

/** Notes for what the ignore files hold that could not be read, unless `--quiet`. */
export const noteIgnoreFiles = async (linter: Linter, settings: LintSettings, io: CliIO): Promise<void> => {
  if (settings.quiet) return;
  for (const note of (await linter.suppressions()).notes) await io.stderr(`Note: ignore file ${note}\n`);
};

/** `--report-unused-suppressions`: one note per entry that suppressed no result of the documents linted. */
export const noteUnusedSuppressions = async (linter: Linter, settings: LintSettings, io: CliIO): Promise<void> => {
  if (!settings.reportUnusedSuppressions) return;
  for (const entry of (await linter.suppressions()).unused)
    await io.stderr(`Note: unused suppression in ${entry.ignoreFile}: ${entry.file} ${entry.rule} ${entry.pointer}\n`);
};

/**
 * `--generate-ignore-file`: lints the documents (ignore files not applied, so entries already there are written
 * again) and writes every result to the ignore file, keeping the entries of other files. Prints Redocly's count.
 */
export const generateIgnoreFile = async (
  linter: Linter,
  files: readonly string[],
  settings: LintSettings,
  io: CliIO,
): Promise<void> => {
  if (settings.stdin) throw new CliError('--generate-ignore-file needs documents: stdin is not read');
  const proto = files.filter((file) => PROTO.test(file));
  const targets = files.filter((file) => !PROTO.test(file) || file === proto[0]);
  const linted: LintedResults[] = [];
  let index = 0;
  for await (const results of linter.lintFiles(targets.map((file) => (PROTO.test(file) ? { proto } : file))))
    linted.push({ document: itemAt(targets, index++), results });
  const { problems } = await linter.generateIgnoreFile(linted);
  if (!settings.quiet) await io.stderr(`Explicitly ignored ${String(problems)} problem${problems === 1 ? '' : 's'}.\n`);
};
