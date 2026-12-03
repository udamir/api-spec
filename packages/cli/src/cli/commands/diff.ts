/**
 * `aspec diff --base <git-ref> [--head <git-ref>]` and `aspec diff --migration <tag>` (AD §13.1).
 *
 * Both sides are bundled from git objects (the head defaults to the working tree) and compared with the classifier;
 * the report's `data` is the diff (`aspec-diff/1`), `--report md` (and the default text output) renders its sections.
 * `--migration <tag>` diffs one migration against its base through the expected-tree hook (the apply engine's
 * `expectedTreeStore`); the recorded-change verification (RV-016, `rangeRecordedChanges`) runs through its hook and its
 * findings are the report's findings. Without hooks (`diffModule()`) the first is IN-006 `not-available`. Inside a
 * repository the cwd must be its root (IN-006 `repository-root`): revisions are read at repository paths. `diff` exits 0 whenever the report was produced (AD §16.7).
 */
import type { Command } from 'commander';
import { expectedTreeStore, migrationPath, parseMigration, rangeRecordedChanges } from '../../migrate/index.ts';
import { buildReport, type Finding } from '../../report/index.ts';
import {
  diffSides,
  expectedDiff,
  loadRevision,
  loadSide,
  renderDiffMarkdown,
  type DiffReport,
  type ReviewHooks,
  type Side,
} from '../../review/index.ts';
import { FsStore } from '../../store/index.ts';
import { AspecError, optional } from '../../util/index.ts';
import { checkRevision, type GitContext } from '../../vcs/index.ts';
import type { CliContext, CommandEnv, CommandModule, CommandResult } from '../context.ts';
import { requireRepositoryRoot } from '../root.ts';

export interface DiffFlags {
  readonly base?: string;
  readonly head?: string;
  readonly migration?: string;
}

function refuse(template: string, actual: readonly string[]): never {
  throw new AspecError('config', { rule: 'IN-006', template, actual: [...actual] });
}

type Mode =
  | { readonly kind: 'revisions'; readonly base: string; readonly head?: string }
  | { readonly kind: 'migration'; readonly tag: string };

function modeOf(flags: DiffFlags): Mode {
  if (flags.migration !== undefined) {
    if (flags.base !== undefined || flags.head !== undefined)
      refuse('conflicting-options', ['--migration', '--base', '--head']);
    return { kind: 'migration', tag: flags.migration };
  }
  if (flags.base === undefined) refuse('invalid-option', ['--base']);
  return { kind: 'revisions', base: flags.base, ...optional('head', flags.head) };
}

async function revisionDiff(
  env: CommandEnv,
  flags: { readonly base: string; readonly head?: string },
  hooks: ReviewHooks,
) {
  const git: GitContext = { cwd: env.cwd };
  const base = await loadRevision(git, checkRevision(flags.base));
  const head: Side =
    flags.head === undefined
      ? await loadSide(new FsStore(env.cwd), { rev: 'working tree' })
      : await loadRevision(git, checkRevision(flags.head));
  const known = new Set(base.inventory);
  const migrations = head.inventory.filter((tag) => !known.has(tag));
  const recorded =
    hooks.recordedChanges === undefined
      ? undefined
      : await hooks.recordedChanges({ cwd: env.cwd, base: flags.base, ...optional('head', flags.head), migrations });
  return { diff: diffSides({ base, head, ...optional('recorded', recorded) }), findings: recorded ?? [] };
}

async function migrationDiff(env: CommandEnv, tag: string, hooks: ReviewHooks) {
  const provider = hooks.expectedTree;
  if (provider === undefined) refuse('not-available', ['--migration']);
  const path = migrationPath(tag);
  const bytes = await new FsStore(env.cwd).read(path);
  if (bytes === undefined) throw new AspecError('missing', { rule: 'RT-002', template: 'file-missing', actual: path });
  const parsed = parseMigration(bytes, { file: path });
  if (parsed.migration === undefined) return { findings: parsed.findings };
  const diff = await expectedDiff({ cwd: env.cwd }, { cwd: env.cwd, migration: parsed.migration, provider });
  return { diff, findings: [] };
}

function result(env: CommandEnv, outcome: { diff?: DiffReport; findings: readonly Finding[] }): CommandResult {
  const { diff, findings } = outcome;
  const report = buildReport({
    command: 'diff',
    arguments: env.arguments,
    findings,
    informational: diff !== undefined,
    rules: env.rules,
    ...optional('data', diff),
  });
  if (diff === undefined) return { report };
  const render = (): string => renderDiffMarkdown(diff, { findings });
  return { report, formats: { md: render, text: render } };
}

/** The `diff` command body. */
export async function diffCommand(env: CommandEnv, flags: DiffFlags, hooks: ReviewHooks = {}): Promise<CommandResult> {
  const mode = modeOf(flags);
  await requireRepositoryRoot(env.cwd);
  const outcome =
    mode.kind === 'revisions' ? await revisionDiff(env, mode, hooks) : await migrationDiff(env, mode.tag, hooks);
  return result(env, outcome);
}

/** The command module with the given hooks (none: `--migration` is IN-006 `not-available`, RV-016 not computed). */
export function diffModule(hooks: ReviewHooks = {}): CommandModule {
  return {
    register(program: Command, ctx: CliContext): void {
      program
        .command('diff')
        .description('summarize the API change between two revisions, or of one migration (exit 0 when produced)')
        .option('--base <ref>', 'base revision (in CI: the merge base with the target)')
        .option('--head <ref>', 'head revision (default: the working tree)')
        .option('--migration <tag>', 'the change one migration makes against its base')
        .action((raw: DiffFlags) => {
          ctx.action('diff', (env) => diffCommand(env, raw, hooks));
        });
    },
  };
}

/** `diff` wired to the apply engine: the expected tree of a migration and the recorded-change verification. */
export const register = diffModule({ expectedTree: expectedTreeStore, recordedChanges: rangeRecordedChanges }).register;
