/**
 * `aspec conflicts [--only-open] [--migration <file>]` (AD §9.7 step 4, §12.4): the open rebase conflicts of the
 * migration (and, without `--only-open`, the recorded resolutions), each with its id, kind, file and identity path,
 * base, target and migration values, the target migration that caused it, the endpoints it reaches and the exact
 * `aspec resolve` commands. JSON is `report.data` (one RB-001 finding per open conflict, exit 7 while any remain);
 * Markdown and text render the list for people.
 */
import type { Command } from 'commander';
import {
  conflictFindings,
  conflictsData,
  conflictsMarkdown,
  listConflicts,
  type ConflictList,
} from '../../change/index.ts';
import { readManifest } from '../../layout/index.ts';
import { buildReport, type Finding, type Report } from '../../report/index.ts';
import { FsStore } from '../../store/index.ts';
import { optional, type JsonObject } from '../../util/index.ts';
import type { CliContext, CommandEnv, CommandResult } from '../context.ts';

export interface ConflictsFlags {
  readonly onlyOpen?: boolean;
  readonly migration?: string;
}

function report(env: CommandEnv, findings: readonly Finding[], data?: JsonObject): Report {
  return buildReport({
    command: 'conflicts',
    arguments: env.arguments,
    rules: env.rules,
    findings,
    ...optional('data', data),
  });
}

function rendered(list: ConflictList, onlyOpen: boolean): (report: Report) => string {
  return () => conflictsMarkdown(list, onlyOpen);
}

export function conflictsCommand(flags: ConflictsFlags): (env: CommandEnv) => Promise<CommandResult> {
  return async (env) => {
    const read = await readManifest(new FsStore(env.cwd));
    if (read.manifest === undefined) return { report: report(env, read.findings) };
    const list = await listConflicts({
      root: env.cwd,
      git: { cwd: env.cwd },
      manifest: read.manifest,
      ...optional('migration', flags.migration),
    });
    if ('findings' in list) return { report: report(env, list.findings) };
    const onlyOpen = flags.onlyOpen === true;
    const findings = conflictFindings(list.migration, list.open);
    const markdown = rendered(list, onlyOpen);
    return { report: report(env, findings, conflictsData(list, onlyOpen)), formats: { md: markdown, text: markdown } };
  };
}

export function register(program: Command, ctx: CliContext): void {
  program
    .command('conflicts')
    .description('list the rebase conflicts of the migration with their values and resolve commands')
    .option('--only-open', 'list only the open conflicts (not the recorded resolutions)')
    .option('--migration <file>', 'the migration (default: the one in rebase, else the open migration)')
    .action((flags: ConflictsFlags) => {
      ctx.action('conflicts', conflictsCommand(flags));
    });
}
