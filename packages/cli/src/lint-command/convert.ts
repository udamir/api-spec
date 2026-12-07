// `aspec lint convert [configuration] [documents..]` (design chapter 16 §16.7): the vendor configuration (given, else the
// one found in the working directory) converted to an `aspec-lint.yaml` with native tree rules, printed (or written with
// `--write`), with the per-rule report on stderr; both configurations lint the documents (without any: those the
// configuration names in `apis`, else the built-in samples) and generated mutations of them, and any difference makes
// the exit status 1.

import { access } from 'node:fs/promises';
import { relative } from 'node:path';
import { itemAt } from '@api-spec/lint/internal';
import type { ConvertRun, RuleConversion } from '@api-spec/lint/convert';
import type { ConvertCommand } from './convertArgs.ts';
import { CliError, fail } from './failure.ts';
import type { CliIO } from './io.ts';
import { listTargets } from './targets.ts';

const verifiedText = (rule: RuleConversion): string => {
  const verified = rule.verified;
  if (verified === undefined) return '–';
  const mutations =
    verified.mutations === 0 ? '' : `, ${String(verified.fired)}/${String(verified.mutations)} mutations fired`;
  const status = verified.differences.length === 0 ? '=' : `${String(verified.differences.length)} differ`;
  return `${String(verified.documents)} docs, ${String(verified.results)} results${mutations} ${status}`;
};

const COLUMNS = ['rule', 'source', 'route', 'fidelity', 'output', 'verified'] as const;

/** What the verification ran on, when no documents were given. */
const CORPUS: Readonly<Record<string, string>> = {
  documents: '',
  apis: " (the configuration's apis)",
  samples: ' (the built-in samples: give documents to verify on yours)',
};

/** The report: one row per rule, the counts per fidelity level, the verification and its differences. */
export const conversionReport = (run: ConvertRun): string => {
  const rows = run.rules.map((rule) => [
    rule.rule,
    rule.source,
    rule.route,
    rule.fidelity,
    rule.output,
    `${verifiedText(rule)}${rule.reason === undefined ? '' : `  ${rule.reason}`}`,
  ]);
  const widths = COLUMNS.map((column, i) => Math.max(column.length, ...rows.map((row) => itemAt(row, i).length)));
  const line = (cells: readonly string[]): string =>
    cells
      .map((cell, i) => cell.padEnd(itemAt(widths, i)))
      .join('  ')
      .trimEnd();
  const counts = new Map<string, number>();
  for (const rule of run.rules) counts.set(rule.fidelity, (counts.get(rule.fidelity) ?? 0) + 1);
  const lines = [
    line(COLUMNS),
    ...rows.map(line),
    '',
    [...counts].map(([level, n]) => `${level}: ${String(n)}`).join(', '),
  ];
  const verification = run.verification;
  if (verification === undefined) lines.push('Not verified: aspec lint does not run ESLint');
  else {
    lines.push(
      `Verified on ${String(verification.documents)} documents${CORPUS[verification.corpus ?? 'documents']} and ${String(verification.mutations)} mutations: ${String(verification.original)} results with the original configuration, ${String(verification.converted)} with the converted one, ${String(verification.differences.length)} differences`,
      ...verification.differences
        .slice(0, 20)
        .map(
          (d) =>
            `  ${d.side === 'original' ? '-' : '+'} ${d.result.code} ${d.result.pointer} ${d.result.message}${d.mutation === undefined ? '' : ` (${d.mutation})`}`,
        ),
    );
  }
  for (const note of run.notes) lines.push(`Note: ${note}`);
  return `${lines.join('\n')}\n`;
};

/** `--strict`: a converted rule that no document or mutation made report fails the run. */
const unexercised = (run: ConvertRun): readonly RuleConversion[] =>
  run.rules.filter((rule) => rule.route === 'tree' && rule.verified !== undefined && rule.verified.results === 0);

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

export const statusOf = (run: ConvertRun, command: ConvertCommand): number => {
  if ((run.verification?.differences.length ?? 0) > 0) return 1;
  return command.strict && unexercised(run).length > 0 ? 1 : 0;
};

const output = async (run: ConvertRun, command: ConvertCommand, io: CliIO): Promise<void> => {
  if (command.json) {
    const { verification, ...rest } = run;
    const json =
      verification === undefined
        ? rest
        : {
            ...rest,
            verification: { ...verification, rules: Object.fromEntries(verification.rules) },
          };
    await io.stdout(`${JSON.stringify(json, null, 2)}\n`);
    return;
  }
  const report = conversionReport(run);
  const { module } = run;
  if (!command.write) {
    await io.stdout(
      module === undefined ? run.text : `${run.text}\n// ${relative(io.cwd, module.file)}\n${module.text}`,
    );
    await io.stderr(report);
    return;
  }
  const written = [run.file, ...(module === undefined ? [] : [module.file])].map((file) => relative(io.cwd, file));
  await io.stdout(`Wrote ${written.join(', ')}\n${report}`);
};

/** Writes the configuration and its module; an existing file is replaced only with `--force`. */
const write = async (run: ConvertRun, command: ConvertCommand, io: CliIO): Promise<void> => {
  const files = [{ file: run.file, text: run.text }, ...(run.module === undefined ? [] : [run.module])];
  if (!command.force)
    for (const { file } of files)
      if (await exists(file)) throw new CliError(`${relative(io.cwd, file)} exists: use --force to replace it\n`);
  for (const { file, text } of files) await io.writeFile(file, text);
};

/** Runs `convert`. */
export const convertCommand = async (command: ConvertCommand, io: CliIO): Promise<number> => {
  try {
    const { files } = await listTargets(command.documents, false, io.cwd);
    if (command.documents.length > 0 && files.length === 0)
      throw new CliError('No files found to verify with. Please check your file path and try again\n');
    const { convert: convertAndVerify } = await import('@api-spec/lint/convert');
    const run = await convertAndVerify({
      cwd: io.cwd,
      ...(command.file === undefined ? {} : { file: command.file }),
      from: command.from,
      emit: command.emit,
      acceptApproximate: command.acceptApproximate,
      documents: files,
      mutations: command.mutations,
      ...(command.ignoreFiles === undefined ? {} : { ignoreFiles: command.ignoreFiles }),
    });
    if (command.write) await write(run, command, io);
    await output(run, command, io);
    return statusOf(run, command);
  } catch (error) {
    return fail(error, false, io);
  }
};
