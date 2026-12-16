// The ignore files of a linter: which ones are read (`ignoreFiles`, else those the configuration names, else
// `.aspec-lint-ignore.yaml` next to the configuration file or in the working directory), their entries as exact
// suppressions, what the entries suppressed across runs (this thread's, cached ones and workers'), the entries that
// suppressed nothing, and the generation of an ignore file from results.

import { readFile, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import type { ExactSuppression } from "../core/index.ts"
import { IGNORE_FILE, ignoreFileText, loadIgnoreFile, type IgnoreEntry, type IgnoreFile } from "../config/index.ts"
import type { LintStats } from "../engine/index.ts"
import { toolsOf, type Choice } from "./select.ts"
import type { GeneratedIgnoreFile, LintedResults, LintOptions, Result, SuppressionReport } from "./types.ts"

/** What one run used of the ignore files: the keys of the entries that suppressed results, and how many results. */
export interface RunSuppression {
  readonly used: readonly string[]
  readonly suppressed: number
}

const isRemote = (file: string): boolean => /^https?:/i.test(file)

/** The configuration file of a choice that the ignore file is found next to; undefined for none or a remote one. */
const configFileOf = (choice: Choice | undefined): string | undefined => {
  const file = choice?.kind === "loaded" ? choice.loaded.source : toolsOf(choice).find((tool) => tool.file)?.file
  return file === null || file === undefined || isRemote(file) ? undefined : file
}

/**
 * The ignore files to read: `options.ignoreFiles` (relative to `cwd`), else the configuration's `ignoreFiles`, else
 * `.aspec-lint-ignore.yaml` next to the configuration file, else (unless `discover` is false) the one in `cwd`.
 */
export const ignoreFilePaths = (options: LintOptions, choice: Choice | undefined): string[] => {
  const cwd = options.cwd ?? process.cwd()
  if (options.ignoreFiles !== undefined) return options.ignoreFiles.map((file) => resolve(cwd, file))
  if (choice?.kind === "loaded" && choice.loaded.ignoreFiles !== undefined) return [...choice.loaded.ignoreFiles]
  const config = configFileOf(choice)
  if (config !== undefined) return [join(dirname(config), IGNORE_FILE)]
  return options.discover === false ? [] : [join(cwd, IGNORE_FILE)]
}

/** Counters of an engine run, for the suppressions it reports. */
export const newStats = (): LintStats => ({ visited: 0, replayed: 0, calls: 0, memoHits: 0, resolved: false })

/** The ignore files of a linter and what their entries suppressed so far. */
export class Ignores {
  /** The ignore files looked for, in order (the first is where a generated file is written). */
  readonly paths: readonly string[]
  /** The ignore files read (those that exist). */
  readonly files: readonly IgnoreFile[]
  /** The suppressions the runs apply: none when the files are read but not applied. */
  readonly suppressions: readonly ExactSuppression[]
  /** The part of the result cache key the entries make: results depend on them. */
  readonly key: string
  readonly #entries = new Map<string, IgnoreEntry>()
  readonly #keys = new Map<ExactSuppression, string>()
  readonly #used = new Set<string>()
  readonly #linted = new Set<string>()
  #suppressed = 0

  constructor(paths: readonly string[], files: readonly IgnoreFile[], apply: boolean) {
    this.paths = paths
    this.files = files
    for (const file of files)
      for (const entry of file.entries) {
        const key = JSON.stringify([entry.ignoreFile, entry.source, entry.rule, entry.suppression.path.map(String)])
        if (this.#entries.has(key)) continue
        this.#entries.set(key, entry)
        this.#keys.set(entry.suppression, key)
      }
    this.suppressions = apply ? [...this.#keys.keys()] : []
    this.key = apply && this.#entries.size > 0 ? `\0ignore${JSON.stringify([...this.#entries.keys()])}` : ""
  }

  /** Adds what an engine run's suppressions removed (`stats`) to a run's tally. */
  collect(stats: LintStats, into: { used: Set<string>; suppressed: number }): void {
    for (const suppression of stats.usedSuppressions ?? []) {
      const key = this.#keys.get(suppression)
      if (key !== undefined) into.used.add(key)
    }
    into.suppressed += stats.suppressed ?? 0
  }

  /**
   * Records a finished run of an entry document: the document and the files of its results count as linted, the
   * entries it used as used.
   */
  account(document: string | undefined, results: readonly Result[], suppression: RunSuppression | undefined): void {
    if (document !== undefined) this.#linted.add(document)
    for (const result of results) if (result.source !== undefined) this.#linted.add(result.source)
    if (suppression === undefined) return
    for (const key of suppression.used) this.#used.add(key)
    this.#suppressed += suppression.suppressed
  }

  /** What the ignore files did so far. */
  report(): SuppressionReport {
    const unused = [...this.#entries]
      .filter(([key, entry]) => !this.#used.has(key) && this.#linted.has(entry.source))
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

/** Reads the ignore files of a linter with these options and this configuration choice. */
export const loadIgnores = async (options: LintOptions, choice: Choice | undefined): Promise<Ignores> => {
  const paths = ignoreFilePaths(options, choice)
  const files: IgnoreFile[] = []
  for (const path of paths) {
    const file = await loadIgnoreFile(path)
    if (file !== undefined) files.push(file)
  }
  return new Ignores(paths, files, options.applyIgnoreFiles !== false)
}

/** The text of `file`; undefined when it does not exist. */
const readPrevious = async (file: string): Promise<string | undefined> => {
  try {
    return await readFile(file, "utf8")
  } catch (error) {
    if (error instanceof Error && Reflect.get(error, "code") === "ENOENT") return undefined
    throw error
  }
}

/**
 * Writes the ignore file (the first path looked for, else `.aspec-lint-ignore.yaml` in `cwd`) with every result of the
 * linted documents that names a file, keeping the entries of other documents.
 */
export const writeIgnoreFile = async (
  ignores: Ignores,
  linted: readonly LintedResults[],
  cwd: string,
): Promise<GeneratedIgnoreFile> => {
  const [file = join(cwd, IGNORE_FILE)] = ignores.paths
  const documents = linted.map(({ document, results }) => ({ document: resolve(cwd, document), problems: results }))
  const { text, problems } = await ignoreFileText(file, await readPrevious(file), documents)
  await writeFile(file, text)
  return { file, problems }
}
