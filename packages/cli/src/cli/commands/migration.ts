/**
 * `aspec migration new|capture|apply|tidy|show|status` (MCD §4–§10, AD §9.1–§9.3). Every subcommand but `new` works
 * on the open migration (MCD §5.1) or `--migration <file>`; the writing ones take `--plan`. Each returns a report whose
 * `data` carries the subcommand's result and `data.lines` its text summary (MCD §8.2); `show` prints the element as a
 * document.
 */
import type { Command } from 'commander';
import { readManifest, type Manifest } from '../../layout/index.ts';
import {
  openMigration,
  resolveTarget,
  runApply,
  runCapture,
  runNew,
  runStatus,
  runTidy,
  showElement,
  computeExpected,
  layoutOf,
  editedSinceApply,
  uncapturedFiles,
  watchApply,
  watchFinding,
  type ApplyOutcome,
  type GateCheck,
  type OpenMigration,
  type OpenResult,
} from '../../migrate/index.ts';
import { buildReport, type Finding, type PlannedOperation, type Report } from '../../report/index.ts';
import { renderText } from '../../report/render/index.ts';
import { FsStore } from '../../store/index.ts';
import { optional, type Json, type JsonObject } from '../../util/index.ts';
import { resolveReferenceDate, type GitContext } from '../../vcs/index.ts';
import type { CliContext, CommandEnv, CommandResult } from '../context.ts';
import { CHECK_STAGES } from './check.ts';

interface Common {
  readonly migration?: string;
  readonly plan?: boolean;
}

interface Loaded {
  readonly manifest: Manifest;
  readonly git: GitContext;
}

function report(
  env: CommandEnv,
  command: string,
  input: { findings?: readonly Finding[]; data?: Json; plan?: readonly PlannedOperation[] },
): Report {
  return buildReport({
    command: `migration ${command}`,
    arguments: env.arguments,
    rules: env.rules,
    findings: input.findings ?? [],
    ...optional('data', input.data),
    ...optional('plan', input.plan),
  });
}

type Loading = ({ readonly ok: true } & Loaded) | { readonly ok: false; readonly findings: readonly Finding[] };

async function load(env: CommandEnv): Promise<Loading> {
  const read = await readManifest(new FsStore(env.cwd));
  if (read.manifest === undefined) return { ok: false, findings: read.findings };
  return { ok: true, manifest: read.manifest, git: { cwd: env.cwd } };
}

async function opened(env: CommandEnv, loaded: Loaded, flags: Common): Promise<OpenResult> {
  const target = await resolveTarget(loaded.git);
  return openMigration({
    store: new FsStore(env.cwd),
    git: loaded.git,
    ...optional('target', target),
    ...optional('file', flags.migration),
  });
}

/** The gate's check: the `check` stages at the reference date. */
async function gateCheck(env: CommandEnv, loaded: Loaded): Promise<GateCheck> {
  const date = await resolveReferenceDate({ git: loaded.git, clock: env.clock });
  return { manifest: loaded.manifest, stages: CHECK_STAGES, rules: env.rules, referenceDate: date.date };
}

type Body = (env: CommandEnv, loaded: Loaded, open: OpenMigration) => Promise<CommandResult>;

/** Loads the manifest and the open migration, then runs `body`; their findings end the command. */
function withMigration(command: string, flags: Common, body: Body): (env: CommandEnv) => Promise<CommandResult> {
  return async (env) => {
    const loaded = await load(env);
    if (!loaded.ok) return { report: report(env, command, { findings: loaded.findings }) };
    const open = await opened(env, loaded, flags);
    if (!open.ok) return { report: report(env, command, { findings: open.findings }) };
    return body(env, loaded, open);
  };
}

// --- new ---------------------------------------------------------------------------------------------------------

interface NewFlags extends Common {
  readonly target?: string;
}

