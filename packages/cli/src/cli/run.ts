/**
 * The CLI without the process: parse arguments (commander), run the command body, render its report to the requested
 * targets and return the exit code (AD §16.7). `main.ts` only wires `run` to the process. Nothing here prompts.
 */
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Command, CommanderError } from 'commander';
import {
  ASPEC_VERSION,
  CORE_REGISTRY,
  buildReport,
  countFindings,
  createFinding,
  findingFromError,
  internalFinding,
  sortFindings,
  type Finding,
  type Report,
  type RuleDef,
  type RuleRegistry,
} from '../report/index.ts';
import { renderReport } from '../report/render/index.ts';
import type * as Txn from '../txn/index.ts';
import { AspecError, isAspecError, optional, sortCodePoint } from '../util/index.ts';
import type { SchemaCatalog } from './catalog.ts';
import type { CliContext, CommandBody, CommandEnv, CommandModule, CommandResult } from './context.ts';
import { commandOf, discoverCommands } from './discover.ts';
import type { CliIo } from './io.ts';
import { parseReportTargets, type ReportTarget } from './reportTargets.ts';
import { requireRepositoryRoot } from './root.ts';

export interface RunOptions {
  /** Clock for the reference date's last fallback (default: the system clock) */
  readonly clock?: () => Date;
  /** Command modules (default: discovered from `src/cli/commands/`, only the one named in argv when there is one) */
  readonly commands?: readonly CommandModule[];
  /** Rule sets (default: the catalog's) */
  readonly ruleSets?: readonly (readonly RuleDef[])[];
  /** JSON Schemas for `aspec rules` (default: the catalog's) */
  readonly schemas?: SchemaCatalog;
}

export interface RunResult {
  readonly exitCode: number;
  /** The report of the run; `undefined` for `--help` and `--version` */
  readonly report: Report | undefined;
}

interface GlobalOptions {
  readonly report?: string;
  readonly cwd?: string;
}

interface Pending {
  readonly command: string;
  readonly body: CommandBody;
  /** The run writes (`fix --write`) although the command does not always */
  readonly writes: boolean;
}

interface Session {
  readonly argv: readonly string[];
  readonly io: CliIo;
  readonly rules: RuleRegistry;
  readonly schemas: SchemaCatalog;
  readonly clock: () => Date;
}

const QUIET_EXITS: ReadonlySet<string> = new Set(['commander.helpDisplayed', 'commander.version']);

function buildProgram(io: CliIo): Command {
  return new Command('aspec')
    .description('aspec: an OpenAPI contract as a versioned source tree changed only through migrations')
    .version(ASPEC_VERSION, '--version', 'print the aspec version')
    .option(
      '--report <fmt[=file],...>',
      'report formats: text, json, md, sarif, gitlab-codequality; =file writes a file',
    )
    .option('--cwd <dir>', 'repository directory (default: the current directory)')
    .exitOverride()
    .configureOutput({ writeOut: (text) => io.stdout(text), writeErr: (text) => io.stderr(text) });
}

/** Parses argv; returns what was thrown (a usage error, or a crash of a command's action handler). */
async function parse(program: Command, argv: readonly string[]): Promise<{ readonly thrown: unknown } | undefined> {
  try {
    await program.parseAsync([...argv], { from: 'user' });
    return undefined;
  } catch (thrown) {
    return { thrown };
  }
}

async function crash(session: Session, thrown: unknown): Promise<RunResult> {
  const result = { report: report(session, 'aspec', [failureFinding(session, thrown)]) };
  return { exitCode: await emit(session, result), report: result.report };
}

function report(session: Session, command: string, findings: readonly Finding[]): Report {
  return buildReport({ command, arguments: session.argv, findings, rules: session.rules });
}

function failureFinding(session: Session, error: unknown): Finding {
  if (isAspecError(error)) return findingFromError(session.rules, error);
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
  session.io.stderr(`aspec: internal error\n${detail}\n`);
  return internalFinding();
}

async function environment(session: Session, globals: GlobalOptions): Promise<CommandEnv> {
  const cwd = resolve(session.io.cwd, globals.cwd ?? '.');
  const isDirectory = await stat(cwd).then(
    (info) => info.isDirectory(),
    () => false,
  );
  if (!isDirectory) {
    throw new AspecError('missing', { rule: 'RT-002', template: 'directory-missing', actual: globals.cwd ?? '.' });
  }
  const { argv: args, rules, schemas, clock, io } = session;
  return { cwd, arguments: args, rules, schemas, clock, io };
}

/** The code of a file-system error (`ENOTDIR`), else `unknown`. */
function errorCode(error: unknown): string {
  const code: unknown = error instanceof Error ? Reflect.get(error, 'code') : undefined;
  return typeof code === 'string' ? code : 'unknown';
}

