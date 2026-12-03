/**
 * The CLI steps the harness measures: their arguments, what happens before (merge inputs) and after (init's follow-up,
 * the merge result check), and the result row of a run.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isJson, isJsonObject, optional, type JsonObject } from '../../src/util/index.ts';
import { budgetOf, withinBudget } from './budgets.ts';
import { measure, type Measured } from './measure.ts';
import { INIT_LAYOUT } from './openapi.ts';
import type { StepName } from './profile.ts';
import { megabytes, type StepResult, type StepStatus } from './results.ts';
import {
  afterInit,
  checkCaptured,
  directoryBytes,
  checkRebased,
  INPUT_FILE,
  prepareCapture,
  prepareMerge,
  prepareRebase,
  type Workspace,
} from './workspace.ts';

export interface StepDef {
  args(workspace: Workspace): readonly string[];
  before?(workspace: Workspace): Promise<void>;
  /** Runs after a run that exited as expected; returns the artifact bytes it measured, if any */
  after?(workspace: Workspace, run: Measured): Promise<number | undefined>;
}

const JSON_REPORT = ['--report', 'json'];

async function mergeBefore(workspace: Workspace): Promise<void> {
  if (workspace.tree === undefined) throw new Error('merge-file needs the tree measured after init');
  workspace.merge = await prepareMerge(workspace, workspace.tree.largest);
}

async function mergeAfter(workspace: Workspace): Promise<undefined> {
  const merge = workspace.merge;
  if (merge === undefined) throw new Error('merge inputs missing');
  const merged = await readFile(merge.current, 'utf8');
  const lost = merge.marks.filter((mark) => !merged.includes(mark));
  if (lost.length > 0) throw new Error(`the merged file lost ${lost.join(' and ')}`);
  return undefined;
}

export const STEPS: Readonly<Record<StepName, StepDef>> = {
  init: {
    args: (ws) => ['init', INPUT_FILE, '--name', ws.profile.name, ...INIT_LAYOUT, ...JSON_REPORT],
    after: async (ws) => {
      await afterInit(ws);
      return ws.tree?.bytes;
    },
  },
  'migration-apply': { args: () => ['migration', 'apply', ...JSON_REPORT] },
  check: { args: () => ['check', ...JSON_REPORT] },
  'check-md': { args: () => ['check', '--report', 'md'] },
  'check-sarif': { args: () => ['check', '--report', 'sarif'] },
  'fix-plan': { args: () => ['fix', '--plan', ...JSON_REPORT] },
  bundle: {
    args: () => ['bundle', '--out-dir', 'dist', '--verify', ...JSON_REPORT],
    after: (ws, run) => (run.exitCode === 0 ? directoryBytes(join(ws.dir, 'dist')) : Promise.resolve(undefined)),
  },
  diff: { args: () => ['diff', '--base', 'main', ...JSON_REPORT] },
  changelog: {
    args: (ws) => ['changelog', ...(ws.open === undefined ? [] : ['--migration', ws.open]), ...JSON_REPORT],
  },
  'verify-history': { args: () => ['check', '--verify-history', ...JSON_REPORT] },
  'migration-capture': {
    before: prepareCapture,
    args: () => ['migration', 'capture', ...JSON_REPORT],
    after: async (ws) => {
      await checkCaptured(ws);
      return undefined;
    },
  },
  'migration-tidy': { args: () => ['migration', 'tidy', ...JSON_REPORT] },
  rebase: {
    before: prepareRebase,
    args: () => ['rebase', '--target', 'main', ...JSON_REPORT],
    after: async (ws, run) => {
      await checkRebased(ws, run.stdout);
      return undefined;
    },
  },
  'merge-file': {
    before: mergeBefore,
    args: (ws) => {
      const merge = ws.merge;
      if (merge === undefined) throw new Error('merge inputs missing');
      return ['merge-file', merge.base, merge.current, merge.incoming, merge.path, ...JSON_REPORT];
    },
    after: mergeAfter,
  },
};

export interface RunStepOptions {
  readonly workspace: Workspace;
  readonly step: StepName;
  /** The built CLI */
  readonly script: string;
  readonly timeoutMs: number;
}

