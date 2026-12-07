// `lint` and `createLinter`: read the input, bundle each unit (multi-file APIs always become one document first,
// design 02 §2.3), choose its ruleset, lint it with the engine and map results back to the files they are written in.
// With a cache directory, the results of JSON and YAML documents read from files go through the result cache.

import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import type { LintResult, ParsedDocument, ReadFile, Ruleset } from "@api-spec/lint-core"
import { parseDocument } from "@api-spec/lint-adapters"
import { parseText } from "./inline-ignore.ts"
import { lint as lintBundle, type LintOptions as EngineOptions, type LintStats } from "@api-spec/lint-engine"
import type { LoadedRuleset } from "@api-spec/lint-loader"
import { bundle, type Bundle, type BundleOptions } from "@api-spec/lint-resolver"
import { ruleInfos } from "./builtin.ts"
import { lintMany } from "./files.ts"
import { checkCompat } from "./compat.ts"
import { checkEngine } from "./engine-choice.ts"
import { environmentKey, optionsKey, rulesetFingerprint, sha256 } from "./fingerprint.ts"
import { loadIgnores, newStats, writeIgnoreFile, type Ignores } from "./ignore.ts"
import { cachedPath, inputPath, readInput, unitOf, type Unit } from "./input.ts"
import { ResultStore, resultsDirectory, type CacheKeys, type Probe, type Run } from "./result-cache.ts"
import { withPointers } from "./results.ts"
import { unlessTooDeep } from "./too-deep.ts"
import { discoverChoice, loadChoice, rulesetFor, type Choice, type Selection } from "./select.ts"
import type {
  GeneratedIgnoreFile,
  LintedResults,
  Linter,
  AnyInput,
  LintInput,
  LintOptions,
  Result,
  RuleInfo,
  SuppressionReport,
} from "./types.ts"

const fetchText = async (uri: string): Promise<string> => {
  const response = await fetch(uri)
  if (!response.ok) throw new Error(`${String(response.status)} ${response.statusText}`)
  return response.text()
}

type Trace = Map<string, string | undefined>

/** A reader that records the hash of every text read and every id that could not be read (the cache trace). */
const tracing = (read: ReadFile, trace: Trace | undefined): ReadFile => {
  if (trace === undefined) return read
  return async (uri) => {
    try {
      const text = await read(uri)
      trace.set(uri, sha256(text))
      return text
    } catch (error) {
      trace.set(uri, undefined)
      throw error
    }
  }
}

/** How a unit's references to other files are read: files with the options' encoding, allowed remote hosts. */
const bundleOptions = (options: LintOptions, trace?: Trace): BundleOptions => ({
  readFile: tracing(
    (uri) => (/^https?:/i.test(uri) ? fetchText(uri) : readFile(uri, options.encoding ?? "utf8")),
    trace,
  ),
  parse: (text, uri) => parseDocument(text, uri, { referenced: true }),
  ...(options.root === undefined ? {} : { root: options.root }),
  ...(options.allowRemote === undefined ? {} : { allowRemote: options.allowRemote }),
  ...(options.references === undefined ? {} : { references: options.references }),
})

/**
 * A protobuf module is one document already: nothing is read, and its references (`#/components/...`, never
 * dereferenced, D-24) are not walked.
 */
export const closedBundle: BundleOptions = {
  references: "ignore",
  readFile: (uri) => Promise.reject(new Error(`No file is read for a protobuf module: '${uri}'`)),
  parse: (_text: string, uri: string): ParsedDocument => {
    throw new Error(`No file is parsed for a protobuf module: '${uri}'`)
  },
}

const engineOptions = (
  options: LintOptions,
  ignores: Ignores,
  stats: LintStats,
  sourceDocuments: ReadonlyMap<string, unknown> | undefined,
): EngineOptions => ({
  ...(options.ignoreUnknownFormat === undefined ? {} : { ignoreUnknownFormat: options.ignoreUnknownFormat }),
  ...(options.signal === undefined ? {} : { signal: options.signal }),
  ...(ignores.suppressions.length === 0 ? {} : { suppressions: ignores.suppressions, stats }),
  ...(sourceDocuments === undefined ? {} : { sourceDocuments }),
  ...(options.engine === undefined ? {} : { engine: options.engine }),
})

/** The documents an Arazzo entry's source descriptions name, when the ruleset runs a rule that reads them. */
const sourcesFor = async (
  document: ParsedDocument,
  ruleset: Ruleset,
  options: BundleOptions,
): Promise<ReadonlyMap<string, unknown> | undefined> => {
  const data = document.data
  if (typeof data !== "object" || data === null || !("arazzo" in data) || !("sourceDescriptions" in data))
    return undefined
  const { loadSourceDocuments, readsSources } = await import("./arazzo-sources.ts")
  return readsSources(ruleset) ? loadSourceDocuments(document, options) : undefined
}