async function writeTarget(session: Session, result: CommandResult, target: ReportTarget): Promise<boolean> {
  const own = result.formats?.[target.format];
  const text = own === undefined ? renderReport(result.report, target.format, session.rules) : own(result.report);
  if (target.file === undefined) {
    if (result.document === undefined) session.io.stdout(text);
    else session.io.stderr(text);
    return true;
  }
  try {
    await session.io.writeFile(resolve(session.io.cwd, target.file), text);
    return true;
  } catch (error) {
    // the error code only (ENOTDIR, EACCES): the message holds a machine path
    session.io.stderr(`aspec: the report file could not be written (${errorCode(error)})\n`);

    return false;
  }
}

/** Writes the document and the report; returns the exit code (4 when a report file could not be written). */
async function emit(session: Session, result: CommandResult, targets?: readonly ReportTarget[]): Promise<number> {
  if (result.document !== undefined) session.io.stdout(result.document);
  const chosen =
    targets ?? (result.document === undefined && result.written !== true ? [{ format: 'text' as const }] : []);
  const written = await Promise.all(chosen.map((target) => writeTarget(session, result, target)));
  return written.every(Boolean) ? result.report.exit.code : Math.max(result.report.exit.code, 4);
}

/**
 * Commands that write the tree or the migration (and `fix --write`). Each first recovers an interrupted transaction
 * (AD §11.4: the next writing command recovers), before any of its own checks compares the working tree: a
 * half-written tree is never captured, refused as uncaptured edits (RV-016), or taken for an existing tree.
 */
const RECOVERING: ReadonlySet<string> = new Set([
  'init',
  'migration apply',
  'migration capture',
  'migration new',
  'migration tidy',
  'prepare',
  'rebase',
  'resolve',
]);

/**
 * Read-only commands that read the working tree (D4): they never recover (a read-only command does not write), and a
 * transaction interrupted while writing stops them with RT-008 and the command that recovers it, before they read a
 * half-written tree (bundle would publish it).
 */
const REPORTING: ReadonlySet<string> = new Set(['bundle', 'check', 'fix']);

/**
 * Commands that stop after a rollback: capture would compare the restored tree with the migration and record the
 * interrupted command being undone (MN-010).
 */
const STOP_AFTER_ROLLBACK: Readonly<Record<string, string>> = { 'migration capture': 'MN-010' };

/**
 * Commands that read revisions of the tree by repository path: they run at the repository root (AD §4), or refuse with
 * IN-006 `repository-root` before anything else (`init` checks the folder it writes; `diff` and `changelog` check
 * themselves).
 */
const AT_REPOSITORY_ROOT: ReadonlySet<string> = new Set([
  ...[...RECOVERING].filter((command) => command !== 'init'),
  'check',
  'fix',
  'conflicts',
  'migration show',
  'migration status',
]);

/**
 * The transaction module, imported only by the commands that check or recover interrupted transactions: the others
 * (`aspec lint`, which needs no tree) start without it.
 */
const txn = (): Promise<typeof Txn> => import('../txn/index.ts');

/** RT-008 for transactions interrupted while writing, in a read-only command that reports them (it never recovers). */
async function interruptedFindings(pending: Pending, root: string, recovering: boolean): Promise<readonly Finding[]> {
  if (recovering || !REPORTING.has(pending.command)) return [];
  const { pendingFindings, pendingTransactions } = await txn();
  return pendingFindings(await pendingTransactions(root));
}

/** The transactions a recovering command rolled back or completed first, and their findings. */
async function recover(
  cwd: string,
  recovering: boolean,
): Promise<{ readonly recovered: readonly Txn.Recovered[]; readonly findings: readonly Finding[] }> {
  if (!recovering) return { recovered: [], findings: [] };
  const { recoverTransactions, recoveryFindings } = await txn();
  const recovered = await recoverTransactions(cwd);
  return { recovered, findings: recoveryFindings(recovered) };
}

async function runRecovered(session: Session, pending: Pending, env: CommandEnv): Promise<CommandResult> {
  if (AT_REPOSITORY_ROOT.has(pending.command)) await requireRepositoryRoot(env.cwd);
  const recovering = pending.writes || RECOVERING.has(pending.command);
  const interrupted = await interruptedFindings(pending, env.cwd, recovering);
  if (interrupted.length > 0) return { report: report(session, pending.command, interrupted) };
  const { recovered, findings } = await recover(env.cwd, recovering);
  const stop = STOP_AFTER_ROLLBACK[pending.command];
  if (stop !== undefined && recovered.some((item) => item.action === 'rolled-back')) {
    const refusal = createFinding(session.rules.require(stop), { template: 'rolled-back' });
    return { report: report(session, pending.command, [...findings, refusal]) };
  }
  return withRecovery(await pending.body(env), findings);
}

