/**
 * The CLI's only connection to the console and to report files: every byte aspec prints goes through a `CliIo`.
 * `processIo` binds it to the process; tests pass their own.
 */
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface CliIo {
  /** Directory relative paths (report files, `--cwd`) are resolved against */
  readonly cwd: string;
  stdout(text: string): void;
  stderr(text: string): void;
  /** Writes a file atomically (temporary file, then rename), creating folders. */
  writeFile(path: string, text: string): Promise<void>;
}

/**
 * Atomic file write used by `processIo`. A target that exists and is not a regular file (a device such as
 * `/dev/stdout`, a pipe, a socket: a common CI pattern) is written directly: a rename would fail on it or replace it.
 */
export async function writeFileAtomic(path: string, text: string): Promise<void> {
  const existing = await stat(path).catch(() => undefined);
  if (existing !== undefined && !existing.isFile() && !existing.isDirectory()) {
    await writeFile(path, text);
    return;
  }
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.aspec-tmp-${process.pid}`;
  await writeFile(temporary, text);
  await rename(temporary, path);
}

/** The process console and file system. */
export function processIo(): CliIo {
  return {
    cwd: process.cwd(),
    stdout: (text) => {
      process.stdout.write(text);
    },
    stderr: (text) => {
      process.stderr.write(text);
    },
    writeFile: writeFileAtomic,
  };
}
