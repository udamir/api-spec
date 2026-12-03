/**
 * The git merge driver (AD §12.2 step 7, §12.5): `aspec merge-file <base> <current> <incoming> [<path>]
 * [--marker-size <n>] [--inner]`, configured as `merge.aspec.driver = aspec merge-file %O %A %B %P`. It reads the three
 * files, decides the roles from git's state, merges, writes the result to `<current>` (git's `%A`) and exits 0 (clean)
 * or 1 (conflicts), never anything else: whatever goes wrong becomes a line merge or a kept conflict. Inside a git
 * repository the merge record goes to the merge state.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { stripControls } from '../report/index.ts';
import { optional, type Json } from '../util/index.ts';
import { fallbackMerge } from './fallback.ts';
import { mergeFile, type FileMergeResult } from './file.ts';
import { normalizePath } from './kind.ts';
import { NO_OPERATION, currentIsIncomingFile, detectOperation, type Operation } from './operation.ts';
import { conflictId, locateRepository, recordMerge, type Repository } from './state.ts';
import { DEFAULT_MARKER_SIZE } from './text.ts';
import type { FallbackReason, FileKindInfo, MergeEvent, RenderedConflict } from './types.ts';

export interface DriverArgs {
  readonly base: string;
  readonly current: string;
  readonly incoming: string;
  /** Repository path of the merged file (`%P`); defaults to `current` */
  readonly path?: string;
  readonly markerSize: number;
  readonly inner: boolean;
}

export interface DriverEnv {
  readonly cwd: string;
  /** The process environment (git's `GITHEAD_<id>` variables) */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** git executable (tests) */
  readonly git?: string;
}

/** Why the semantic merge did not produce the file. */
export type DriverFallback = FallbackReason | 'unreadable';

export interface DriverOutcome {
  readonly exitCode: 0 | 1;
  /** Repository path of the merged file */
  readonly path: string;
  readonly clean: boolean;
  readonly kind?: FileKindInfo;
  readonly fallback?: DriverFallback;
  readonly conflicts: readonly RenderedConflict[];
  readonly events: readonly MergeEvent[];
  /** Version key of a merged model file */
  readonly version?: string;
  readonly operation: Operation;
}

const USAGE = 'usage: aspec-merge-file [--inner] [--marker-size <n>] <base> <current> <incoming> [<path>]\n';

/** A marker size from the command line: a positive integer, else git's default 7. */
export function parseMarkerSize(value: unknown): number {
  return typeof value === 'string' && /^[1-9]\d{0,2}$/.test(value) ? Number(value) : DEFAULT_MARKER_SIZE;
}

interface ArgState {
  readonly positional: string[];
  markerSize: number;
  inner: boolean;
}

const MARKER_SIZE_OPTION = '--marker-size';

function readArg(state: ArgState, arg: string, rest: string[]): void {
  if (arg === '--inner') state.inner = true;
  else if (arg === MARKER_SIZE_OPTION) state.markerSize = parseMarkerSize(rest.shift());
  else if (arg.startsWith(`${MARKER_SIZE_OPTION}=`))
    state.markerSize = parseMarkerSize(arg.slice(MARKER_SIZE_OPTION.length + 1));
  else state.positional.push(arg);
}

/** Driver arguments from an argument list, or `undefined` for a malformed one. */
export function parseDriverArgs(argv: readonly string[]): DriverArgs | undefined {
  const state: ArgState = { positional: [], markerSize: DEFAULT_MARKER_SIZE, inner: false };
  const rest = [...argv];
  for (let arg = rest.shift(); arg !== undefined; arg = rest.shift()) readArg(state, arg, rest);
  const { markerSize, inner } = state;
  const [base, current, incoming, path, ...extra] = state.positional;
  if (base === undefined || current === undefined || incoming === undefined || extra.length > 0) return undefined;
  return { base, current, incoming, ...optional('path', path), markerSize, inner };
}

interface Inputs {
  readonly texts: { readonly base: string; readonly current: string; readonly incoming: string };
  readonly files: { readonly base: string; readonly current: string; readonly incoming: string };
}

function read(file: string): Promise<string> {
  return readFile(file, 'utf8');
}

async function readInputs(args: DriverArgs, cwd: string, swap: boolean): Promise<Inputs | undefined> {
  const a = resolve(cwd, args.current);
  const b = resolve(cwd, args.incoming);
  const files = { base: resolve(cwd, args.base), current: swap ? b : a, incoming: swap ? a : b };
  try {
    return {
      files,
      texts: { base: await read(files.base), current: await read(files.current), incoming: await read(files.incoming) },
    };
  } catch {
    return undefined;
  }
}

