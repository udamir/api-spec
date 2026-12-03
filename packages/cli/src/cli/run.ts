/**
 * The CLI without the process: parse arguments (commander), run the command body, render its report to the requested
 * targets and return the exit code (AD §16.7). `main.ts` only wires `run` to the process. Nothing here prompts.
 */
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Command, CommanderError } from 'commander';
import {
  ASPEC_VERSION,
  buildReport,
  findingFromError,
  internalFinding,
  type Finding,
  type Report,
  type RuleDef,
  type RuleRegistry,
} from '../report/index.ts';
import { renderReport } from '../report/render/index.ts';
import { AspecError, isAspecError, optional } from '../util/index.ts';
import { SCHEMAS, cliRegistry, type SchemaCatalog } from './catalog.ts';
import type { CliContext, CommandBody, CommandEnv, CommandModule, CommandResult } from './context.ts';
import { commandOf, discoverCommands } from './discover.ts';
import type { CliIo } from './io.ts';
import { parseReportTargets, type ReportTarget } from './reportTargets.ts';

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
  } catch {
    session.io.stderr('aspec: the report file could not be written\n');
    return false;
  }
}

/** Writes the document and the report; returns the exit code (4 when a report file could not be written). */
async function emit(session: Session, result: CommandResult, targets?: readonly ReportTarget[]): Promise<number> {
  if (result.document !== undefined) session.io.stdout(result.document);
  const chosen = targets ?? (result.document === undefined ? [{ format: 'text' as const }] : []);
  const written = await Promise.all(chosen.map((target) => writeTarget(session, result, target)));
  return written.every(Boolean) ? result.report.exit.code : Math.max(result.report.exit.code, 4);
}

async function execute(session: Session, pending: Pending, globals: GlobalOptions): Promise<RunResult> {
  let targets: readonly ReportTarget[] | undefined;
  let result: CommandResult;
  try {
    targets = globals.report === undefined ? undefined : parseReportTargets(globals.report);
    result = await pending.body(await environment(session, globals));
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

/** Runs the CLI on `argv` (without `node` and the script) and returns the exit code and the report. */
export async function run(argv: readonly string[], io: CliIo, options: RunOptions = {}): Promise<RunResult> {
  const session: Session = {
    argv,
    io,
    rules: cliRegistry(options.ruleSets),
    schemas: options.schemas ?? SCHEMAS,
    clock: options.clock ?? (() => new Date()),
  };
  let pending: Pending | undefined;
  const ctx: CliContext = {
    rules: session.rules,
    schemas: session.schemas,
    action: (command, body) => {
      pending = { command, body };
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
