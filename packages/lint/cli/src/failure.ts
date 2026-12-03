// Errors as Spectral CLI prints them: a usage-level `CliError` as its message alone, anything else as
// "Error running fast-lint!" with one line per error (an AggregateError's errors, the cause of a wrapped error),
// located at `source:line:character` when the error has a location. Exit status 2.

import type { CliIO } from "./io.ts"

/** An error the command reports as its message alone (Spectral's `CLIError`). */
export class CliError extends Error {
  override readonly name = "CliError"
}

export const EXIT_ERROR = 2

const red = (text: string, color: boolean): string => (color ? `\u001b[31m${text}\u001b[39m` : text)

/** A member of an object, undefined for anything else. */
const member = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined

/** `source:line:character — ` of an error with a location (a ruleset validation error), `source — `, or nothing. */
const location = (error: unknown): string => {
  const source = member(error, "source")
  if (typeof source !== "string") return ""
  const start = member(member(error, "range"), "start")
  const line = member(start, "line")
  const character = member(start, "character")
  if (typeof line !== "number" || typeof character !== "number") return `${source} — `
  return `${source}:${String(line + 1)}:${String(character + 1)} — `
}

/** The error a wrapper stands for: its `cause` when it has one (Spectral's `'cause' in error`). */
const actual = (error: unknown): unknown => (error instanceof Error && "cause" in error ? error.cause : error)

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const stackOf = (error: unknown, padding: number): string =>
  error instanceof Error && error.stack !== undefined
    ? `${error.stack
        .split("\n")
        .slice(1, 6)
        .map((line) => `${" ".repeat(padding)}${line.trim()}`)
        .join("\n")}\n`
    : ""

const errorLines = (error: unknown, verbose: boolean, color: boolean): string => {
  const errors: readonly unknown[] = error instanceof AggregateError ? error.errors : [error]
  return errors
    .map((item, i) => {
      const cause = actual(item)
      const info = `Error #${String(i + 1)}: `
      return `${info}${location(cause)}${red(messageOf(cause), color)}\n${verbose ? stackOf(cause, info.length) : ""}`
    })
    .join("")
}

/** Reports an error of the lint command and returns the exit status. */
export const fail = async (error: unknown, verbose: boolean, io: CliIO): Promise<number> => {
  const color = io.errorColor
  if (error instanceof CliError) {
    await io.stderr(red(error.message, color))
    return EXIT_ERROR
  }
  const head =
    red("Error running fast-lint!\n", color) +
    (verbose ? "" : red("Use --verbose flag to print the error stack.\n", color))
  await io.stderr(head + errorLines(error, verbose, color))
  return EXIT_ERROR
}
