/**
 * Named crash points for transaction tests (MCD §3 principle 5). Disabled unless `ASPEC_CRASHPOINT` names a point
 * (comma-separated) or a test configures them. Modes: `throw` raises `CrashpointError`; `kill` sends SIGKILL to the
 * process (a real crash, for subprocess tests); `pause` announces the point on stderr and blocks so a harness can kill
 * the process exactly there.
 */
import { writeSync } from 'node:fs';

export const CRASHPOINT_ENV = 'ASPEC_CRASHPOINT';
export const CRASHPOINT_MODE_ENV = 'ASPEC_CRASHPOINT_MODE';

export type CrashMode = 'throw' | 'kill' | 'pause';

export interface CrashpointConfig {
  readonly names: ReadonlySet<string>;
  readonly mode: CrashMode;
  /** Longest pause in milliseconds (default 60 000). */
  readonly pauseMs?: number;
}

export class CrashpointError extends Error {
  readonly point: string;
  constructor(point: string) {
    super(`crash point ${point}`);
    this.name = 'CrashpointError';
    this.point = point;
  }
}

const MODES: readonly CrashMode[] = ['throw', 'kill', 'pause'];

/** Crash point configuration from an environment, or `undefined` when none is named. */
export function crashpointsFromEnv(env: Readonly<Record<string, string | undefined>>): CrashpointConfig | undefined {
  const names = (env[CRASHPOINT_ENV] ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  if (names.length === 0) return undefined;
  const mode = MODES.find((m) => m === env[CRASHPOINT_MODE_ENV]) ?? 'kill';
  return { names: new Set(names), mode };
}

let active: CrashpointConfig | undefined = crashpointsFromEnv(process.env);

/** Replace the active configuration (tests); `undefined` disables every crash point. */
export function configureCrashpoints(config: CrashpointConfig | undefined): void {
  active = config;
}

/** Marks a step boundary; does nothing unless this point is configured. */
export function crashpoint(name: string): void {
  if (active === undefined || !active.names.has(name)) return;
  ACTIONS[active.mode](name, active);
}

const ACTIONS: Readonly<Record<CrashMode, (name: string, config: CrashpointConfig) => void>> = {
  throw: (name) => {
    throw new CrashpointError(name);
  },
  kill: () => {
    process.kill(process.pid, 'SIGKILL');
  },
  pause: (name, config) => {
    writeSync(2, `ASPEC_PAUSED ${name}\n`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, config.pauseMs ?? 60_000);
  },
};
