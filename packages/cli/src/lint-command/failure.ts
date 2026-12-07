// Errors as Spectral CLI prints them: a usage-level `CliError` as its message alone, anything else as
// "Error running aspec lint!" with one line per error (an AggregateError's errors, the cause of a wrapped error),
// located at `source:line:character` when the error has a location. Exit status 2.

import type { CliIO } from './io.ts';

/** Exit status of a usage or configuration error. */
export const EXIT_ERROR = 2;

/** Exit status of a missing file: a document, ruleset, ignore file or module that does not exist. */
export const EXIT_MISSING = 3;

/** Exit status of an internal failure. */
export const EXIT_INTERNAL = 4;

/** An error the command reports as its message alone (Spectral's `CLIError`); `missing` exits 3 instead of 2. */
export class CliError extends Error {
  override readonly name = 'CliError';
  readonly exit: number;

  constructor(message: string, options: { readonly missing?: boolean } = {}) {
    super(message);
    this.exit = options.missing === true ? EXIT_MISSING : EXIT_ERROR;
  }
}

const red = (text: string, color: boolean): string => (color ? `\u001b[31m${text}\u001b[39m` : text);

/** A member of an object, undefined for anything else. */
const member = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;

/** `source:line:character — ` of an error with a location (a ruleset validation error), `source — `, or nothing. */
const location = (error: unknown): string => {
  const source = member(error, 'source');
  if (typeof source !== 'string') return '';
  const start = member(member(error, 'range'), 'start');
  const line = member(start, 'line');
  const character = member(start, 'character');
  if (typeof line !== 'number' || typeof character !== 'number') return `${source} — `;
  return `${source}:${String(line + 1)}:${String(character + 1)} — `;
};

/** The error a wrapper stands for: its `cause` when it has one (Spectral's `'cause' in error`). */
const actual = (error: unknown): unknown => (error instanceof Error && 'cause' in error ? error.cause : error);

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const stackOf = (error: unknown, padding: number): string =>
  error instanceof Error && error.stack !== undefined
    ? `${error.stack
        .split('\n')
        .slice(1, 6)
        .map((line) => `${' '.repeat(padding)}${line.trim()}`)
        .join('\n')}\n`
    : '';

const errorLines = (error: unknown, verbose: boolean, color: boolean): string => {
  const errors: readonly unknown[] = error instanceof AggregateError ? error.errors : [error];
  return errors
    .map((item, i) => {
      const cause = actual(item);
      const info = `Error #${String(i + 1)}: `;
      return `${info}${location(cause)}${red(messageOf(cause), color)}\n${verbose ? stackOf(cause, info.length) : ''}`;
    })
    .join('');
};

/** True for an error that says a file does not exist: unreadable, or not found because of `ENOENT`. */
const isMissing = (error: unknown): boolean => {
  const code = member(error, 'code');
  if (code === 'document-unreadable' || code === 'ENOENT') return true;
  return code === 'ruleset-not-found' && member(member(error, 'cause'), 'code') === 'ENOENT';
};

/** The exit status one error stands for. */
const statusOf = (error: unknown): number => {
  if (error instanceof CliError) return error.exit;
  if (member(error, 'code') === 'internal') return EXIT_INTERNAL;
  return isMissing(error) ? EXIT_MISSING : EXIT_ERROR;
};

/** aspec's precedence among the statuses of errors: internal failure, configuration, missing prerequisite. */
const PRECEDENCE: readonly number[] = [EXIT_INTERNAL, EXIT_ERROR, EXIT_MISSING];

/** The exit status of an error of the command (an AggregateError: its most important error's). */
export const exitStatus = (error: unknown): number => {
  const statuses = (error instanceof AggregateError ? error.errors : [error]).map(statusOf);
  return PRECEDENCE.find((status) => statuses.includes(status)) ?? EXIT_ERROR;
};

/** Reports an error of the lint command and returns the exit status. */
export const fail = async (error: unknown, verbose: boolean, io: CliIO): Promise<number> => {
  const color = io.errorColor;
  if (error instanceof CliError) {
    await io.stderr(red(error.message, color));
    return error.exit;
  }
  const head =
    red('Error running aspec lint!\n', color) +
    (verbose ? '' : red('Use --verbose flag to print the error stack.\n', color));
  await io.stderr(head + errorLines(error, verbose, color));
  return exitStatus(error);
};