interface Choices {
  readonly given: Choice | undefined
  readonly discovered: Choice | undefined
  readonly ignores: Ignores
}

/** The selection of a run with the linter's ignore files. */
type RunSelection = Selection & { readonly ignores: Ignores }

/** What one run's units used of the ignore files. */
interface Tally {
  readonly used: Set<string>
  suppressed: number
}

const withSuppression = (run: Run, tally: Tally, ignores: Ignores): Run =>
  ignores.suppressions.length === 0
    ? run
    : { ...run, suppression: { used: [...tally.used], suppressed: tally.suppressed } }

/** The linter; `run`, `store`, `selection` and `remember` serve `lintFiles` and the workers (`serve.ts`). */
export class FileLinter implements Linter {
  readonly options: LintOptions
  readonly #keys: CacheKeys | undefined
  #base: Promise<Choices> | undefined
  #ignores: Ignores | undefined
  #store: Promise<ResultStore | undefined> | undefined
  readonly #rules = new Map<string, RuleInfo>()
  readonly #infos = new WeakMap<Ruleset, RuleInfo[]>()

  /** `keys`: the cache keys of the main thread (a worker uses them instead of computing its own). */
  constructor(options: LintOptions, keys?: CacheKeys) {
    this.options = options
    this.#keys = keys
  }

  async ruleset(): Promise<LoadedRuleset | undefined> {
    const { given, discovered } = await this.#choices()
    const choice = given ?? discovered
    return choice?.kind === "loaded" ? choice.loaded : undefined
  }

  rules(): readonly RuleInfo[] {
    return [...this.#rules.values()]
  }

  async lint(input: AnyInput): Promise<Result[]> {
    return (await this.run(input)).results
  }

  lintFiles(inputs: readonly AnyInput[]): AsyncGenerator<Result[], void, undefined> {
    return lintMany(this, inputs)
  }

  /** Lints one input; returns its results with the rules of every ruleset that linted it. */
  async run(input: AnyInput): Promise<Run> {
    const run = await unlessTooDeep(this.#run(input), input, this.options)
    this.account(input, run)
    return run
  }

  async suppressions(): Promise<SuppressionReport> {
    return (await this.#choices()).ignores.report()
  }

  async generateIgnoreFile(linted: readonly LintedResults[]): Promise<GeneratedIgnoreFile> {
    const { ignores } = await this.#choices()
    return writeIgnoreFile(ignores, linted, this.options.cwd ?? process.cwd())
  }

  /** Records what a run of `input` (its own, a cached one or a worker's) used of the ignore files. */
  account(input: AnyInput, run: Run): void {
    this.#ignores?.account(inputPath(input, this.options), run.results, run.suppression)
  }

  async #run(input: AnyInput): Promise<Run> {
    const selection = await this.selection()
    const store = await this.store()
    const probe = store === undefined ? undefined : await this.probe(store, input)
    if (store !== undefined && probe !== undefined) return this.#runCached(probe, store, selection)
    const used: RuleInfo[] = []
    const results: Result[] = []
    const tally: Tally = { used: new Set(), suppressed: 0 }
    for (const unit of await readInput(input, this.options))
      for (const result of await this.#lintUnit(unit, selection, { used, tally })) results.push(result)
    return withSuppression({ results, rules: used }, tally, selection.ignores)
  }

  /** Reads a JSON or YAML document named by its path for a cache lookup; undefined for any other input. */
  probe(store: ResultStore, input: AnyInput): Promise<Probe | undefined> {
    const file = cachedPath(input, this.options)
    return file === undefined ? Promise.resolve(undefined) : store.probe(file)
  }

  /** The result cache; undefined without a cache directory or when the ruleset cannot be fingerprinted. */
  store(): Promise<ResultStore | undefined> {
    this.#store ??= this.#openStore()
    return this.#store
  }

  async selection(): Promise<RunSelection> {
    const { compat } = this.options
    return {
      ...(await this.#choices()),
      defaults: this.options.defaults !== false,
      ...(compat === undefined ? {} : { compat }),
    }
  }

  /** Adds the rules a run used to `rules()` (those of a cached run or a worker's included). */
  remember(infos: readonly RuleInfo[]): void {
    for (const info of infos) if (!this.#rules.has(info.name)) this.#rules.set(info.name, info)
  }

  #choices(): Promise<Choices> {
    this.#base ??= this.#loadChoices()
    return this.#base
  }

  async #loadChoices(): Promise<Choices> {
    const options = this.options
    const given = options.ruleset === undefined ? undefined : await loadChoice(options.ruleset, options)
    const discovered = given === undefined && options.discover !== false ? await discoverChoice(options) : undefined
    const base = given ?? discovered
    if (base?.kind === "loaded") this.remember(this.#infosOf(base.loaded.ruleset))
    const ignores = await loadIgnores(options, base)
    this.#ignores = ignores
    return { given, discovered, ignores }
  }

  async #openStore(): Promise<ResultStore | undefined> {
    const options = this.options
    if (options.cache === undefined) return undefined
    const keys = this.#keys ?? (await this.#cacheKeys())
    if (keys === undefined) return undefined
    const directory = resultsDirectory(resolve(options.cwd ?? process.cwd(), options.cache))
    return new ResultStore(directory, keys, options.encoding ?? "utf8")
  }

  async #cacheKeys(): Promise<CacheKeys | undefined> {
    const { given, discovered, ignores } = await this.#choices()
    const ruleset = await rulesetFingerprint(this.options, given ?? discovered)
    return ruleset === undefined
      ? undefined
      : { environment: environmentKey(), ruleset, options: `${optionsKey(this.options)}${ignores.key}` }
  }

  #infosOf(ruleset: Ruleset): RuleInfo[] {
    const known = this.#infos.get(ruleset)
    if (known !== undefined) return known
    const infos = ruleInfos(ruleset)
    this.#infos.set(ruleset, infos)
    return infos
  }

  async #runCached(probe: Probe, store: ResultStore, selection: RunSelection): Promise<Run> {
    const hit = await store.read(probe)
    if (hit !== undefined) {
      this.remember(hit.rules)
      return hit
    }
    const trace: Trace = new Map()
    const rules: RuleInfo[] = []
    const tally: Tally = { used: new Set(), suppressed: 0 }
    const unit = unitOf(parseText(probe.text, probe.file))
    const results = await this.#lintUnit(unit, selection, { used: rules, tally, trace })
    const run = withSuppression({ results, rules }, tally, selection.ignores)
    await store.write(probe, trace, run)
    return run
  }