async function newCommand(
  env: CommandEnv,
  args: { tag?: string; title?: string },
  flags: NewFlags,
): Promise<CommandResult> {
  const loaded = await load(env);
  if (!loaded.ok) return { report: report(env, 'new', { findings: loaded.findings }) };
  const outcome = await runNew({
    root: env.cwd,
    git: loaded.git,
    manifest: loaded.manifest,
    ...optional('tag', args.tag),
    ...optional('title', args.title),
    ...optional('target', flags.target),
    write: flags.plan !== true,
  });
  const data: JsonObject = {
    ...optional('file', outcome.file),
    ...optional('tag', outcome.migration?.tag),
    ...optional('base', outcome.migration?.base),
    ...(outcome.target === undefined ? {} : { target: { ref: outcome.target.ref, commit: outcome.target.commit } }),
    /* v8 ignore next -- a created migration has its target */
    lines: outcome.file === undefined ? [] : [`${outcome.file} created on ${outcome.target?.commit.slice(0, 7) ?? ''}`],
  };
  return { report: report(env, 'new', { findings: outcome.findings, data, plan: outcome.plan }) };
}

// --- apply -------------------------------------------------------------------------------------------------------

interface ApplyFlags extends Common {
  readonly discard?: true | readonly string[];
  readonly watch?: boolean;
}

function versionLines(outcome: ApplyOutcome): string[] {
  const expected = outcome.expected;
  if (expected === undefined) return [];
  const rows = expected.derived.versions.map(
    /* v8 ignore next -- every derived row has a version after the migration */
    (row) => `  ${row.file}  ${row.before ?? '-'} -> ${row.after ?? '-'}  ${row.move}`,
  );
  return [...rows, '  migrations.yaml  lists the migration'];
}

function endpointSummary(outcome: ApplyOutcome): string[] {
  const endpoints = outcome.gate?.endpoints ?? [];
  if (endpoints.length === 0) return [];
  const by = (cls: string) => `${endpoints.filter((item) => item.class === cls).length} ${cls}`;
  const classes = ['breaking', 'risky', 'deprecated', 'non-breaking', 'annotation'].map(by).join(', ');
  return [`endpoints: ${endpoints.length} changed (${classes})`];
}

const VERBS: Readonly<Record<ApplyOutcome['status'], string>> = {
  applied: 'applied',
  'up-to-date': 'up to date',
  planned: 'planned',
  refused: 'not applied',
};

function baseOf(open: OpenMigration): string {
  /* v8 ignore next -- an applied or refused migration has a base (MN-009 otherwise) */
  return open.migration.base ?? '';
}

function applyLines(open: OpenMigration, outcome: ApplyOutcome): string[] {
  const base = baseOf(open);
  return [
    `${open.file} ${VERBS[outcome.status]} on ${base.slice(0, 7)}`,
    ...versionLines(outcome),
    ...endpointSummary(outcome),
  ];
}

export function applyData(open: OpenMigration, outcome: ApplyOutcome): JsonObject {
  const base = baseOf(open);
  const lines = applyLines(open, outcome);
  const versions = (outcome.expected?.derived.versions ?? []).map((row) => ({
    file: row.file,
    ...optional('origin', row.origin),
    ...optional('before', row.before),
    ...optional('after', row.after),
    move: row.move,
  }));
  const endpoints = (outcome.gate?.endpoints ?? []).map((item) => ({
    route: item.route,
    status: item.status,
    class: item.class,
    ...optional('operationId', item.operationId),
  }));
  return {
    migration: open.file,
    tag: open.migration.tag,
    base,
    status: outcome.status,
    discarded: [...outcome.discarded],
    versions,
    endpoints,
    lines,
  };
}

async function applyOnce(
  env: CommandEnv,
  loaded: Loaded,
  open: OpenMigration,
  flags: ApplyFlags,
): Promise<ApplyOutcome> {
  return runApply({
    root: env.cwd,
    git: loaded.git,
    manifest: loaded.manifest,
    open,
    ...optional('discard', flags.discard),
    write: flags.plan !== true,
    check: await gateCheck(env, loaded),
  });
}

