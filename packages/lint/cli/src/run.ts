// `fast-lint lint`: Spectral CLI's `lint` command over the `fast-lint` library. Exit status 0 (no result at or above
// the fail severity), 1 (results at or above it), 2 (usage, ruleset or I/O error).

import { stat } from "node:fs/promises"
import { isAbsolute, resolve } from "node:path"
import { itemAt, type LintResult } from "@fast-lint/core"
import { configReport, createLinter, VERSION, type Linter } from "fast-lint"
import { resultCacheBase } from "./cache-dir.ts"
import { commandOf, type Command, type LintSettings } from "./command.ts"
import { configJson, configText } from "./config.ts"
import { CliError, EXIT_ERROR, fail } from "./failure.ts"
import type { CliIO } from "./io.ts"
import { report, type Outcome } from "./output.ts"
import { listTargets } from "./targets.ts"

const BUILTIN_NOTE =
  "No --ruleset and no .spectral.* file found: linting with the built-in ruleset of each document's format (spectral:oas, spectral:asyncapi)\n"

const PROTO = /(?:\.proto|(?:^|[\\/])buf(?:\.work)?\.yaml)$/

const exists = async (path: string): Promise<boolean> => {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** `--resolver` (a json-ref-resolver instance) is not supported: references are bundled by fast-lint's resolver. */
const refuseResolver = async (resolver: string, cwd: string): Promise<never> => {
  const file = isAbsolute(resolver) ? resolver : resolve(cwd, resolver)
  if (!(await exists(file))) throw new CliError(`Cannot find module '${file}'`)
  throw new CliError("--resolver is not supported: fast-lint resolves references with its own bundler")
}

/** A ruleset file that does not exist (Spectral: "Could not read ruleset at …"). */
const checkRulesetFile = async (ruleset: string, cwd: string): Promise<void> => {
  if (/^(?:https?:|spectral:|fast-lint:)/.test(ruleset)) return
  const file = isAbsolute(ruleset) ? ruleset : resolve(cwd, ruleset)
  if (!(await exists(file))) throw new CliError(`Could not read ruleset at ${file}.`)
}

const loadBase = async (linter: Linter, settings: LintSettings, io: CliIO): Promise<boolean> => {
  if (settings.ruleset !== undefined) await checkRulesetFile(settings.ruleset, io.cwd)
  const base = await linter.ruleset()
  if (!settings.quiet) for (const note of base?.notes ?? []) await io.stderr(`Note: ${note}\n`)
  if (base !== undefined && settings.verbose) {
    const rules = Object.values(base.ruleset.rules)
    const enabled = rules.filter((rule) => rule.enabled !== false && rule.severity !== -1).length
    await io.stdout(`Found ${String(rules.length)} rules (${String(enabled)} enabled)\n`)
  }
  return base !== undefined || settings.ruleset !== undefined
}

const targetsOf = async (settings: LintSettings, io: CliIO): Promise<readonly string[]> => {
  const { files, unmatched } = settings.stdin
    ? { files: [], unmatched: [] }
    : await listTargets(settings.documents, settings.failOnUnmatchedGlobs, io.cwd)
  if (unmatched.length > 0) throw new CliError(`Unmatched glob patterns: \`${unmatched.join(",")}\``)
  if (files.length === 0 && !settings.stdin)
    throw new CliError("No files found to lint. Please check your file path and extension and try again")
  const remote = files.find((file) => /^https?:\/\//.test(file))
  if (remote !== undefined) throw new CliError(`Remote documents are not read: ${remote}`)
  return files
}

/**
 * Without a ruleset, JSON and YAML documents are linted with the built-in ruleset of their format (D-42); a note on
 * stderr says so, unless `--quiet`. Protobuf modules use their `buf.yaml` either way.
 */
const noteDefaults = async (settings: LintSettings, io: CliIO, files: readonly string[]): Promise<void> => {
  const documents = settings.stdin || files.some((file) => !PROTO.test(file))
  if (documents && !settings.quiet) await io.stderr(BUILTIN_NOTE)
}

const verboseLine = async (settings: LintSettings, io: CliIO, target: string): Promise<void> => {
  if (settings.verbose) await io.stdout(`Linting ${target}\n`)
}

/**
 * Lints the targets in order (the protobuf modules of every `.proto` target together, at the first one's place),
 * through `lintFiles`: cache hits first, the rest in worker threads when there are enough; results in target order.
 */
const lintFiles = async (
  linter: Linter,
  files: readonly string[],
  settings: LintSettings,
  io: CliIO,
): Promise<LintResult[]> => {
  const proto = files.filter((file) => PROTO.test(file))
  const targets = files.filter((file) => !PROTO.test(file) || file === proto[0])
  const each = linter.lintFiles(targets.map((file) => (PROTO.test(file) ? { proto } : file)))
  const results: LintResult[] = []
  let index = 0
  await verboseLine(settings, io, itemAt(targets, index))
  for await (const found of each) {
    results.push(...found)
    const next = targets[++index]
    if (next !== undefined) await verboseLine(settings, io, next)
  }
  return results
}

const lintStdin = async (linter: Linter, settings: LintSettings, io: CliIO): Promise<LintResult[]> => {
  const source = settings.stdinFilepath ?? "<STDIN>"
  await verboseLine(settings, io, source)
  return linter.lint({ text: await io.readStdin(settings.encoding), source })
}

const lintAll = async (settings: LintSettings, io: CliIO): Promise<Outcome> => {
  if (settings.resolver !== undefined) await refuseResolver(settings.resolver, io.cwd)
  const cache = resultCacheBase(settings, io.env, io.cwd)
  const linter = createLinter({
    ...(settings.ruleset === undefined ? {} : { ruleset: settings.ruleset }),
    cwd: io.cwd,
    ignoreUnknownFormat: settings.ignoreUnknownFormat,
    encoding: settings.encoding,
    ...(settings.ignoreReferences ? { references: "ignore" as const } : {}),
    ...(cache === undefined ? {} : { cache }),
    workers: settings.workers,
    compat: settings.compat,
  })
  const hasRuleset = await loadBase(linter, settings, io)
  const files = await targetsOf(settings, io)
  if (!hasRuleset) await noteDefaults(settings, io, files)
  const results = settings.stdin ? await lintStdin(linter, settings, io) : await lintFiles(linter, files, settings, io)
  return { results, rules: linter.rules(), version: VERSION }
}

const lintCommand = async (settings: LintSettings, io: CliIO): Promise<number> => {
  let outcome: Outcome
  try {
    outcome = await lintAll(settings, io)
  } catch (error) {
    return fail(error, settings.verbose, io)
  }
  return report(outcome, settings, io)
}

const NO_CONFIGURATION =
  "No configuration file: documents are linted with the built-in ruleset of their format, protobuf modules with their buf.yaml\n"

/** `config print`: the configuration of the working directory (or `--ruleset`) as text or JSON. */
const configCommand = async (command: Extract<Command, { kind: "config" }>, io: CliIO): Promise<number> => {
  try {
    if (command.ruleset !== undefined) await checkRulesetFile(command.ruleset, io.cwd)
    const described = await configReport({
      cwd: io.cwd,
      ...(command.ruleset === undefined ? {} : { ruleset: command.ruleset }),
    })
    await io.stdout(
      described === undefined ? NO_CONFIGURATION : command.json ? configJson(described) : configText(described, io.cwd),
    )
    return 0
  } catch (error) {
    return fail(error, false, io)
  }
}

/** Runs the command line `argv` (without the node and script arguments) and returns the exit status. */
export const run = async (argv: readonly string[], io: CliIO): Promise<number> => {
  const command = commandOf(argv, io.stdinIsTTY)
  if (command.kind === "lint") return lintCommand(command.settings, io)
  if (command.kind === "config") return configCommand(command, io)
  if (command.kind === "usage") {
    await io.stderr(command.message === "" ? `${command.help}\n` : `${command.help}\n\n${command.message}\n`)
    return EXIT_ERROR
  }
  await io.stdout(`${command.kind === "help" ? command.text : VERSION}\n`)
  return 0
}
