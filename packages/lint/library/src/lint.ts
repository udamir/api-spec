// `lint` and `createLinter`: read the input, bundle each unit (multi-file APIs always become one document first,
// design 02 §2.3), choose its ruleset, lint it with the engine and map results back to the files they are written in.

import { readFile } from "node:fs/promises"
import type { ParsedDocument, Ruleset } from "@fast-lint/core"
import { parseDocument } from "@fast-lint/adapters"
import { lint as lintBundle, type LintOptions as EngineOptions } from "@fast-lint/engine"
import type { LoadedRuleset } from "@fast-lint/loader"
import { bundle, type BundleOptions } from "@fast-lint/resolver"
import { ruleInfos } from "./builtin.ts"
import { readInput, type Unit } from "./input.ts"
import { withPointers } from "./results.ts"
import { discoverChoice, loadChoice, rulesetFor, type Choice, type Selection } from "./select.ts"
import type { Linter, LintInput, LintOptions, Result, RuleInfo } from "./types.ts"

const fetchText = async (uri: string): Promise<string> => {
  const response = await fetch(uri)
  if (!response.ok) throw new Error(`${String(response.status)} ${response.statusText}`)
  return response.text()
}

/** How a unit's references to other files are read: files with the options' encoding, allowed remote hosts. */
const bundleOptions = (options: LintOptions): BundleOptions => ({
  readFile: (uri) => (/^https?:/i.test(uri) ? fetchText(uri) : readFile(uri, options.encoding ?? "utf8")),
  parse: (text, uri) => parseDocument(text, uri, { referenced: true }),
  ...(options.root === undefined ? {} : { root: options.root }),
  ...(options.allowRemote === undefined ? {} : { allowRemote: options.allowRemote }),
  ...(options.references === undefined ? {} : { references: options.references }),
})

/** A protobuf module is one document already: nothing is read. */
export const closedBundle: BundleOptions = {
  readFile: (uri) => Promise.reject(new Error(`No file is read for a protobuf module: '${uri}'`)),
  parse: (_text: string, uri: string): ParsedDocument => {
    throw new Error(`No file is parsed for a protobuf module: '${uri}'`)
  },
}

const engineOptions = (options: LintOptions): EngineOptions => ({
  ...(options.ignoreUnknownFormat === undefined ? {} : { ignoreUnknownFormat: options.ignoreUnknownFormat }),
  ...(options.signal === undefined ? {} : { signal: options.signal }),
})

class FileLinter implements Linter {
  readonly #options: LintOptions
  #base: Promise<{ given: Choice | undefined; discovered: Choice | undefined }> | undefined
  readonly #rules = new Map<string, RuleInfo>()
  readonly #seen = new WeakSet<Ruleset>()

  constructor(options: LintOptions) {
    this.#options = options
  }

  async ruleset(): Promise<LoadedRuleset | undefined> {
    const { given, discovered } = await this.#choices()
    const choice = given ?? discovered
    return choice?.kind === "loaded" ? choice.loaded : undefined
  }

  rules(): readonly RuleInfo[] {
    return [...this.#rules.values()]
  }

  async lint(input: LintInput): Promise<Result[]> {
    const selection = await this.#selection()
    const results: Result[] = []
    for (const unit of await readInput(input, this.#options)) results.push(...(await this.#lintUnit(unit, selection)))
    return results
  }

  #choices(): Promise<{ given: Choice | undefined; discovered: Choice | undefined }> {
    this.#base ??= this.#loadChoices()
    return this.#base
  }

  async #loadChoices(): Promise<{ given: Choice | undefined; discovered: Choice | undefined }> {
    const options = this.#options
    const given = options.ruleset === undefined ? undefined : await loadChoice(options.ruleset, options)
    const discovered = given === undefined && options.discover !== false ? await discoverChoice(options) : undefined
    const base = given ?? discovered
    if (base?.kind === "loaded") this.#remember(base.loaded.ruleset)
    return { given, discovered }
  }

  async #selection(): Promise<Selection> {
    return { ...(await this.#choices()), defaults: this.#options.defaults !== false }
  }

  #remember(ruleset: Ruleset): void {
    if (this.#seen.has(ruleset)) return
    this.#seen.add(ruleset)
    for (const info of ruleInfos(ruleset)) if (!this.#rules.has(info.name)) this.#rules.set(info.name, info)
  }

  async #lintUnit(unit: Unit, selection: Selection): Promise<Result[]> {
    const document = unit.document
    const bundled = await bundle(document, unit.proto === undefined ? bundleOptions(this.#options) : closedBundle)
    const referenced = [...bundled.sources.keys()].filter((source) => source !== document.source)
    const ruleset = await rulesetFor(selection, unit, referenced)
    this.#remember(ruleset)
    return withPointers(await lintBundle(bundled, ruleset, engineOptions(this.#options)))
  }
}

/** A linter that keeps its ruleset (the given one, or the discovered one) between runs. */
export const createLinter = (options: LintOptions = {}): Linter => new FileLinter(options)

/**
 * Lints a file (JSON or YAML document, `.proto` file, `buf.yaml`, directory of protobuf modules), text or a parsed
 * document: results in Spectral's shape plus `pointer`, in document order.
 */
export const lint = (input: LintInput, options: LintOptions = {}): Promise<Result[]> =>
  createLinter(options).lint(input)
