/**
 * Runs one CLI step as a child process and measures it: wall time (around the spawn), CPU time (user + system) and peak
 * RSS of the child, the bytes it printed and its exit code. CPU time and peak RSS come from `/usr/bin/time -l` (macOS, bytes), `/usr/bin/time -v` (Linux,
 * kilobytes) or, when `/usr/bin/time` is missing (or `LOAD_RSS=probe`), from `process.resourceUsage()` written by a
 * preloaded probe module at the child's exit (`maxRSS` and the user and system CPU microseconds).
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export type RssMethod = 'time-l' | 'time-v' | 'probe';

const TIME = '/usr/bin/time';
const PROBE_ENV = 'ASPEC_LOAD_RSS_FILE';
const PROBE_SOURCE = `import { writeFileSync } from 'node:fs';
process.on('exit', () => {
  try {
    const usage = process.resourceUsage();
    writeFileSync(process.env.${PROBE_ENV}, usage.maxRSS + ' ' + (usage.userCPUTime + usage.systemCPUTime));
  } catch {}
});
`;

/** The method this machine supports; `LOAD_RSS=probe` forces the fallback. */
export function rssMethod(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): RssMethod {
  if (env['LOAD_RSS'] === 'probe' || !existsSync(TIME)) return 'probe';
  if (platform === 'darwin') return 'time-l';
  return platform === 'linux' ? 'time-v' : 'probe';
}

/** Peak RSS in bytes from `/usr/bin/time` output (the last match wins: the CLI's own stderr comes first). */
export function parseTimeRss(stderr: string, method: 'time-l' | 'time-v'): number | undefined {
  const pattern =
    method === 'time-l' ? /(\d+)\s+maximum resident set size/g : /Maximum resident set size \(kbytes\): (\d+)/g;
  const matches = [...stderr.matchAll(pattern)];
  const value = matches.at(-1)?.[1];
  if (value === undefined) return undefined;
  return method === 'time-l' ? Number(value) : Number(value) * 1024;
}

/** CPU time (user + system) in ms from `/usr/bin/time` output (the last report wins). */
export function parseTimeCpu(stderr: string, method: 'time-l' | 'time-v'): number | undefined {
  if (method === 'time-l') {
    const match = [...stderr.matchAll(/[\d.]+ real\s+([\d.]+) user\s+([\d.]+) sys/g)].at(-1);
    return match === undefined ? undefined : (Number(match[1]) + Number(match[2])) * 1000;
  }
  const user = [...stderr.matchAll(/User time \(seconds\): ([\d.]+)/g)].at(-1)?.[1];
  const system = [...stderr.matchAll(/System time \(seconds\): ([\d.]+)/g)].at(-1)?.[1];
  return user === undefined || system === undefined ? undefined : (Number(user) + Number(system)) * 1000;
}

/** Removes the `/usr/bin/time` report from the end of stderr. */
export function stripTimeReport(stderr: string, method: RssMethod): string {
  if (method === 'probe') return stderr;
  const marker =
    method === 'time-l'
      ? /\n?\s*[\d.]+ real\s+[\d.]+ user\s+[\d.]+ sys\n[\s\S]*$/
      : /\n?\tCommand being timed:[\s\S]*$/;
  return stderr.replace(marker, '');
}

export interface Measured {
  readonly exitCode: number;
  readonly wallMs: number;
  /** Peak RSS in bytes, or `undefined` when it could not be read */
  readonly peakRss: number | undefined;
  /** User + system CPU time in ms, or `undefined` when it could not be read */
  readonly cpuMs: number | undefined;
  readonly stdout: Buffer;
  readonly stderr: string;
  readonly method: RssMethod;
  /** True when the run was killed at its time limit */
  readonly timedOut: boolean;
}

export interface MeasureOptions {
  /** The Node script (the built CLI) and its arguments */
  readonly script: string;
  readonly args: readonly string[];
  readonly cwd: string;
  /** Kill the child after this long */
  readonly timeoutMs: number;
  /** Scratch folder for the probe module and its output */
  readonly scratch: string;
  readonly method?: RssMethod;
}

function command(options: MeasureOptions, method: RssMethod, probe: { module: string; out: string }): string[] {
  const node = [process.execPath, ...(method === 'probe' ? ['--import', pathToFileURL(probe.module).href] : [])];
  const run = [...node, options.script, ...options.args];
  if (method === 'time-l') return [TIME, '-l', ...run];
  return method === 'time-v' ? [TIME, '-v', ...run] : run;
}

/** The probe's reading: peak RSS in bytes and CPU time in ms (each `undefined` when missing). */
export async function readProbe(out: string): Promise<{ peakRss?: number; cpuMs?: number }> {
  try {
    const [kilobytes, micros] = (await readFile(out, 'utf8')).trim().split(' ').map(Number);
    return {
      ...(kilobytes !== undefined && Number.isFinite(kilobytes) && kilobytes > 0 ? { peakRss: kilobytes * 1024 } : {}),
      ...(micros !== undefined && Number.isFinite(micros) ? { cpuMs: micros / 1000 } : {}),
    };
  } catch {
    return {};
  }
}

/** Runs the step; never rejects for a non-zero exit. */
export async function measure(options: MeasureOptions): Promise<Measured> {
  const method = options.method ?? rssMethod();
  const probe = { module: join(options.scratch, 'rss-probe.mjs'), out: join(options.scratch, 'rss-probe.out') };
  if (method === 'probe') {
    await writeFile(probe.module, PROBE_SOURCE);
    await rm(probe.out, { force: true });
  }
  const [file = process.execPath, ...args] = command(options, method, probe);
  const env = { ...process.env, [PROBE_ENV]: probe.out, LC_ALL: 'C' };
  const started = performance.now();
  const outcome = await new Promise<{ code: number; stdout: Buffer; stderr: string; timedOut: boolean }>((resolve) => {
    const child = spawn(file, args, { cwd: options.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, options.timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const stderr = Buffer.concat(err).toString('utf8');
      resolve({ code: code ?? (signal === null ? 1 : 128 + 9), stdout: Buffer.concat(out), stderr, timedOut });
    });
  });
  const wallMs = performance.now() - started;
  const probed = method === 'probe' ? await readProbe(probe.out) : {};
  return {
    exitCode: outcome.code,
    wallMs,
    peakRss: method === 'probe' ? probed.peakRss : parseTimeRss(outcome.stderr, method),
    cpuMs: method === 'probe' ? probed.cpuMs : parseTimeCpu(outcome.stderr, method),
    stdout: outcome.stdout,
    stderr: stripTimeReport(outcome.stderr, method),
    method,
    timedOut: outcome.timedOut,
  };
}
