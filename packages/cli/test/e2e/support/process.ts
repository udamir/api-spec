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

/**
 * Errors of writing a child's stdin that only mean the child closed its end first (it exited, or never reads stdin):
 * the child's exit code and output decide the result then. Any other stdin error is a real failure.
 */
const CLOSED_STDIN: ReadonlySet<unknown> = new Set(['EPIPE', 'ECONNRESET', 'ERR_STREAM_DESTROYED']);

const errorCode = (error: unknown): unknown => (error instanceof Error ? Reflect.get(error, 'code') : undefined);

/** The note a result gets when the child closed stdin before reading input it was given. */
export const UNREAD_INPUT = '[runProcess] the child closed stdin before reading its input';

/**
 * Runs `file args` and resolves with its exit code and output; never rejects on a non-zero exit. A child that closes
 * its stdin early (EPIPE under load: it exited before the input was written) is not an error; if it was given input
 * it did not read, the result's stderr says so. Any other failure to write stdin rejects.
 */
export function runProcess(file: string, args: readonly string[], options: RunOptions): Promise<ProcessResult> {
  const command = [file, ...args].join(' ');
  const input = options.input ?? '';
  return new Promise((resolve, reject) => {
    let unread = false;
    let failure: unknown;
    const child = execFile(
      file,
      args,
      { cwd: options.cwd, env: options.env, maxBuffer: 256 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (failure !== undefined) return reject(failure);
        const exitCode = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
        resolve({ command, exitCode, stdout, stderr: unread ? `${stderr}\n${UNREAD_INPUT}\n` : stderr });
      },
    );
    const stdin = child.stdin;
    if (stdin === null) return;
    stdin.on('error', (error) => {
      if (CLOSED_STDIN.has(errorCode(error))) unread = input.length > 0;
      else failure = error;
    });
    if (input.length > 0) stdin.end(input);
    else stdin.end();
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
