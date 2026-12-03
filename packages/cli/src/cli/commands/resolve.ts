/**
 * `aspec resolve <id> (--take target|migration | --value-file <file> | --drop) [--migration <file>]` (AD §9.7 step 4,
 * §12.4): resolves one rebase conflict in the migration: the change is rewritten or dropped, the block removed and the
 * decision recorded under `resolutions:`. Exactly one choice is required (IN-006 otherwise); an unknown id or a choice
 * the conflict does not offer is RB-005. `report.data` holds the resolution and the conflicts that remain.
 */
import { Option, type Command } from 'commander';
import { conflictRecord, readValueFile, runResolve, type Choice } from '../../change/index.ts';
import { readManifest } from '../../layout/index.ts';
import { buildReport, type Finding, type Report } from '../../report/index.ts';
import { FsStore } from '../../store/index.ts';
import { AspecError, optional, type JsonObject } from '../../util/index.ts';
import type { CliContext, CommandEnv, CommandResult } from '../context.ts';

export interface ResolveFlags {
  readonly take?: 'target' | 'migration';
  readonly valueFile?: string;
  readonly drop?: boolean;
  readonly migration?: string;
}

function report(env: CommandEnv, findings: readonly Finding[], data?: JsonObject): Report {
  return buildReport({
    command: 'resolve',
    arguments: env.arguments,
    rules: env.rules,
    findings,
    ...optional('data', data),
  });
}

/** The one choice the flags name; none or several are IN-006. */
function chosen(flags: ResolveFlags): 'target' | 'migration' | 'value' | 'drop' {
  const named = [
    ...(flags.take === undefined ? [] : [flags.take]),
    ...(flags.valueFile === undefined ? [] : ['value' as const]),
    ...(flags.drop === true ? ['drop' as const] : []),
  ];
  const [only, ...more] = named;
  if (only === undefined || more.length > 0)
    throw new AspecError('config', {
      rule: 'IN-006',
      template: 'conflicting-options',
      actual: ['--take', '--value-file', '--drop'],
    });
  return only;
}

async function choiceOf(env: CommandEnv, flags: ResolveFlags): Promise<Choice | Finding> {
  const take = chosen(flags);
  if (take !== 'value') return { take };
  /* v8 ignore next -- the value choice is named by --value-file */
  const read = await readValueFile(env.cwd, flags.valueFile ?? '');
  return 'finding' in read ? read.finding : { take, value: read.value };
}

export function resolveCommand(id: string, flags: ResolveFlags): (env: CommandEnv) => Promise<CommandResult> {
  return async (env) => {
    const choice = await choiceOf(env, flags);
    if (!('take' in choice)) return { report: report(env, [choice]) };
    const read = await readManifest(new FsStore(env.cwd));
    if (read.manifest === undefined) return { report: report(env, read.findings) };
    const result = await runResolve({
      root: env.cwd,
      git: { cwd: env.cwd },
      manifest: read.manifest,
      id,
      choice,
      ...optional('migration', flags.migration),
    });
    const remaining = result.remaining.map(conflictRecord);
    const lines = [
      ...(result.resolution === undefined ? [] : [`${id} resolved: ${result.resolution.take}`]),
      `${remaining.length} conflict(s) open${remaining.length === 0 ? '; next: aspec rebase --continue' : ''}`,
    ];
    const data: JsonObject = {
      id,
      ...optional('migration', result.migration),
      ...(result.resolution === undefined ? {} : { take: result.resolution.take }),
      remaining,
      lines,
    };
    return { report: report(env, result.findings, data) };
  };
}

export function register(program: Command, ctx: CliContext): void {
  program
    .command('resolve')
    .description('resolve one rebase conflict in the migration')
    .argument('<id>', 'the conflict id (aspec conflicts lists them)')
    .addOption(
      new Option('--take <side>', 'keep the target value or the migration value').choices(['target', 'migration']),
    )
    .option('--value-file <file>', 'write the value in this YAML file')
    .option('--drop', 'drop the change')
    .option('--migration <file>', 'the migration (default: the one in rebase, else the open migration)')
    .action((id: string, flags: ResolveFlags) => {
      ctx.action('resolve', resolveCommand(id, flags));
    });
}
