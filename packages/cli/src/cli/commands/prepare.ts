/**
 * `aspec prepare [--target <ref>] [--migration <file>]` (AD §9.5, §13.4): makes the ticket branch mergeable into the
 * target in one transaction (mergeability, apply, `check --strict`, the reports in `.aspec/mr/`, the commit with the
 * target tip as a second parent). The report's `data` holds the outcome and `data.lines` its text summary. The check
 * hook is the `check` command's pipeline on the prepared tree; the report renderers are the CLI's.
 */
import type { Command } from 'commander';
import { readManifest } from '../../layout/index.ts';
import { buildReport, type Report } from '../../report/index.ts';
import { renderReport } from '../../report/render/index.ts';
import { FsStore, type FileStore } from '../../store/index.ts';
import { optional, type JsonObject } from '../../util/index.ts';
import { runPrepare, type PrepareHooks, type PrepareOutcome } from '../../workflow/index.ts';
import type { Target } from '../../migrate/index.ts';
import { resolveReferenceDate } from '../../vcs/index.ts';
import type { CliContext, CommandEnv, CommandResult } from '../context.ts';
import { checkData, checkReport, checkStore, type CheckFlags } from './check.ts';

export interface PrepareFlags {
  readonly target?: string;
  readonly migration?: string;
}

/**
 * `check --strict --target <ref>` of the prepared tree. The report's arguments are fixed and its reference date is
 * resolved once (the later of HEAD and the target tip, which the prepare commit keeps), so the report of a branch that
 * did not change is byte-identical on every run.
 */
function hooks(env: CommandEnv): PrepareHooks {
  return {
    check: async (store: FileStore, target: Target): Promise<Report> => {
      const date = await resolveReferenceDate({ git: { cwd: env.cwd }, target: target.commit, clock: env.clock });
      const flags: CheckFlags = { strict: true, target: target.ref, asOf: date.date };
      const run = await checkStore(env, flags, store);
      const fixed = { ...env, arguments: ['check', '--strict', '--target', target.ref] };
      return checkReport(fixed, run, { command: 'check', flags, data: checkData(run) });
    },
    render: (report, format) => renderReport(report, format, env.rules),
  };
}

function lines(outcome: PrepareOutcome): string[] {
  const file = outcome.migration?.file;
  const target = outcome.target === undefined ? '' : ` for ${outcome.target.ref}`;
  const head = {
    prepared: `${file ?? ''} prepared${target}`,
    'up-to-date': `${file ?? ''} up to date${target}`,
    refused: `not prepared${target}`,
  }[outcome.status];
  const commit = outcome.commit === undefined ? [] : [`commit: ${outcome.commit.slice(0, 7)}`];
  const reports = outcome.reports.length === 0 ? [] : [`reports: ${outcome.reports.join(', ')}`];
  return [head, ...commit, ...reports, `next: ${outcome.next}`];
}

function prepareData(outcome: PrepareOutcome): JsonObject {
  const migration = outcome.migration;
  return {
    status: outcome.status,
    ...(migration === undefined ? {} : { migration: migration.file, tag: migration.migration.tag }),
    ...(outcome.target === undefined ? {} : { target: { ref: outcome.target.ref, commit: outcome.target.commit } }),
    ...optional('base', outcome.base),
    ...(outcome.base === undefined ? {} : { rebased: migration?.migration.base !== outcome.base }),
    applied: outcome.applied,
    ...optional('commit', outcome.commit),
    reports: [...outcome.reports],
    ...(outcome.diff === undefined ? {} : { verdict: outcome.diff.verdict.text }),
    next: outcome.next,
    lines: lines(outcome),
  };
}

/** The `prepare` command body. */
export async function prepareCommand(env: CommandEnv, flags: PrepareFlags): Promise<CommandResult> {
  const read = await readManifest(new FsStore(env.cwd));
  const base = { command: 'prepare', arguments: env.arguments, rules: env.rules, strict: true };
  if (read.manifest === undefined) return { report: buildReport({ ...base, findings: read.findings }) };
  const outcome = await runPrepare({
    root: env.cwd,
    git: { cwd: env.cwd },
    manifest: read.manifest,
    ...optional('target', flags.target),
    ...optional('file', flags.migration),
    rules: env.rules,
    clock: env.clock,
    hooks: hooks(env),
  });
  const coverage = outcome.status === 'refused' ? (outcome.check?.coverage ?? []) : [];
  return { report: buildReport({ ...base, findings: outcome.findings, coverage, data: prepareData(outcome) }) };
}

export function register(program: Command, ctx: CliContext): void {
  program
    .command('prepare')
    .description('make the branch mergeable: re-apply on the target tip, check --strict, MR reports, commit')
    .option('--target <ref>', 'the target branch (default: the upstream, else origin/HEAD)')
    .option('--migration <file>', 'the migration (default: the open migration)')
    .action((flags: PrepareFlags) => {
      ctx.action('prepare', (env) => prepareCommand(env, flags));
    });
}
