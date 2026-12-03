/**
 * `aspec merge-file <base> <current> <incoming> [<path>] [--marker-size <n>] [--inner]` (AD §12.2, §12.5): the
 * semantic three-way merge of one tree file, as git's merge driver (`merge.aspec.driver = aspec merge-file %O %A %B
 * %P`). The result is written to `<current>` (git's `%A`); the exit code is 0 when the merge is clean and 1 when
 * conflicts remain, never anything else once the arguments parse. The report lists every conflict (MG rules) and
 * automatic decision (MG-011).
 */
import type { Command } from 'commander';
import {
  DEFAULT_MARKER_SIZE,
  driverFindings,
  parseMarkerSize,
  runDriver,
  type DriverOutcome,
} from '../../merge/index.ts';
import { buildReport } from '../../report/index.ts';
import { optional, type Json } from '../../util/index.ts';
import type { CliContext, CommandEnv, CommandResult } from '../context.ts';

export interface MergeFileOptions {
  readonly base: string;
  readonly current: string;
  readonly incoming: string;
  readonly path?: string;
  readonly markerSize: number;
  readonly inner: boolean;
  /** The process environment (git sets `GITHEAD_<id>` for a merge) */
  readonly environment: Readonly<Record<string, string | undefined>>;
}

function outcomeData(outcome: DriverOutcome): Json {
  return {
    path: outcome.path,
    clean: outcome.clean,
    ...optional('kind', outcome.kind?.root),
    ...optional('fallback', outcome.fallback),
    operation: outcome.operation.kind,
    conflicts: outcome.conflicts.length,
  };
}

/** The `merge-file` command body. */
export async function mergeFileCommand(env: CommandEnv, options: MergeFileOptions): Promise<CommandResult> {
  const { base, current, incoming, markerSize, inner } = options;
  const outcome = await runDriver(
    { base, current, incoming, markerSize, inner, ...optional('path', options.path) },
    { cwd: env.cwd, env: options.environment },
  );
  const report = buildReport({
    command: 'merge-file',
    arguments: env.arguments,
    rules: env.rules,
    findings: driverFindings(outcome),
    conditions: outcome.exitCode === 1 ? ['findings'] : [],
    data: outcomeData(outcome),
  });
  return { report };
}

export function register(program: Command, ctx: CliContext): void {
  const command = program
    .command('merge-file')
    .description(
      'three-way merge of one tree file (git merge driver); writes <current>, exits 0 when clean, 1 with conflicts',
    )
    .argument('<base>', 'the common ancestor (git %O)')
    .argument('<current>', 'this side; receives the result (git %A)')
    .argument('<incoming>', 'the other side (git %B)')
    .argument('[path]', 'repository path of the file (git %P)')
    .option('--marker-size <n>', 'conflict marker size (git %L)', String(DEFAULT_MARKER_SIZE))
    .option('--inner', 'merge a criss-cross virtual ancestor: no markers, unresolvable nodes keep the base');
  command.action((base: string, current: string, incoming: string, path: string | undefined) => {
    const flags = command.opts<Readonly<Record<string, unknown>>>();
    const options = {
      base,
      current,
      incoming,
      ...optional('path', path),
      markerSize: parseMarkerSize(flags['markerSize']),
      inner: flags['inner'] === true,
      environment: process.env,
    };
    ctx.action('merge-file', (env) => mergeFileCommand(env, options));
  });
}
