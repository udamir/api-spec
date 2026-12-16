// Which ruleset lints a unit: the given one (a file, a built-in name, a compiled ruleset), else the discovered
// configuration (`aspec-lint.yaml`, else the tool configuration files found, each run by its own tool with results side
// by side), else the default `aspec:recommended`. Tool configurations and tool presets are not compiled here: the
// choice names them and the external tools read them (a protobuf module's own lint configuration is run by its tool
// beside the native rules, `lint.ts`).
import { access } from "node:fs/promises"
import { isAbsolute, resolve } from "node:path"
import { AspecLintError, errorMessage, type Ruleset } from "../core/index.ts"
import { findConfigFiles, isNativeConfigFile, type LoadedRuleset } from "../config/index.ts"
import { graphapi } from "../model/index.ts"
import { asLoaded, builtinRuleset, defaultRuleset, isBuiltinName } from "./builtin.ts"
import { loadRuleset } from "./cache.ts"
import type { Unit } from "./input.ts"
import type { LintOptions, RulesetInput } from "./types.ts"
import type { ToolConfig } from "../vendors/index.ts"

/** A ruleset choice: a loaded ruleset, or configurations external tools read themselves (no native rules). */
export type Choice =
  | { readonly kind: "loaded"; readonly loaded: LoadedRuleset }
  | { readonly kind: "tools"; readonly tools: readonly ToolConfig[] }

/** The external tools a choice runs: its own, or those of a loaded native configuration. */
export const toolsOf = (choice: Choice | undefined): readonly ToolConfig[] =>
  choice?.kind === "tools" ? choice.tools : choice?.kind === "loaded" ? (choice.loaded.tools ?? []) : []

/** A preset of an external tool given by name, as a choice; undefined for the linter's own presets. */
const toolPreset = async (name: string): Promise<Choice | undefined> => {
  const tool = (await import("../vendors/index.ts")).toolOfPreset(name)
  return tool === undefined
    ? undefined
    : { kind: "tools", tools: [{ tool, origin: name, extends: [{ kind: "preset", name, mode: "recommended" }] }] }
}

/** A configuration file that an external tool reads, as a choice (a remote or missing file is refused here). */
const toolFile = async (file: string): Promise<Choice> => {
  if (isRemote(file))
    throw new AspecLintError("ruleset-not-found", `${file}: remote configurations are not read; pass a local file`)
  await access(file).catch((error: unknown) => {
    throw new AspecLintError("ruleset-not-found", errorMessage(error), { cause: error })
  })
  const { toolOfFile } = await import("../vendors/index.ts")
  return { kind: "tools", tools: [{ tool: toolOfFile(file), origin: file, file }] }
}

const isRemote = (file: string): boolean => /^https?:/i.test(file)

const loadBuiltin = async (name: string): Promise<Choice> => ({
  kind: "loaded",
  loaded: asLoaded(await builtinRuleset(name)),
})

const loadNamed = async (name: string, options: LintOptions): Promise<Choice> => {
  if (isBuiltinName(name)) return (await toolPreset(name)) ?? loadBuiltin(name)
  return loadFile(isRemote(name) || isAbsolute(name) ? name : resolve(options.cwd ?? process.cwd(), name), options)
}

/** A configuration file: a native configuration loaded, any other run by its tool. */
const loadFile = async (file: string, options: LintOptions): Promise<Choice> => {
  if (isRemote(file) || !isNativeConfigFile(file)) return toolFile(file)
  return { kind: "loaded", loaded: await loadRuleset(file, options.loader) }
}

/** Loads the given ruleset. */
export const loadChoice = (input: RulesetInput, options: LintOptions): Promise<Choice> => {
  if (typeof input === "string") return loadNamed(input, options)
  return Promise.resolve({ kind: "loaded", loaded: input })
}

/**
 * The configuration files of `cwd`: the native configuration, else every tool configuration found (each run by its
 * tool, results side by side); undefined when there is none.
 */
export const discoverChoice = async (options: LintOptions): Promise<Choice | undefined> => {
  const { native, vendors } = await findConfigFiles(options.cwd ?? process.cwd())
  if (native !== undefined) return loadNamed(native, options)
  if (vendors.length === 0) return undefined
  const { toolOfFile } = await import("../vendors/index.ts")
  return { kind: "tools", tools: vendors.map((file) => ({ tool: toolOfFile(file), origin: file, file })) }
}

export interface Selection {
  /** The given ruleset (every unit). */
  readonly given: Choice | undefined
  /** The discovered ruleset (JSON and YAML units without a given ruleset). */
  readonly discovered: Choice | undefined
  readonly defaults: boolean
}

/** A protobuf module's ruleset: the configuration's (given or discovered), else the default. */
const protoRuleset = (selection: Selection, unit: Unit): Promise<Ruleset> | Ruleset => {
  const choice = selection.given ?? selection.discovered
  return choice?.kind === "loaded" ? choice.loaded.forSource(unit.document.source) : defaultRuleset()
}

const withGraphapi = new WeakMap<Ruleset, Ruleset>()

/**
 * The ruleset for a GraphAPI document (a GraphQL schema): its rules, with the GraphAPI format registered, so the
 * document is recognized and the rules without formats (declarative rules on canonical kinds, universal native rules)
 * run on its kind tree; the rules of the other formats do not apply.
 */
export const forGraphapi = (ruleset: Ruleset): Ruleset => {
  if (ruleset.formats.includes(graphapi)) return ruleset
  let found = withGraphapi.get(ruleset)
  if (found === undefined) withGraphapi.set(ruleset, (found = { ...ruleset, formats: [...ruleset.formats, graphapi] }))
  return found
}

const choose = async (selection: Selection, unit: Unit, referenced: readonly string[]): Promise<Ruleset> => {
  const choice = selection.given ?? selection.discovered
  if (choice?.kind === "loaded") return choice.loaded.forSource(unit.document.source, referenced)
  if (selection.defaults) return defaultRuleset()
  throw new AspecLintError("ruleset-not-found", "No ruleset has been found")
}

/** The ruleset of one unit; `referenced` are the other documents its bundle read (location overrides need them). */
export const rulesetFor = async (selection: Selection, unit: Unit, referenced: readonly string[]): Promise<Ruleset> => {
  if (unit.proto !== undefined) return protoRuleset(selection, unit)
  if (graphapi(unit.document.data, unit.document.source)) return forGraphapi(await choose(selection, unit, referenced))
  return choose(selection, unit, referenced)
}