async function watchCommand(env: CommandEnv, loaded: Loaded, open: OpenMigration): Promise<CommandResult> {
  const reopen = async (): Promise<OpenMigration> => {
    const again = await openMigration({ store: new FsStore(env.cwd), git: loaded.git, file: open.file });
    return again.ok ? again : open;
  };
  let last: ApplyOutcome | undefined;
  const end = await watchApply({
    root: env.cwd,
    migration: open.file,
    layout: layoutOf(loaded.manifest),
    apply: async () => applyOnce(env, loaded, await reopen(), {}),
    onApply: (outcome) => {
      last = outcome;
      env.io.stdout(renderText(report(env, 'apply', { findings: outcome.findings, data: applyData(open, outcome) })));
    },
    uncaptured: async () => {
      const current = await reopen();
      const expected = await computeExpected({
        git: loaded.git,
        migration: current.migration,
        file: current.file,
        manifest: loaded.manifest,
      });
      const input = { git: loaded.git, root: env.cwd, manifest: loaded.manifest, file: current.file };
      return expected.ok ? uncapturedFiles({ ...input, expected }) : editedSinceApply(input);
    },
  });
  /* v8 ignore next -- the CLI has no abort signal: watching ends on uncaptured edits */
  const findings = end.reason === 'edits' ? end.files.map((file) => watchFinding(file)) : [];
  /* v8 ignore next -- the first apply is queued before any tree check */
  const status = last === undefined ? {} : { last: last.status };
  return { report: report(env, 'apply', { findings, data: { watch: true, stopped: end.reason, ...status } }) };
}

function applyCommand(flags: ApplyFlags): (env: CommandEnv) => Promise<CommandResult> {
  return withMigration('apply', flags, async (env, loaded, open) => {
    if (flags.watch === true) return watchCommand(env, loaded, open);
    const outcome = await applyOnce(env, loaded, open, flags);
    return {
      report: report(env, 'apply', { findings: outcome.findings, data: applyData(open, outcome), plan: outcome.plan }),
    };
  });
}

// --- capture -----------------------------------------------------------------------------------------------------

interface CaptureFlags extends Common {
  readonly rename?: readonly string[];
  readonly apply?: boolean;
}

function captureCommand(paths: readonly string[], flags: CaptureFlags): (env: CommandEnv) => Promise<CommandResult> {
  return withMigration('capture', flags, async (env, loaded, open) => {
    const outcome = await runCapture({
      root: env.cwd,
      git: loaded.git,
      manifest: loaded.manifest,
      open,
      ...(paths.length === 0 ? {} : { paths }),
      ...optional('renames', flags.rename),
      write: flags.plan !== true,
      apply: flags.apply !== false,
      check: await gateCheck(env, loaded),
    });
    const groups = outcome.capture?.groups ?? [];
    const lines = [`${open.file}: ${groups.length} group(s) captured`, ...groups.map((group) => `  ${group.file}`)];
    const data: JsonObject = {
      migration: open.file,
      captured: groups.length,
      files: groups.map((group) => group.file),
      written: outcome.written,
      ...(outcome.apply === undefined ? {} : { apply: applyData(open, outcome.apply) }),
      lines: outcome.apply === undefined ? lines : [...lines, ...applyLines(open, outcome.apply)],
    };
    return { report: report(env, 'capture', { findings: outcome.findings, data, plan: outcome.plan }) };
  });
}

// --- tidy, show, status ------------------------------------------------------------------------------------------

function tidyCommand(flags: Common): (env: CommandEnv) => Promise<CommandResult> {
  return withMigration('tidy', flags, async (env, loaded, open) => {
    const outcome = await runTidy({
      root: env.cwd,
      git: loaded.git,
      manifest: loaded.manifest,
      open,
      write: flags.plan !== true,
    });
    const comments = outcome.droppedComments.map((comment) => ({ pointer: comment.pointer, comment: comment.text }));
    // a migration that does not apply was not evaluated: it is neither tidied nor minimal
    const verdict = outcome.evaluated ? [`${open.file} ${outcome.changed ? 'tidied' : 'already minimal'}`] : [];
    const data = {
      migration: open.file,
      evaluated: outcome.evaluated,
      changed: outcome.changed,
      dropped: outcome.dropped,
      droppedComments: comments,
      lines: [...verdict, ...comments.map((item) => `comment dropped with ${item.pointer}: #${item.comment}`)],
    };
    return { report: report(env, 'tidy', { findings: outcome.findings, data, plan: outcome.plan }) };
  });
}

interface ShowFlags extends Common {
  readonly resolved?: boolean;
  readonly diff?: boolean;
  readonly at?: string;
}

function showCommand(selector: string, flags: ShowFlags): (env: CommandEnv) => Promise<CommandResult> {
  return withMigration('show', flags, async (env, loaded, open) => {
    const at = flags.at === 'base' ? 'base' : 'migration';
    const expected = await computeExpected({
      git: loaded.git,
      migration: open.migration,
      file: open.file,
      manifest: loaded.manifest,
    });
    if (!expected.ok) return { report: report(env, 'show', { findings: expected.findings }) };
    const shown = await showElement(
      expected,
      { selector, at, ...optional('resolved', flags.resolved), ...optional('diff', flags.diff) },
      layoutOf(loaded.manifest),
    );
    if (!shown.ok) return { report: report(env, 'show', { findings: shown.findings }) };
    return { report: report(env, 'show', { data: shown.data }), document: shown.document };
  });
}