function statusOf(run: Measured, expectedExit: number, within: boolean): StepStatus {
  if (run.timedOut) return 'timed-out';
  if (run.exitCode !== expectedExit) return 'unexpected-exit';
  return within ? 'ok' : 'over-budget';
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function jsonObject(value: unknown): JsonObject | undefined {
  return isJson(value) && isJsonObject(value) ? value : undefined;
}

/** `counts` of a JSON report on stdout: the total and the rules found. */
export function reportCounts(stdout: Buffer): { total: number; byRule: Record<string, number> } | undefined {
  const counts = jsonObject(jsonObject(parseJson(stdout.toString('utf8')))?.['counts']);
  const total = counts?.['total'];
  const byRule = jsonObject(counts?.['byRule']);
  if (typeof total !== 'number' || byRule === undefined) return undefined;
  const rules: Record<string, number> = {};
  for (const [rule, count] of Object.entries(byRule)) if (typeof count === 'number') rules[rule] = count;
  return { total, byRule: rules };
}

function tail(text: string): string {
  return text.trim().split('\n').slice(-5).join('\n');
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The follow-up of a run that ended as expected: artifact bytes, or the reason it failed. */
async function followUp(def: StepDef, workspace: Workspace, run: Measured): Promise<FollowUp> {
  try {
    const bytes = await def.after?.(workspace, run);
    return bytes === undefined ? {} : { bytes };
  } catch (error) {
    return { error: message(error) };
  }
}

async function execute(options: RunStepOptions, def: StepDef): Promise<Measured | string> {
  try {
    await def.before?.(options.workspace);
    return await measure({
      script: options.script,
      args: def.args(options.workspace),
      cwd: options.workspace.dir,
      timeoutMs: options.timeoutMs,
      scratch: options.workspace.scratch,
    });
  } catch (error) {
    return message(error);
  }
}

type RowBase = Pick<StepResult, 'profile' | 'step' | 'scale' | 'budget' | 'expectedExit'>;

interface FollowUp {
  readonly bytes?: number;
  readonly error?: string;
}

/** Status and note of a finished run: a failed follow-up is an error; a failed run notes its stderr tail. */
function verdict(base: RowBase, run: Measured, follow: FollowUp): { status: StepStatus; note?: string } {
  const peakRssMb = run.peakRss === undefined ? undefined : megabytes(run.peakRss);
  const measured = statusOf(run, base.expectedExit, withinBudget(base.budget, run.wallMs, peakRssMb));
  if (follow.error !== undefined) return { status: 'error', note: follow.error };
  // every step prints its report: an empty stdout is a crash even when the exit code is the expected one
  if (run.stdout.byteLength === 0 && !run.timedOut)
    return { status: 'error', note: `no report on stdout: ${tail(run.stderr)}` };
  if (measured === 'ok' || measured === 'over-budget') return { status: measured };
  return { status: measured, note: tail(run.stderr || run.stdout.toString('utf8')) };
}

/** The result row of a finished run (its follow-up included). */
async function rowOf(base: RowBase, def: StepDef, workspace: Workspace, run: Measured): Promise<StepResult> {
  const counts = reportCounts(run.stdout);
  const ended = run.exitCode === base.expectedExit && !run.timedOut;
  const follow = ended ? await followUp(def, workspace, run) : {};
  return {
    ...base,
    wallMs: Math.round(run.wallMs),
    cpuMs: run.cpuMs === undefined ? null : Math.round(run.cpuMs),
    peakRssMb: run.peakRss === undefined ? null : megabytes(run.peakRss),
    outputBytes: run.stdout.byteLength,
    ...optional('artifactBytes', follow.bytes),
    ...optional('findings', counts?.total),
    ...optional('findingsByRule', counts?.byRule),
    exitCode: run.exitCode,
    ...verdict(base, run, follow),
  };
}

/** Runs one step of a profile and returns its result row (never throws for a failing step); its stdout is kept. */
export async function runStep(options: RunStepOptions): Promise<StepResult> {
  const { workspace, step } = options;
  const def = STEPS[step];
  const base: RowBase = {
    profile: workspace.profile.name,
    step,
    scale: workspace.scale,
    budget: budgetOf(workspace.scale, workspace.profile.name, step),
    expectedExit: workspace.profile.exits?.[step] ?? 0,
  };
  const run = await execute(options, def);
  if (typeof run === 'string')
    return {
      ...base,
      wallMs: 0,
      cpuMs: null,
      peakRssMb: null,
      outputBytes: 0,
      exitCode: -1,
      status: 'error',
      note: run,
    };
  await writeFile(join(workspace.scratch, `${step}.out`), run.stdout);
  return rowOf(base, def, workspace, run);
}
