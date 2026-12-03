/**
 * `aspec changelog [--from <tag|release|commit>] [--to <…>] [--migration <tag>] [--by ticket|endpoint|model]`
 * (AD §13.2): rendered from the inventory in merge order. The report's `data` is the changelog (`aspec-changelog/1`);
 * `--report md` (and the default text output) renders it. An unmerged `--migration` is rendered from the apply engine's
 * expected tree (`expectedTreeStore`). Exits 0 whenever the report was produced (AD §16.7).
 */
import { Option, type Command } from 'commander';
import { expectedTreeStore } from '../../migrate/index.ts';
import { buildReport } from '../../report/index.ts';
import {
  buildChangelog,
  renderChangelogMarkdown,
  type ChangelogBy,
  type ExpectedTreeProvider,
} from '../../review/index.ts';
import { optional } from '../../util/index.ts';
import type { CliContext, CommandEnv, CommandModule, CommandResult } from '../context.ts';
import { requireRepositoryRoot } from '../root.ts';

export interface ChangelogFlags {
  readonly from?: string;
  readonly to?: string;
  readonly migration?: string;
  readonly by: ChangelogBy;
}

export interface ChangelogHooks {
  readonly expectedTree?: ExpectedTreeProvider;
}

/** The `changelog` command body. */
export async function changelogCommand(
  env: CommandEnv,
  flags: ChangelogFlags,
  hooks: ChangelogHooks = {},
): Promise<CommandResult> {
  await requireRepositoryRoot(env.cwd);
  const changelog = await buildChangelog({
    cwd: env.cwd,
    by: flags.by,
    ...optional('from', flags.from),
    ...optional('to', flags.to),
    ...optional('migration', flags.migration),
    ...optional('expectedTree', hooks.expectedTree),
  });
  const report = buildReport({
    command: 'changelog',
    arguments: env.arguments,
    informational: true,
    rules: env.rules,
    data: changelog,
  });
  const render = (): string => renderChangelogMarkdown(changelog);
  return { report, formats: { md: render, text: render } };
}

/** The command module with the given expected-tree hook (none: an unmerged `--migration` is IN-006 `not-available`). */
export function changelogModule(hooks: ChangelogHooks = {}): CommandModule {
  return {
    register(program: Command, ctx: CliContext): void {
      program
        .command('changelog')
        .description('the changelog of the merged migrations, per ticket, endpoint or model (exit 0 when produced)')
        .option('--from <ref>', 'start after this migration tag, release tag or commit')
        .option('--to <ref>', 'end with this migration tag, or at this revision (default HEAD)')
        .option('--migration <tag>', 'one migration, merged or not')
        .addOption(
          new Option('--by <view>', 'per ticket, endpoint or model')
            .choices(['ticket', 'endpoint', 'model'])
            .default('ticket'),
        )
        .action((raw: ChangelogFlags) => {
          ctx.action('changelog', (env) => changelogCommand(env, raw, hooks));
        });
    },
  };
}

/** `changelog` wired to the apply engine's expected tree. */
export const register = changelogModule({ expectedTree: expectedTreeStore }).register;