function statusCommand(flags: NewFlags): (env: CommandEnv) => Promise<CommandResult> {
  return async (env) => {
    const loaded = await load(env);
    if (!loaded.ok) return { report: report(env, 'status', { findings: loaded.findings }) };
    const outcome = await runStatus({
      root: env.cwd,
      git: loaded.git,
      manifest: loaded.manifest,
      ...optional('file', flags.migration),
      ...optional('target', flags.target),
    });
    return {
      report: report(env, 'status', {
        findings: outcome.findings,
        data: { ...outcome.data, lines: [...outcome.lines] },
      }),
    };
  };
}

function repeat(value: string, previous: readonly string[] | undefined): readonly string[] {
  return [...(previous ?? []), value];
}

function registerWriters(migration: Command, ctx: CliContext): void {
  migration
    .command('new')
    .description('create the migration of a ticket: migrations/<tag>.yaml based on the target tip')
    .argument('[tag]', 'the ticket tag (must match change.tagPattern)')
    .argument('[title]', 'what the change does, for the changelog')
    .option('--target <ref>', 'the target branch (default: the upstream, else origin/HEAD)')
    .option('--plan', 'report what would be written; write nothing')
    .action((tag: string | undefined, title: string | undefined, flags: NewFlags) => {
      ctx.action('migration new', (env) =>
        newCommand(env, { ...optional('tag', tag), ...optional('title', title) }, flags),
      );
    });
  migration
    .command('apply')
    .description('build the tree from the base and the migration')
    .option('--migration <file>', 'the migration to apply (default: the open migration)')
    .option('--discard [paths...]', 'drop uncaptured edits (all, or under these paths)')
    .option('--watch', 're-apply whenever the migration file is saved')
    .option('--plan', 'report what would be written; write nothing')
    .action((flags: ApplyFlags) => {
      ctx.action('migration apply', applyCommand(flags));
    });
  migration
    .command('capture')
    .description('record edits of the tree as changes in the migration, then apply')
    .argument('[paths...]', 'files or folders to capture (default: all)')
    .option('--migration <file>', 'the migration to write (default: the open migration)')
    .option(
      '--rename <old=new>',
      'name a rename: <file>#<pointer>=<key>, <old file>=<new file> or <route>=<route>',
      repeat,
    )
    .option('--plan', 'report the captured changes; write nothing')
    .option('--no-apply', 'write the migration without applying it')
    .action((paths: readonly string[], flags: CaptureFlags) => {
      ctx.action('migration capture', captureCommand(paths, flags));
    });
  migration
    .command('tidy')
    .description('rewrite the migration as an equivalent minimal one')
    .option('--migration <file>', 'the migration to tidy (default: the open migration)')
    .option('--plan', 'report the result; write nothing')
    .action((flags: Common) => {
      ctx.action('migration tidy', tidyCommand(flags));
    });
}

function registerReaders(migration: Command, ctx: CliContext): void {
  migration
    .command('show')
    .description('print a file or endpoint as the migration leaves it')
    .argument('<element>', 'a file path, schema name, endpoint route or operationId')
    .option('--migration <file>', 'the migration (default: the open migration)')
    .option('--resolved', 'an endpoint with every reference resolved')
    .option('--diff', 'the changes base -> migration, with the change that made each')
    .option('--at <side>', 'base or migration (default)')
    .action((selector: string, flags: ShowFlags) => {
      ctx.action('migration show', showCommand(selector, flags));
    });
  migration
    .command('status')
    .description('where the branch stands and the next command')
    .option('--migration <file>', 'the migration (default: the open migration)')
    .option('--target <ref>', 'the target branch (default: the upstream, else origin/HEAD)')
    .action((flags: NewFlags) => {
      ctx.action('migration status', statusCommand(flags));
    });
}

export function register(program: Command, ctx: CliContext): void {
  const migration = program.command('migration').description('write, apply and inspect the migration of this branch');
  registerWriters(migration, ctx);
  registerReaders(migration, ctx);
}
