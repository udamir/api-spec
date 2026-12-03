/** Runs the built CLI (`dist/aspec.mjs`) in a child process, building it first with `vp pack` when it is missing. */
import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { fileURLToPath } from 'node:url';
import { REPORT_SCHEMA, type Report } from '../../src/report/index.ts';

/** The package root (`packages/cli`). */
export const PACKAGE = fileURLToPath(new URL('../../', import.meta.url));
/** The built CLI entry. */
export const BUILT_CLI = fileURLToPath(new URL('../../dist/aspec.mjs', import.meta.url));

/** Builds `dist/` with `vp pack` unless `dist/aspec.mjs` exists. */
export function ensureBuilt(): void {
  if (existsSync(BUILT_CLI)) return;
  execFileSync('pnpm', ['exec', 'vp', 'pack'], { cwd: PACKAGE, stdio: 'ignore' });
}

export interface BuiltRun {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  /** The JSON report when the run was given `--report json` and printed one */
  readonly report: Report | undefined;
}

const ajv = new Ajv2020({ strict: true });
ajv.addKeyword('x-untrusted');
/** A report printed by the built CLI must match the report schema it ships. */
const isReport = ajv.compile<Report>(REPORT_SCHEMA);

function reportOf(stdout: string): Report | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  return isReport(parsed) ? parsed : undefined;
}

/** `node dist/aspec.mjs <args>` in `cwd`; never rejects on a non-zero exit. */
export function runBuilt(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv = {}): Promise<BuiltRun> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [BUILT_CLI, ...args],
      { cwd, env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
        resolve({ exitCode: code, stdout, stderr, report: reportOf(stdout) });
      },
    );
  });
}
