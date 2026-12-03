/** Child processes of the e2e suite: the built CLI and the real git CLI, never through a shell. */
import { execFile } from 'node:child_process';
import { BUILT_CLI } from '../../support/builtCli.ts';

export interface ProcessResult {
  readonly command: string;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly input?: string;
}

/** Runs `file args` and resolves with its exit code and output; never rejects on a non-zero exit. */
export function runProcess(file: string, args: readonly string[], options: RunOptions): Promise<ProcessResult> {
  const command = [file, ...args].join(' ');
  return new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      { cwd: options.cwd, env: options.env, maxBuffer: 256 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const exitCode = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
        resolve({ command, exitCode, stdout, stderr });
      },
    );
    child.stdin?.end(options.input ?? '');
  });
}

/** `node dist/aspec.mjs <args>`: the CLI exactly as a user runs it. */
export function runAspec(args: readonly string[], options: RunOptions): Promise<ProcessResult> {
  return runProcess(process.execPath, [BUILT_CLI, ...args], options);
}

/** A failure message with the command and its output, for assertions on exit codes. */
export function describeRun(result: ProcessResult): string {
  return `${result.command}\nexit ${result.exitCode}\n--- stdout\n${result.stdout}\n--- stderr\n${result.stderr}`;
}
