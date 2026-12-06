/**
 * The size sweep (`LOAD_SWEEP=1`, adopted from verify/performance e180dd7 `sweep.ts` and `fit.ts`): a profile's steps
 * run at each size of `profile.sweep.sizes[scale]`, and each step's growth is fitted as `t = a · n^b` by least squares
 * on log-log axes, for CPU time (user + system, which other work on the machine disturbs less than wall time; wall time
 * when CPU time is unknown) and for peak RSS. A step fails when an exponent exceeds `MAX_EXPONENT`: the performance
 * targets are stated at one size, the sweep guards that the cost does not grow faster than about linearly towards it.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProfileName, Scale, StepName } from './profile.ts';
import { scaleDir, type StepResult } from './results.ts';

/** The largest growth exponent a step may show (time or memory). */
export const MAX_EXPONENT = 1.3;

/** One step at one sweep size. */
export interface SweepRow {
  readonly size: number;
  readonly step: StepName;
  readonly wallMs: number;
  readonly cpuMs: number | null;
  readonly peakRssMb: number | null;
  readonly exitCode: number;
  readonly expectedExit: number;
  readonly note?: string;
}

export interface StepFit {
  readonly step: StepName;
  readonly sizes: readonly number[];
  /** `cpu` when every row has a CPU time, else `wall` */
  readonly time: 'cpu' | 'wall';
  /** Growth exponent of the time (`NaN` with fewer than two sizes) */
  readonly timeExponent: number;
  /** Growth exponent of peak RSS (`NaN` when RSS is unknown) */
  readonly rssExponent: number;
}

export function sweepRow(size: number, row: StepResult): SweepRow {
  return {
    size,
    step: row.step,
    wallMs: row.wallMs,
    cpuMs: row.cpuMs,
    peakRssMb: row.peakRssMb,
    exitCode: row.exitCode,
    expectedExit: row.expectedExit,
    ...(row.note === undefined ? {} : { note: row.note }),
  };
}

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Least-squares slope of `log y` over `log x` (values below 1 count as 1); `NaN` without two distinct sizes. */
export function growthExponent(points: readonly (readonly [number, number])[]): number {
  const xs = points.map(([x]) => Math.log(x));
  const ys = points.map(([, y]) => Math.log(Math.max(y, 1)));
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let den = 0;
  for (const [i, x] of xs.entries()) {
    num += (x - mx) * ((ys[i] ?? my) - my);
    den += (x - mx) ** 2;
  }
  return den === 0 ? Number.NaN : num / den;
}

/** The fit of one step over the rows of every size (rows that did not end as expected are left out). */
export function fitStep(step: StepName, rows: readonly SweepRow[]): StepFit {
  const ok = rows.filter((row) => row.step === step && row.exitCode === row.expectedExit);
  const cpu = ok.every((row) => row.cpuMs !== null);
  const time = ok.map((row): [number, number] => [row.size, (cpu ? row.cpuMs : null) ?? row.wallMs]);
  const rss = ok.flatMap((row): [number, number][] => (row.peakRssMb === null ? [] : [[row.size, row.peakRssMb]]));
  return {
    step,
    sizes: ok.map((row) => row.size),
    time: cpu ? 'cpu' : 'wall',
    timeExponent: growthExponent(time),
    rssExponent: rss.length === ok.length ? growthExponent(rss) : Number.NaN,
  };
}

/** Why a fit fails (`undefined` when it holds): an exponent above the limit, or fewer than two sizes to fit. */
export function fitProblem(fit: StepFit, sizes: number): string | undefined {
  if (fit.sizes.length < sizes) return `${fit.step}: ran as expected at ${fit.sizes.length} of ${sizes} sizes`;
  const over = [
    fit.timeExponent > MAX_EXPONENT ? `${fit.time} time grows as n^${fit.timeExponent.toFixed(2)}` : undefined,
    fit.rssExponent > MAX_EXPONENT ? `peak RSS grows as n^${fit.rssExponent.toFixed(2)}` : undefined,
  ].filter((item) => item !== undefined);
  return over.length === 0 ? undefined : `${fit.step}: ${over.join(', ')} (limit n^${MAX_EXPONENT})`;
}

const exponent = (value: number): string => (Number.isNaN(value) ? '–' : value.toFixed(2));

/** The Markdown table of a sweep: per step the sizes, times, RSS and both exponents. */
export function sweepTable(unit: string, rows: readonly SweepRow[], fits: readonly StepFit[]): string {
  const lines = [
    `| Step | ${unit} | Time ms | Peak RSS MB | b(time) | b(rss) |`,
    '| --- | --- | --- | --- | ---: | ---: |',
  ];
  for (const fit of fits) {
    const mine = rows.filter((row) => row.step === fit.step);
    const times = mine.map((row) => `${(fit.time === 'cpu' ? row.cpuMs : row.wallMs) ?? '–'}`).join(', ');
    const rss = mine.map((row) => `${row.peakRssMb ?? '–'}`).join(', ');
    lines.push(
      `| ${fit.step} | ${mine.map((row) => row.size).join(', ')} | ${fit.time} ${times} | ${rss} | ${exponent(fit.timeExponent)} | ${exponent(fit.rssExponent)} |`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** Writes `results/<scale>/sweep-<profile>.json` and `.md`. */
export async function writeSweep(options: {
  scale: Scale;
  profile: ProfileName;
  unit: string;
  rows: readonly SweepRow[];
  fits: readonly StepFit[];
}): Promise<void> {
  const dir = scaleDir(options.scale);
  await mkdir(dir, { recursive: true });
  const { rows, fits } = options;
  await writeFile(join(dir, `sweep-${options.profile}.json`), `${JSON.stringify({ ...options }, null, 2)}\n`);
  await writeFile(
    join(dir, `sweep-${options.profile}.md`),
    `# Sweep ${options.profile} (${options.scale}, limit n^${MAX_EXPONENT})\n\n${sweepTable(options.unit, rows, fits)}`,
  );
}
