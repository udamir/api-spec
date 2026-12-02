/** Runs the CLI in-process (no spawn) with a captured console. */
import { writeFileAtomic, type CliIo } from '../../src/cli/io.ts';
import { run, type RunOptions } from '../../src/cli/run.ts';
import type { Report } from '../../src/report/index.ts';

export interface BufferIo extends CliIo {
  readonly out: string[];
  readonly err: string[];
}

/** A console that records output; files are really written (atomically). */
export function bufferIo(cwd: string): BufferIo {
  const out: string[] = [];
  const err: string[] = [];
  return {
    cwd,
    out,
    err,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    writeFile: writeFileAtomic,
  };
}

export interface CliRun {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly report: Report | undefined;
}

/** `aspec <argv>` with the process directory `cwd`; a fixed clock keeps output deterministic. */
export async function runCli(argv: readonly string[], cwd: string, options: RunOptions = {}): Promise<CliRun> {
  const io = bufferIo(cwd);
  const result = await run(argv, io, { clock: () => new Date('2026-06-01T00:00:00Z'), ...options });
  return { exitCode: result.exitCode, stdout: io.out.join(''), stderr: io.err.join(''), report: result.report };
}