  async #lintUnit(
    unit: Unit,
    selection: RunSelection,
    { used, tally, trace }: { used: RuleInfo[]; tally: Tally; trace?: Trace },
  ): Promise<Result[]> {
    const document = unit.document
    // a protobuf module and a GraphQL schema read no other file
    const reading =
      unit.proto === undefined && !("graphql" in document) ? bundleOptions(this.options, trace) : closedBundle
    const bundled = await bundle(document, reading)
    if (trace !== undefined) for (const id of bundled.missing) trace.set(id, trace.get(id))
    const referenced = [...bundled.sources.keys()].filter((source) => source !== document.source)
    const ruleset = await rulesetFor(selection, unit, referenced)
    const infos = this.#infosOf(ruleset)
    this.remember(infos)
    used.push(...infos)
    const stats = newStats()
    const sources = await sourcesFor(document, ruleset, reading)
    const linted = await lintBundle(bundled, ruleset, engineOptions(this.options, selection.ignores, stats, sources))
    selection.ignores.collect(stats, tally)
    const results = ruleset.diagnostics === "redocly" ? await redoclySkips(linted, bundled) : linted
    return withPointers(results)
  }
}

/** Under a Redocly configuration, the results of rules Redocly does not run on nodes `struct` rejects (D-108). */
const redoclySkips = async (results: readonly LintResult[], bundled: Bundle): Promise<readonly LintResult[]> => {
  const entry = bundled.entry.source
  if (entry === null || !results.some((result) => result.code === "struct")) return results
  const { withoutSkipped } = await import("./redocly-skip.ts")
  return withoutSkipped({ results, entry, read: (source) => bundled.sources.get(source)?.data })
}

/** A linter that keeps its ruleset (the given one, or the discovered one) between runs. */
export const createLinter = (options: LintOptions = {}): Linter => {
  checkCompat(options.compat)
  checkEngine(options.engine)
  return new FileLinter(options)
}

/**
 * Lints a file (JSON or YAML document, `.proto` file, `buf.yaml`, directory of protobuf modules), text or a parsed
 * document: results in Spectral's shape plus `pointer`, in document order.
 */
export const lint = (input: LintInput, options: LintOptions = {}): Promise<Result[]> =>
  createLinter(options).lint(input)
