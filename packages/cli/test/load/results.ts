/**
 * Load results: one JSON file per profile in `test/load/results/<scale>/<profile>.json` and a Markdown summary of every
 * profile found there (`summary.md`). The results folder is git-ignored.
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isJson, isJsonArray, isJsonObject } from '../../src/util/index.ts';
import type { Budget } from './budgets.ts';
import type { RssMethod } from './measure.ts';
import type { PendingStep, ProfileName, Scale, StepName } from './profile.ts';

export const RESULTS_ROOT = fileURLToPath(new URL('./results/', import.meta.url));

export type StepStatus = 'ok' | 'over-budget' | 'unexpected-exit' | 'timed-out' | 'error';

export interface StepResult {
  readonly profile: ProfileName;
  readonly step: StepName;
  readonly scale: Scale;
  readonly wallMs: number;
  /** User + system CPU time; `null` when it could not be read */
  readonly cpuMs: number | null;
  /** `null` when the RSS could not be read */
  readonly peakRssMb: number | null;
  /** Bytes the step printed on stdout (its report) */
  readonly outputBytes: number;
  /** Bytes the step wrote besides its report (tree for init, outputs for bundle) */
  readonly artifactBytes?: number;
  /** `counts.total` and `counts.byRule` of a JSON report */
  readonly findings?: number;
  readonly findingsByRule?: Readonly<Record<string, number>>;
  readonly exitCode: number;
  readonly expectedExit: number;
  readonly budget: Budget;
  readonly status: StepStatus;
  /** Why a step is not `ok` (stderr tail, assertion text) */
  readonly note?: string;
}

export interface ProfileResult {
  readonly profile: ProfileName;
  readonly scale: Scale;
  readonly stresses: string;
  readonly environment: {
    readonly node: string;
    readonly platform: string;
    readonly arch: string;
    readonly rss: RssMethod;
  };
  /** The shape the generator states */
  readonly shape: Readonly<Record<string, number>>;
  /** The shape measured on disk after init */
  readonly measured: Readonly<Record<string, number | string>>;
  readonly steps: readonly StepResult[];
  readonly pending: readonly PendingStep[];
}

export function scaleDir(scale: Scale): string {
  return join(RESULTS_ROOT, scale);
}

export async function writeProfileResult(result: ProfileResult): Promise<string> {
  const dir = scaleDir(result.scale);
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${result.profile}.json`);
  await writeFile(file, `${JSON.stringify(result, null, 2)}\n`);
  return file;
}

const mb = (bytes: number): number => Math.round((bytes / 1_048_576) * 10) / 10;
export { mb as megabytes };

function cell(value: number | null | undefined): string {
  return value === null || value === undefined ? '–' : String(Math.round(value * 10) / 10);
}

const STATUS_MARK: Record<StepStatus, string> = {
  ok: 'ok',
  'over-budget': 'OVER BUDGET',
  'unexpected-exit': 'UNEXPECTED EXIT',
  'timed-out': 'TIMED OUT',
  error: 'ERROR',
};

/** The Markdown summary table (one row per measured step, then the pending steps). */
export function summaryTable(results: readonly ProfileResult[]): string {
  const lines = [
    '| Profile | Step | Scale | Wall ms | CPU ms | Peak RSS MB | Output bytes | Exit | Budget ms | Budget MB | Status |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  ];
  for (const result of results)
    for (const step of result.steps)
      lines.push(
        `| ${step.profile} | ${step.step} | ${step.scale} | ${cell(step.wallMs)} | ${cell(step.cpuMs)} | ${cell(step.peakRssMb)} | ${step.outputBytes} | ${step.exitCode} | ${step.budget.wallMs} | ${step.budget.rssMb} | ${STATUS_MARK[step.status]} |`,
      );
  const pending = results.flatMap((result) => result.pending.map((step) => `${result.profile}: ${step}`));
  const shapes = results.map(
    (result) =>
      `- **${result.profile}**: ${Object.entries({ ...result.shape, ...result.measured })
        .map(([key, value]) => `${key} ${value}`)
        .join(', ')}`,
  );
  return [
    ...lines,
    '',
    'Shapes (stated, then measured after init):',
    '',
    ...shapes,
    '',
    `Pending (registered, waiting for their command): ${pending.length === 0 ? 'none' : pending.join('; ')}.`,
    '',
  ].join('\n');
}

/** Every profile result of a scale, in file-name order. */
export async function readResults(scale: Scale): Promise<ProfileResult[]> {
  const dir = scaleDir(scale);
  const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.json')).sort();
  const results: ProfileResult[] = [];
  for (const name of names) {
    const value: unknown = JSON.parse(await readFile(join(dir, name), 'utf8'));
    if (isProfileResultValue(value)) results.push(value);
  }
  return results;
}

/** A results file written by this harness (checked loosely: the files are its own). */
function isProfileResultValue(value: unknown): value is ProfileResult {
  return isJson(value) && isJsonObject(value) && typeof value['profile'] === 'string' && isJsonArray(value['steps']);
}

/** Writes `summary.md` for a scale from every result there; returns its text. */
export async function writeSummary(scale: Scale, order: readonly ProfileName[]): Promise<string> {
  const results = await readResults(scale);
  const rank = (name: string): number => order.findIndex((known) => known === name);
  results.sort((a, b) => rank(a.profile) - rank(b.profile));
  const text = `# Load results (${scale})\n\n${summaryTable(results)}`;
  await writeFile(join(scaleDir(scale), 'summary.md'), text);
  return text;
}
