// The ignore files of a linter (design 13 F8, 14 §14.5): found as Redocly CLI 2.87.0 finds `.redocly.lint-ignore.yaml`
// (next to the configuration's `redocly.yaml`, else in the working directory), read into exact-pointer suppressions
// with alias-aware rule names, applied by the engine, and accounted per run so the entries that suppressed nothing can
// be reported. Generation writes Redocly's format (`--generate-ignore-file`).

import { createHash } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import type { ExactSuppression } from "@aspec/lint-core"
import type { LintStats } from "@aspec/lint-engine"
import {
  ignoreFileText,
  isRedoclyConfigFile,
  loadIgnoreFile,
  REDOCLY_IGNORE_FILE,
  type IgnoreEntry,
  type IgnoreFile,
  type LoadedRuleset,
} from "@aspec/lint-loader"
import type { Choice } from "./select.ts"
import type { GeneratedIgnoreFile, LintedResults, LintOptions, Result, SuppressionReport } from "./types.ts"

/** What one run's lint used of the ignore files: the ids of the entries that suppressed a result, and the count. */
export interface RunSuppression {
  readonly used: readonly string[]
  readonly suppressed: number
}

const isRemote = (file: string): boolean => /^https?:/i.test(file)

/**
 * The ignore files of a run: `ignoreFiles` when given; else those the configuration names (`fast-lint.yaml`
 * `ignoreFiles`); else the one next to every local `redocly.yaml` the configuration was built from (the given or
 * discovered file, or one `fast-lint.yaml` imports); else, unless discovery is off, the one in `cwd` (Redocly without a
 * configuration file).
 */
export const ignoreFilePaths = (options: LintOptions, choice: Choice | undefined): string[] => {
  const cwd = options.cwd ?? process.cwd()
  if (options.ignoreFiles !== undefined) return options.ignoreFiles.map((file) => resolve(cwd, file))
  const loaded: Pick<LoadedRuleset, "files" | "ignoreFiles"> = choice?.kind === "loaded" ? choice.loaded : { files: [] }
  if (loaded.ignoreFiles !== undefined) return [...loaded.ignoreFiles]
  const configs = loaded.files.filter((file) => !isRemote(file) && isRedoclyConfigFile(file))
  if (configs.length > 0) return [...new Set(configs.map((file) => join(dirname(file), REDOCLY_IGNORE_FILE)))]
  return options.discover === false ? [] : [join(cwd, REDOCLY_IGNORE_FILE)]
}

/** An entry's identity: its file, path and rule names (two entries the same suppression are one). */
const idOf = ({ source, path, rules }: ExactSuppression): string => JSON.stringify([source, path.map(String), rules])

/** Fresh counters for one engine run. */
export const newStats = (): LintStats => ({
  visited: 0,
  replayed: 0,
  calls: 0,
  memoHits: 0,
  modelNodes: 0,
  resolved: false,
})

/** The ignore files read for a linter and what its runs used of them. */
export class Ignores {
  /** The paths looked at; the first is where a generated file goes. */
  readonly paths: readonly string[]
  /** The files that exist. */
  readonly files: readonly IgnoreFile[]
  /** The suppressions the engine applies (none when `applyIgnoreFiles` is false). */
  readonly suppressions: readonly ExactSuppression[]
  /** The part of the result cache key: the entries applied, with the names their rule ids map to. */
  readonly key: string
  readonly #entries = new Map<string, IgnoreEntry>()
  readonly #used = new Set<string>()
  readonly #linted = new Set<string>()
  #suppressed = 0

  constructor(paths: readonly string[], files: readonly IgnoreFile[], apply: boolean) {
    this.paths = paths
    this.files = files
    for (const entry of files.flatMap((file) => file.entries)) {
      const id = idOf(entry.suppression)
      if (!this.#entries.has(id)) this.#entries.set(id, entry)
    }
    this.suppressions = apply ? files.flatMap((file) => file.entries.map((entry) => entry.suppression)) : []
    const applied = [...this.#entries.values()].map((entry) => [entry.source, entry.pointer, entry.suppression.rules])
    this.key = this.suppressions.length === 0 ? "" : createHash("sha256").update(JSON.stringify(applied)).digest("hex")
  }

  /** What an engine run with `stats` used, merged into `into` (one run of an input can lint several units). */
  collect(stats: LintStats, into: { used: Set<string>; suppressed: number }): void {
    for (const entry of stats.usedSuppressions ?? []) into.used.add(idOf(entry))
    into.suppressed += stats.suppressed ?? 0
  }

  /** Records a run of `document` (its own, a cached one or a worker's): its results' files count as linted. */
  account(document: string | undefined, results: readonly Result[], suppression: RunSuppression | undefined): void {
    if (document !== undefined) this.#linted.add(document)
    for (const result of results) if (result.source !== undefined) this.#linted.add(result.source)
    if (suppression === undefined) return
    this.#suppressed += suppression.suppressed
    for (const id of suppression.used) this.#used.add(id)
  }

  /** The report so far: entries of linted files that suppressed nothing, in file order. */
  report(): SuppressionReport {
    const entries = [...this.#entries.entries()]
    const linted = new Set([
      ...this.#linted,
      ...entries.filter(([id]) => this.#used.has(id)).map(([, entry]) => entry.source),
    ])
    const unused = entries
      .filter(([id, entry]) => !this.#used.has(id) && linted.has(entry.source))
      .map(([, { ignoreFile, file, source, rule, pointer }]) => ({ ignoreFile, file, source, rule, pointer }))
    return {
      files: this.files.map((file) => file.file),
      entries: this.#entries.size,
      suppressed: this.#suppressed,
      unused,
      notes: this.files.flatMap((file) => file.notes.map((note) => `${file.file}: ${note}`)),
    }
  }
}

/** Reads the ignore files of a linter. */
export const loadIgnores = async (options: LintOptions, choice: Choice | undefined): Promise<Ignores> => {
  const paths = ignoreFilePaths(options, choice)
  const files: IgnoreFile[] = []
  for (const path of paths) {
    const file = await loadIgnoreFile(path)
    if (file !== undefined) files.push(file)
  }
  return new Ignores(paths, files, options.applyIgnoreFiles !== false)
}

const readPrevious = async (file: string): Promise<string | undefined> => {
  try {
    return await readFile(file, "utf8")
  } catch {
    return undefined
  }
}

/**
 * Writes Redocly's `--generate-ignore-file` result to the first ignore file path: the file's entries with those of
 * every linted document replaced by its results (at their file, result code and pointer).
 */
export const writeIgnoreFile = async (
  ignores: Ignores,
  linted: readonly LintedResults[],
  cwd: string,
): Promise<GeneratedIgnoreFile> => {
  const [file = join(cwd, REDOCLY_IGNORE_FILE)] = ignores.paths
  const documents = linted.map(({ document, results }) => ({ document: resolve(cwd, document), problems: results }))
  const { text, problems } = await ignoreFileText(file, await readPrevious(file), documents)
  await writeFile(file, text)
  return { file, problems }
}