/** Rule counts of two reports added up, in code point order of the rule ids. */
function addRules(a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): Record<string, number> {
  const rules = sortCodePoint(new Set([...Object.keys(a), ...Object.keys(b)]));
  return Object.fromEntries(rules.map((rule) => [rule, (a[rule] ?? 0) + (b[rule] ?? 0)]));
}

/** The report with the recovery findings (level I: the exit is unchanged). */
function withRecovery(result: CommandResult, findings: readonly Finding[]): CommandResult {
  if (findings.length === 0) return result;
  const all = sortFindings([...result.report.findings, ...findings]);
  const added = countFindings(findings);
  const { counts } = result.report;
  const byLevel = { ...counts.byLevel, I: counts.byLevel.I + added.byLevel.I };
  const merged = { total: counts.total + added.total, byLevel, byRule: addRules(counts.byRule, added.byRule) };
  return { ...result, report: { ...result.report, findings: all, counts: merged } };
}

async function execute(session: Session, pending: Pending, globals: GlobalOptions): Promise<RunResult> {
  let targets: readonly ReportTarget[] | undefined;
  let result: CommandResult;
  try {
    targets = globals.report === undefined ? undefined : parseReportTargets(globals.report);
    result = await runRecovered(session, pending, await environment(session, globals));
  } catch (error) {
    result = { report: report(session, pending.command, [failureFinding(session, error)]) };
  }
  return { exitCode: await emit(session, result, targets), report: result.report };
}

const COMMANDER_TEMPLATES: Readonly<Record<string, string>> = {
  'commander.unknownCommand': 'unknown-command',
  'commander.help': 'missing-command',
};

/** A usage error (exit 2): commander's message is the finding's `actual`; help output already went to stderr. */
async function usageFailure(session: Session, error: CommanderError | undefined): Promise<RunResult> {
  const template = error === undefined ? 'missing-command' : (COMMANDER_TEMPLATES[error.code] ?? 'invalid-option');
  const actual = error !== undefined && template !== 'missing-command' ? error.message : undefined;
  const seed = { rule: 'IN-006', template, ...optional('actual', actual) };
  const finding = findingFromError(session.rules, new AspecError('config', seed));
  const result = { report: report(session, 'usage', [finding]) };
  return { exitCode: await emit(session, result), report: result.report };
}

function parseFailure(session: Session, thrown: unknown): Promise<RunResult> | RunResult {
  if (!(thrown instanceof CommanderError)) return crash(session, thrown);
  return QUIET_EXITS.has(thrown.code) ? { exitCode: 0, report: undefined } : usageFailure(session, thrown);
}

/**
 * Commands that report only core findings (usage, runtime) and rules of their own (`aspec lint`: `lint/<code>`): they
 * start without the catalog, which loads the rule set of every module.
 */
const CORE_ONLY: ReadonlySet<string> = new Set(['lint']);

/** The rules and schemas of a run: the catalog's (imported then), or the core rules alone for a core-only command. */
async function catalogOf(
  argv: readonly string[],
  options: RunOptions,
): Promise<{ readonly rules: RuleRegistry; readonly schemas: SchemaCatalog }> {
  if (options.ruleSets === undefined && CORE_ONLY.has(commandOf(argv) ?? ''))
    return { rules: CORE_REGISTRY, schemas: {} };
  const { SCHEMAS, cliRegistry } = await import('./catalog.ts');
  return { rules: cliRegistry(options.ruleSets), schemas: options.schemas ?? SCHEMAS };
}

/** Runs the CLI on `argv` (without `node` and the script) and returns the exit code and the report. */
export async function run(argv: readonly string[], io: CliIo, options: RunOptions = {}): Promise<RunResult> {
  const session: Session = {
    argv,
    io,
    ...(await catalogOf(argv, options)),
    clock: options.clock ?? (() => new Date()),
  };
  let pending: Pending | undefined;
  const ctx: CliContext = {
    rules: session.rules,
    schemas: session.schemas,
    action: (command, body, declared) => {
      pending = { command, body, writes: declared?.writes === true };
    },
  };
  const program = buildProgram(io);
  const modules = options.commands ?? (await discoverCommands({ command: commandOf(argv) }));
  for (const module of modules) module.register(program, ctx);
  const failure = await parse(program, argv);
  if (failure !== undefined) return parseFailure(session, failure.thrown);
  if (pending === undefined) return usageFailure(session, undefined);
  return execute(session, pending, program.opts<GlobalOptions>());
}