function semantic(inputs: Inputs, args: DriverArgs, path: string): FileMergeResult {
  try {
    return mergeFile({ ...inputs.texts, path, markerSize: args.markerSize, inner: args.inner });
  } catch {
    return { status: 'fallback', reason: 'internal' };
  }
}

async function merge(
  inputs: Inputs,
  args: DriverArgs,
  env: DriverEnv,
  path: string,
): Promise<{ text: string; outcome: Omit<DriverOutcome, 'operation' | 'path'> }> {
  const result = semantic(inputs, args, path);
  if (result.status === 'merged') {
    const { text, clean, kind, conflicts, events } = result;
    const outcome = {
      exitCode: clean ? 0 : 1,
      clean,
      kind,
      conflicts,
      events,
      ...optional('version', result.version),
    } as const;
    return { text, outcome };
  }
  const line = await fallbackMerge({
    cwd: env.cwd,
    ...inputs,
    markerSize: args.markerSize,
    inner: args.inner,
    ...optional('git', env.git),
  });
  return {
    text: line.text,
    outcome: { exitCode: line.clean ? 0 : 1, clean: line.clean, fallback: result.reason, conflicts: [], events: [] },
  };
}

/** The merge record of the state file. */
export function mergeRecord(outcome: DriverOutcome): Json {
  return {
    clean: outcome.clean,
    ...optional('kind', outcome.kind?.root),
    ...optional('fallback', outcome.fallback),
    conflicts: outcome.conflicts.map((conflict) => ({
      id: conflictId(conflict.rule, outcome.path, conflict.path),
      rule: conflict.rule,
      path: conflict.path,
      anchor: conflict.anchor,
      derived: conflict.derived,
      ...optional('lines', conflict.lines),
      ...optional('nodes', conflict.nodes),
      ...optional('detail', conflict.detail),
      values: conflict.values,
    })),
    events: outcome.events.map((event) => ({
      rule: 'MG-011',
      path: event.path,
      detail: event.detail,
      ...optional('side', event.side),
    })),
  };
}

async function record(repository: Repository | undefined, outcome: DriverOutcome): Promise<void> {
  if (repository === undefined) return;
  try {
    await recordMerge(repository, outcome.operation, outcome.path, mergeRecord(outcome));
  } catch {
    // the state is a convenience for `aspec merge`; the merged file is already written
  }
}

/** Runs the driver; never throws, exits only 0 or 1. */
export async function runDriver(args: DriverArgs, env: DriverEnv): Promise<DriverOutcome> {
  const path = normalizePath(args.path ?? args.current);
  const repository = args.inner ? undefined : await locateRepository(env.cwd, env.git);
  const operation = repository === undefined ? NO_OPERATION : detectOperation(repository.gitDir, env.env);
  const inputs = await readInputs(args, env.cwd, currentIsIncomingFile(operation));
  if (inputs === undefined) {
    return { exitCode: 1, path, clean: false, fallback: 'unreadable', conflicts: [], events: [], operation };
  }
  try {
    const merged = await merge(inputs, args, env, path);
    await writeFile(resolve(env.cwd, args.current), merged.text);
    const outcome = { ...merged.outcome, path, operation };
    await record(repository, outcome);
    return outcome;
  } catch {
    return { exitCode: 1, path, clean: false, fallback: 'internal', conflicts: [], events: [], operation };
  }
}

/** The process entry: parse, run, report a one-line summary on stderr; the exit code is 0 or 1. */
export async function mainDriver(
  argv: readonly string[],
  io: { readonly cwd: string; readonly env: DriverEnv['env']; readonly stderr: (text: string) => void },
): Promise<0 | 1> {
  const args = parseDriverArgs(argv);
  if (args === undefined) {
    io.stderr(USAGE);
    return 1;
  }
  const outcome = await runDriver(args, { cwd: io.cwd, env: io.env });
  if (outcome.exitCode === 1) io.stderr(`aspec-merge-file: ${summary(outcome)}\n`);
  return outcome.exitCode;
}

/** A repository path for the terminal: no escape sequences, controls or line breaks (the path is untrusted). */
function displayPath(path: string): string {
  return stripControls(path).replaceAll(/[\t\n]/g, ' ');
}

/** One line about a merge that left conflicts. */
export function summary(outcome: DriverOutcome): string {
  const path = displayPath(outcome.path);
  if (outcome.fallback !== undefined) return `${path}: merged line by line (${outcome.fallback}); conflicts remain`;
  return `${path}: ${outcome.conflicts.length} conflict(s)`;
}
