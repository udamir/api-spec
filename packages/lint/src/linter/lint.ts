// `lint` and `createLinter`: read the input, bundle each unit (multi-file APIs always become one document first,
// design 02 §2.3), choose its ruleset, lint it with the engine and map results back to the files they are written in.
// With a cache directory, the results of JSON and YAML documents read from files go through the result cache.

import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import type { ParsedDocument, ReadFile, Ruleset } from "../core/index.ts"
import { parseDocument } from "../parse/index.ts"
import { lint as lintBundle, type LintOptions as EngineOptions, type LintStats } from "../engine/index.ts"
import type { LoadedRuleset } from "../config/index.ts"
import { bundle, type BundleOptions } from "../resolve/index.ts"
import { ruleInfos } from "./builtin.ts"
import { lintMany } from "./files.ts"
import { environmentKey, optionsKey, rulesetFingerprint, sha256 } from "./fingerprint.ts"
import { loadIgnores, newStats, writeIgnoreFile, type Ignores } from "./ignore.ts"
import { cachedPath, inputPath, readInput, unitOf, type Unit } from "./input.ts"
import { ResultStore, resultsDirectory, type CacheKeys, type Probe, type Run } from "./result-cache.ts"
import { withPointers } from "./results.ts"
import { unlessTooDeep } from "./too-deep.ts"
import { discoverChoice, loadChoice, rulesetFor, toolsOf, type Choice, type Selection } from "./select.ts"
import { ownProtoFiles, throwIfAborted, toolInput, unsuppressed } from "./tool-runs.ts"
import type { PreparedTools, ToolConfig, ToolResult } from "../vendors/index.ts"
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
  parse: (text, uri) => parseDocument(text, uri),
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

/** The external tools module, loaded only when a configuration names a tool. */
const toolsModule = () => import("../vendors/index.ts")

