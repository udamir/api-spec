// `aspec lint` (formerly `fast-lint lint`): Spectral CLI's `lint` command over the linter's library. Exit status 0 (no
// result at or above the fail severity), 1 (results at or above it), 2 (usage or configuration), 3 (a missing file),
// 4 (internal failure): aspec's exit codes (AD §16.7).

import { stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import type { LintResult } from '@api-spec/lint';
import { itemAt } from '@api-spec/lint/internal';
import { createLinter, VERSION, type Linter } from '@api-spec/lint';
import { configReport } from '@api-spec/lint/internal';
import { resultCacheBase } from './cacheDir.ts';
import { commandOf, type Command, type LintSettings } from './command.ts';
import { configJson, configText } from './config.ts';
import { CliError, EXIT_ERROR, fail } from './failure.ts';
import { generateIgnoreFile, noteIgnoreFiles, noteUnusedSuppressions } from './ignore.ts';
import type { CliIO } from './io.ts';
import { report, type Linted, type Outcome } from './output.ts';
import type { Group } from './redocly.ts';
import { noteDefaultCompat, writeNotes } from './notes.ts';
import { listTargets } from './targets.ts';

const BUILTIN_NOTE =
  'No --ruleset and no configuration file (aspec-lint.yaml, .spectral.*, redocly.yaml) found: linting with aspec:recommended\n';

const PROTO = /(?:\.proto|(?:^|[\\/])buf(?:\.work)?\.yaml)$/;

const exists = async (path: string): Promise<boolean> => {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
};

/** `--resolver` (a json-ref-resolver instance) is not supported: references are bundled by aspec lint's resolver. */
const refuseResolver = async (resolver: string, cwd: string): Promise<never> => {
  const file = isAbsolute(resolver) ? resolver : resolve(cwd, resolver);
  if (!(await exists(file))) throw new CliError(`Cannot find module '${file}'`, { missing: true });
  throw new CliError('--resolver is not supported: aspec lint resolves references with its own bundler');
};

/** A ruleset file that does not exist (Spectral: "Could not read ruleset at …"). */
const checkRulesetFile = async (ruleset: string, cwd: string): Promise<void> => {
  if (/^(?:https?:|spectral:|aspec:|fast-lint:|graphql-eslint:)/.test(ruleset)) return;
  const file = isAbsolute(ruleset) ? ruleset : resolve(cwd, ruleset);
  if (!(await exists(file))) throw new CliError(`Could not read ruleset at ${file}.`, { missing: true });
};

const loadBase = async (linter: Linter, settings: LintSettings, io: CliIO): Promise<boolean> => {
  if (settings.ruleset !== undefined) await checkRulesetFile(settings.ruleset, io.cwd);
  const base = await linter.ruleset();
  await writeNotes(base?.notes ?? [], io, settings.quiet);
  if (base !== undefined && settings.verbose) {
    const rules = Object.values(base.ruleset.rules);
    const enabled = rules.filter((rule) => rule.enabled !== false && rule.severity !== -1).length;
    await io.stdout(`Found ${String(rules.length)} rules (${String(enabled)} enabled)\n`);
  }
  return base !== undefined || settings.ruleset !== undefined;
};

const targetsOf = async (settings: LintSettings, io: CliIO): Promise<readonly string[]> => {
  const { files, unmatched } = settings.stdin
    ? { files: [], unmatched: [] }
    : await listTargets(settings.documents, settings.failOnUnmatchedGlobs, io.cwd);
  if (unmatched.length > 0)
    throw new CliError(`Unmatched glob patterns: \`${unmatched.join(',')}\``, { missing: true });
  if (files.length === 0 && !settings.stdin)
    throw new CliError('No files found to lint. Please check your file path and extension and try again', {
      missing: true,
    });
  const remote = files.find((file) => /^https?:\/\//.test(file));
  if (remote !== undefined) throw new CliError(`Remote documents are not read: ${remote}`);
  return files;
};

/**
 * Without a ruleset, JSON and YAML documents are linted with `aspec:recommended` (D-42 as amended); a note on
 * stderr names it, unless `--quiet`. Protobuf modules use their `buf.yaml` either way.
 */
const noteDefaults = async (settings: LintSettings, io: CliIO, files: readonly string[]): Promise<void> => {
  const documents = settings.stdin || files.some((file) => !PROTO.test(file));
  if (documents && !settings.quiet) await io.stderr(BUILTIN_NOTE);
};

const verboseLine = async (settings: LintSettings, io: CliIO, target: string): Promise<void> => {
  if (settings.verbose) await io.stdout(`Linting ${target}\n`);
};

/**
 * Lints the targets in order (the protobuf modules of every `.proto` target together, at the first one's place),
 * through `lintFiles`: cache hits first, the rest in worker threads when there are enough; results in target order.
 */
const lintFiles = async (
  linter: Linter,
  files: readonly string[],
  settings: LintSettings,
  io: CliIO,
): Promise<Linted> => {
  const proto = files.filter((file) => PROTO.test(file));
  const targets = files.filter((file) => !PROTO.test(file) || file === proto[0]);
  const each = linter.lintFiles(targets.map((file) => (PROTO.test(file) ? { proto } : file)));
  const groups: Group[] = [];
  let index = 0;
  let started = performance.now();
  await verboseLine(settings, io, itemAt(targets, index));
  for await (const found of each) {
    groups.push({ target: itemAt(targets, index), results: found, elapsed: performance.now() - started });
    started = performance.now();
    const next = targets[++index];
    if (next !== undefined) await verboseLine(settings, io, next);
  }
  return { groups, texts: new Map() };
};

const lintStdin = async (linter: Linter, settings: LintSettings, io: CliIO): Promise<Linted> => {
  const source = settings.stdinFilepath ?? '<STDIN>';
  await verboseLine(settings, io, source);
  const started = performance.now();
  const text = await io.readStdin(settings.encoding);
  const results = await linter.lint({ text, source });
  const sources = [source, ...results.map((result) => result.source)].filter((name) => name !== undefined);
  const texts = new Map(sources.map((name) => [name, text]));
  return { groups: [{ target: source, results, elapsed: performance.now() - started }], texts };
};

/** What the reporters need besides the results: the configuration file, the suppressed count, the rules. */
const outcomeOf = async (linter: Linter, linted: Linted): Promise<Outcome> => ({
  ...linted,
  results: linted.groups.flatMap((group) => group.results),
  rules: linter.rules(),
  version: VERSION,
  config: (await linter.ruleset())?.source,
  ignored: (await linter.suppressions()).suppressed,
});

/** The ignore-file options: `--ignore-file`, and none applied for `--generate-ignore-file`. */
const ignoreOptions = (settings: LintSettings): { applyIgnoreFiles?: boolean; ignoreFiles?: readonly string[] } => ({
  ...(settings.generateIgnoreFile ? { applyIgnoreFiles: false } : {}),
  ...(settings.ignoreFiles === undefined ? {} : { ignoreFiles: settings.ignoreFiles }),
});

/** Lints the targets; undefined for `--generate-ignore-file`, which writes the results instead of reporting them. */
const lintAll = async (settings: LintSettings, io: CliIO): Promise<Outcome | undefined> => {
  if (settings.resolver !== undefined) await refuseResolver(settings.resolver, io.cwd);
  const cache = resultCacheBase(settings, io.env, io.cwd);
  const linter = createLinter({
    ...(settings.ruleset === undefined ? {} : { ruleset: settings.ruleset }),
    cwd: io.cwd,
    ignoreUnknownFormat: settings.ignoreUnknownFormat,
    encoding: settings.encoding,
    ...(settings.ignoreReferences ? { references: 'ignore' as const } : {}),
    ...(cache === undefined ? {} : { cache }),
    workers: settings.workers,
    compat: settings.compat,
    ...(settings.engine === 'auto' ? {} : { engine: settings.engine }),
    ...ignoreOptions(settings),
  });
  const hasRuleset = await loadBase(linter, settings, io);
  await noteIgnoreFiles(linter, settings, io);
  const files = await targetsOf(settings, io);
  if (settings.generateIgnoreFile) {
    await generateIgnoreFile(linter, files, settings, io);
    return undefined;
  }
  if (!hasRuleset) await noteDefaults(settings, io, files);
  const linted = settings.stdin ? await lintStdin(linter, settings, io) : await lintFiles(linter, files, settings, io);
  await noteUnusedSuppressions(linter, settings, io);
  if (!hasRuleset) await noteDefaultCompat(linter, settings.compat, io, settings.quiet);
  return outcomeOf(linter, linted);
};

/** What a host running the command (aspec) learns besides the output: the results of a lint, before they are written. */
export interface RunHooks {
  /** Called once per lint with every document's results, before the formatter writes them. */
  readonly results?: (results: readonly LintResult[]) => void;
}

const lintCommand = async (settings: LintSettings, io: CliIO, hooks: RunHooks): Promise<number> => {
  let outcome: Outcome | undefined;
  try {
    outcome = await lintAll(settings, io);
  } catch (error) {
    return fail(error, settings.verbose, io);
  }
  if (outcome === undefined) return 0;
  hooks.results?.(outcome.results);
  return report(outcome, settings, io);
};

const NO_CONFIGURATION =
  'No configuration file: documents are linted with aspec:recommended, protobuf modules with their buf.yaml\n';

/** `config print`: the configuration of the working directory (or `--ruleset`) as text or JSON. */
const configCommand = async (command: Extract<Command, { kind: 'config' }>, io: CliIO): Promise<number> => {
  try {
    if (command.ruleset !== undefined) await checkRulesetFile(command.ruleset, io.cwd);
    const described = await configReport({
      cwd: io.cwd,
      ...(command.ruleset === undefined ? {} : { ruleset: command.ruleset }),
    });
    await io.stdout(
      described === undefined ? NO_CONFIGURATION : command.json ? configJson(described) : configText(described, io.cwd),
    );
    return 0;
  } catch (error) {
    return fail(error, false, io);
  }
};

/** Runs the command line `argv` (without the node and script arguments) and returns the exit status. */
export const run = async (argv: readonly string[], io: CliIO, hooks: RunHooks = {}): Promise<number> => {
  const command = commandOf(argv, io.stdinIsTTY);
  if (command.kind === 'lint') return lintCommand(command.settings, io, hooks);
  if (command.kind === 'config') return configCommand(command, io);
  if (command.kind === 'explain') return (await import('./explain.ts')).runExplain(command, io);
  if (command.kind === 'migrate') return (await import('./migrate.ts')).migrateCommand(command, io);
  if (command.kind === 'convert') return (await import('./convert.ts')).convertCommand(command, io);
  if (command.kind === 'usage') {
    await io.stderr(command.message === '' ? `${command.help}\n` : `${command.help}\n\n${command.message}\n`);
    return EXIT_ERROR;
  }
  await io.stdout(`${command.kind === 'help' ? command.text : VERSION}\n`);
  return 0;
};
