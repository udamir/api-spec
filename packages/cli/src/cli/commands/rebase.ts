/**
 * `aspec rebase [--target <ref>] [--strategy rebase|merge] [--continue | --abort] [--migration <file>]` (AD §9.7):
 * replays the open migration on the target's tree and re-applies it on the target tip, committing the result on the
 * branch (one commit on the target tip, or with `--strategy merge` a merge commit of the same tree). Conflicts are
 * written into the migration and the command exits 7 until `aspec resolve` and `--continue`; `--abort` restores the
 * branch's files. `report.data` holds the status, the commit, the replay notes and the open conflicts; it never pushes.
 */
import { Option, type Command } from 'commander';
import {
  abortRebase,
  conflictRecord,
  continueRebase,
  startRebase,
  type RebaseInput,
  type RebaseOutcome,
  type ReplayCase,
  type Strategy,
} from '../../change/index.ts';
import { readManifest } from '../../layout/index.ts';
import type { GateCheck } from '../../migrate/index.ts';
import { buildReport, type Report } from '../../report/index.ts';
import { FsStore } from '../../store/index.ts';
import { AspecError, optional, type JsonObject } from '../../util/index.ts';
import { resolveReferenceDate, type GitContext } from '../../vcs/index.ts';
import type { CliContext, CommandEnv, CommandResult } from '../context.ts';
import { CHECK_STAGES } from './check.ts';

export interface RebaseFlags {
  readonly target?: string;
  readonly strategy?: Strategy;
  readonly continue?: boolean;
  readonly abort?: boolean;
  readonly migration?: string;
}

function report(env: CommandEnv, outcome: Pick<RebaseOutcome, 'findings'>, data?: JsonObject): Report {
  return buildReport({
    command: 'rebase',
    arguments: env.arguments,
    rules: env.rules,
    findings: outcome.findings,
    ...optional('data', data),
  });
}

function counts(outcome: RebaseOutcome): JsonObject {
  const out: Record<ReplayCase, number> = { R1: 0, R2: 0, R3: 0, R4: 0, R5: 0 };
  for (const note of outcome.notes) out[note.case] += 1;
  return out;
}

/**
 * The command to run next (AD §10.1): the conflicts while any are open; `prepare` once the branch is rebased or already
 * on the target tip (a rebased branch is not prepared: check --strict and the MR reports are prepare's).
 */
function nextOf(outcome: RebaseOutcome, ref: string): string | undefined {
  if (outcome.status === 'conflicts') return 'aspec conflicts';
  const ready = outcome.status === 'rebased' || outcome.status === 'up-to-date';
  return ready ? `aspec prepare --target ${outcome.state?.target.ref ?? ref}` : undefined;
}

function lines(outcome: RebaseOutcome, next: string | undefined): string[] {
  const state = outcome.state;
  const onto = state === undefined ? '' : ` onto ${state.target.ref} (${state.target.commit.slice(0, 7)})`;
  const head = `rebase ${outcome.status}${onto}`;
  const commit = outcome.commit === undefined ? [] : [`commit ${outcome.commit.slice(0, 7)}`];
  const conflicts = outcome.conflicts.map((block) => `  ${block.id} ${block.kind} ${block.file} ${block.path}`);
  const then =
    outcome.status === 'conflicts'
      ? 'aspec conflicts, aspec resolve <id> …, aspec rebase --continue (or --abort)'
      : next;
  return [head, ...commit, ...conflicts, ...(then === undefined ? [] : [`next: ${then}`])];
}

/** `report.data` of a rebase; `ref` names the target in `next` when the outcome has no state (`--target`, else `<ref>`). */
export function rebaseData(outcome: RebaseOutcome, ref = '<ref>'): JsonObject {
  const state = outcome.state;
  const next = nextOf(outcome, ref);
  return {
    status: outcome.status,
    ...(state === undefined
      ? {}
      : {
          migration: state.migration,
          target: { ref: state.target.ref, commit: state.target.commit },
          base: state.base,
          head: state.head,
          strategy: state.strategy,
        }),
    ...optional('commit', outcome.commit),
    replay: counts(outcome),
    conflicts: outcome.conflicts.map(conflictRecord),
    ...optional('next', next),
    lines: lines(outcome, next),
  };
}

async function gateCheck(env: CommandEnv, git: GitContext, manifest: GateCheck['manifest']): Promise<GateCheck> {
  const date = await resolveReferenceDate({ git, clock: env.clock });
  return { manifest, stages: CHECK_STAGES, rules: env.rules, referenceDate: date.date };
}

function mode(flags: RebaseFlags): typeof startRebase {
  if (flags.continue === true && flags.abort === true)
    throw new AspecError('config', {
      rule: 'IN-006',
      template: 'conflicting-options',
      actual: ['--continue', '--abort'],
    });
  if (flags.continue === true) return continueRebase;
  return flags.abort === true ? abortRebase : startRebase;
}

/** Runs `aspec rebase`. */
export function rebaseCommand(flags: RebaseFlags): (env: CommandEnv) => Promise<CommandResult> {
  return async (env) => {
    const run = mode(flags);
    const read = await readManifest(new FsStore(env.cwd));
    if (read.manifest === undefined) return { report: report(env, { findings: read.findings }) };
    const git: GitContext = { cwd: env.cwd };
    const input: RebaseInput = {
      root: env.cwd,
      git,
      manifest: read.manifest,
      ...optional('target', flags.target),
      ...optional('strategy', flags.strategy),
      ...optional('migration', flags.migration),
      check: await gateCheck(env, git, read.manifest),
    };
    const outcome = await run(input);
    return { report: report(env, outcome, rebaseData(outcome, flags.target)) };
  };
}

export function register(program: Command, ctx: CliContext): void {
  program
    .command('rebase')
    .description('replay the migration on the moved target and re-apply it on the target tip')
    .option('--target <ref>', 'the target branch (default: the upstream, else origin/HEAD)')
    .addOption(
      new Option('--strategy <strategy>', 'commit on the target tip, or a merge commit').choices(['rebase', 'merge']),
    )
    .option('--continue', 're-apply once every conflict is resolved')
    .option('--abort', 'restore the branch as it was before the rebase')
    .option('--migration <file>', 'the migration to rebase (default: the open migration)')
    .action((flags: RebaseFlags) => {
      ctx.action('rebase', rebaseCommand(flags));
    });
}