/** True for a ruleset with at least one rule. */
const hasRules = (ruleset: Ruleset): boolean => Object.keys(ruleset.rules).length > 0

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
  #tools: PreparedTools | undefined
  readonly #moduleTools = new Map<string, Promise<PreparedTools>>()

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

  async configFiles(): Promise<readonly string[]> {
    const { given, discovered } = await this.#choices()
    const choice = given ?? discovered
    const own = choice?.kind === "loaded" ? choice.loaded.files : []
    const read = toolsOf(choice).flatMap((tool) => (tool.file === undefined ? [] : [tool.file]))
    return [...new Set([...own, ...read])]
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
    return { ...(await this.#choices()), defaults: this.options.defaults !== false }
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
    await this.#prepareTools(base)
    const ignores = await loadIgnores(options, base)
    this.#ignores = ignores
    return { given, discovered, ignores }
  }

  /** Prepares the tools the configuration runs, with every scoped setting they take. */
  async #prepareTools(base: Choice | undefined): Promise<void> {
    const tools = toolsOf(base)
    if (tools.length === 0) return
    const scoped = base?.kind === "loaded" ? base.loaded.scopedToolSettings : undefined
    this.#tools = await (await toolsModule()).prepareTools(tools, {}, scoped)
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
    const tools = await this.tools()
    const ruleset = await rulesetFingerprint(this.options, given ?? discovered, await tools?.key())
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
    const unit = unitOf(parseDocument(probe.text, probe.file), probe.text)
    const results = await this.#lintUnit(unit, selection, { used: rules, tally, trace })
    const run = withSuppression({ results, rules }, tally, selection.ignores)
    await store.write(probe, trace, run)
    return run
  }

  /** The external tools of the configuration, loaded with it once per linter (each worker loads its own). */
  async tools(): Promise<PreparedTools | undefined> {
    await this.#choices()
    return this.#tools
  }

  /** The configuration's tools for a unit: with the settings of the APIs and overrides its document belongs to. */
  async #ownTools(unit: Unit, choice: Choice | undefined): Promise<PreparedTools[]> {
    const tools = await this.tools()
    if (tools === undefined) return []
    const scoped = choice?.kind === "loaded" ? choice.loaded.toolSettingsFor?.(unit.document.source) : undefined
    return [scoped === undefined ? tools : await tools.withSettings(scoped.key, scoped.settings)]
  }

  /** The tools of a protobuf module: the module configuration file with a lint section, run by its tool. */
  async #protoTools(proto: NonNullable<Unit["proto"]>): Promise<PreparedTools | undefined> {
    const vendors = await toolsModule()
    const file = await vendors.moduleConfigOf(ownProtoFiles(proto))
    if (file === undefined) return undefined
    let found = this.#moduleTools.get(file)
    if (found === undefined) {
      const config: ToolConfig = { tool: vendors.toolOfFile(file), origin: file, file }
      this.#moduleTools.set(file, (found = vendors.prepareTools([config])))
    }
    return found
  }

  /**
   * The tools that lint a unit, in order: the configuration's, then for a protobuf module the tool of its own module
   * configuration, unless the configuration runs that file itself (the module configuration given or imported).
   */
  async #toolsFor(unit: Unit, choice: Choice | undefined): Promise<PreparedTools[]> {
    const own = await this.#ownTools(unit, choice)
    if (unit.proto === undefined) return own
    const module = await this.#protoTools(unit.proto)
    if (module === undefined) return own
    const files = new Set(own.flatMap((item) => item.tools.map((tool) => tool.config.file)))
    return module.tools.some((tool) => files.has(tool.config.file)) ? own : [...own, module]
  }

  async #lintUnit(
    unit: Unit,
    selection: RunSelection,
    context: { used: RuleInfo[]; tally: Tally; trace?: Trace },
  ): Promise<Result[]> {
    const choice = selection.given ?? selection.discovered
    const tools = await this.#toolsFor(unit, choice)
    const native = this.#nativeRuleset(unit, choice, tools)
    // The tools run while the native rules do (a tool in its own process works in parallel); their results follow the
    // native ones, tool by tool in configuration order.
    const running = this.#runTools(unit, tools)
    const results: Result[] =
      native === null ? await this.#traceOnly(unit, context.trace) : await this.#lintNative(unit, selection, context)
    for (const found of await running)
      results.push(...withPointers(unsuppressed(found, unit, selection.ignores, context.tally)))
    return results
  }

  /** Starts the tools on a unit: the results of each tool, in order. */
  #runTools(unit: Unit, tools: readonly PreparedTools[]): Promise<ToolResult[][]> {
    if (tools.length === 0) return Promise.resolve([])
    throwIfAborted(this.options.signal)
    const input = toolInput(unit, this.options.cwd ?? process.cwd(), this.options.ignoreUnknownFormat === true)
    const running = Promise.all(
      tools.map((prepared) =>
        input === undefined
          ? Promise.all(
              prepared.tools.map((tool) =>
                toolErrorOf(tool.tool, unit.document.source, "the document was given parsed; external tools read text"),
              ),
            )
          : prepared.lint(input),
      ),
    )
    // a tool's failure is thrown by the caller's await; until then it must not count as unhandled (the runners report
    // their own failures as results, so this only guards against a broken runner)
    /* v8 ignore next */
    running.catch(() => undefined)
    return running
  }

  /** The ruleset the native engine lints a unit with: undefined for the usual choice (`rulesetFor`), null for none. */
  #nativeRuleset(unit: Unit, choice: Choice | undefined, tools: readonly PreparedTools[]): undefined | null {
    if (unit.proto !== undefined) return protoNative(choice, tools)
    if (choice?.kind === "tools") return null
    if (choice?.kind === "loaded" && toolsOf(choice).length > 0 && !hasRules(choice.loaded.ruleset)) return null
    return undefined
  }

  /** Reads what a unit references for the cache trace when no native rule lints it. */
  async #traceOnly(unit: Unit, trace: Trace | undefined): Promise<Result[]> {
    if (trace !== undefined && unit.proto === undefined && !("graphql" in unit.document)) {
      const bundled = await bundle(unit.document, bundleOptions(this.options, trace))
      for (const id of bundled.missing) trace.set(id, trace.get(id))
    }
    return []
  }

  async #lintNative(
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
    return withPointers(linted)
  }
}

/**
 * The native ruleset of a protobuf module (see `#nativeRuleset`): without configuration the default rules run beside
 * the module's own lint configuration; a configuration whose tool lints the module and that has no native rules runs none.
 */
const protoNative = (choice: Choice | undefined, tools: readonly PreparedTools[]): undefined | null => {
  if (choice === undefined || !tools.some((item) => item.tools.some((tool) => tool.accepts("proto")))) return undefined
  return choice.kind === "loaded" && hasRules(choice.loaded.ruleset) ? undefined : null
}

/** One error result per tool for a unit the tools cannot read. */
const toolErrorOf = async (tool: ToolConfig["tool"], source: string | null, message: string) =>
  (await toolsModule()).toolErrorResult(tool, source, new Error(message))

/** A linter that keeps its ruleset (the given one, or the discovered one) between runs. */
export const createLinter = (options: LintOptions = {}): Linter => {
  return new FileLinter(options)
}

/**
 * Lints a file (JSON or YAML document, GraphQL schema, `.proto` file, protobuf module configuration file, directory of
 * protobuf modules), text or a parsed document: results with their `pointer`, in document order.
 */
export const lint = (input: LintInput, options: LintOptions = {}): Promise<Result[]> =>
  createLinter(options).lint(input)
