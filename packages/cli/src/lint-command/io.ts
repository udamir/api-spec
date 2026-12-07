// The process the command runs in: standard streams, files, terminal detection. The only module (besides `main.ts`)
// that touches `process`'s streams; tests pass their own `CliIO`.

import { readFile, writeFile } from 'node:fs/promises';

/** The process the command runs in (`processIO(process)`, or a host's or a test's own). Internal: no guarantee. */
export interface CliIO {
  /** The working directory: relative paths, configuration discovery. */
  readonly cwd: string;
  /** stdin is a terminal (then a lint without documents does not read it). */
  readonly stdinIsTTY: boolean;
  /** ANSI colours on stdout (a terminal, `NO_COLOR` unset). */
  readonly color: boolean;
  /** ANSI colours on stderr. */
  readonly errorColor: boolean;
  /** Terminal width of stdout, when it is a terminal. */
  readonly width: number | undefined;
  /** Environment variables (`ASPEC_LINT_CACHE`, `ASPEC_LINT_CACHE_DIR`, and their legacy `FAST_LINT_*` names). */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Writes to standard output; resolves once written. */
  stdout(text: string): Promise<void>;
  /** Writes to standard error; resolves once written. */
  stderr(text: string): Promise<void>;
  /** Reads standard input to its end. */
  readStdin(encoding: BufferEncoding): Promise<string>;
  /** The text of a linted file (Redocly's code frames); without it they show no source lines. */
  readFile?(path: string, encoding: BufferEncoding): Promise<string>;
  /** Writes a file (`convert`, `migrate`, `--output`). */
  writeFile(path: string, text: string): Promise<void>;
}

const write = (stream: NodeJS.WriteStream, text: string): Promise<void> =>
  new Promise((resolve, reject) => {
    stream.write(text, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });

const readAll = async (stream: NodeJS.ReadStream, encoding: BufferEncoding): Promise<string> => {
  stream.setEncoding(encoding);
  let text = '';
  for await (const chunk of stream) text += String(chunk);
  return text;
};

/** Node leaves `isTTY` undefined (not false) on a stream that is not a terminal, whatever its type says. */
const isTerminal = (stream: { readonly isTTY?: boolean }): boolean => stream.isTTY === true;

const colors = (stream: NodeJS.WriteStream, env: NodeJS.ProcessEnv): boolean =>
  isTerminal(stream) && env['NO_COLOR'] === undefined && env['TERM'] !== 'dumb';

/** The command's IO over `process`. */
export const processIO = (proc: NodeJS.Process): CliIO => ({
  cwd: proc.cwd(),
  stdinIsTTY: isTerminal(proc.stdin),
  color: colors(proc.stdout, proc.env),
  errorColor: colors(proc.stderr, proc.env),
  width: isTerminal(proc.stdout) ? proc.stdout.columns : undefined,
  env: proc.env,
  stdout: (text) => write(proc.stdout, text),
  stderr: (text) => write(proc.stderr, text),
  readStdin: (encoding) => readAll(proc.stdin, encoding),
  readFile: (path, encoding) => readFile(path, encoding),
  writeFile: (path, text) => writeFile(path, text),
});
