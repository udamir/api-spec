// Which ruleset lints a unit: the given one (a file, a built-in name, a compiled ruleset), else the discovered
// configuration (`fast-lint.yaml`, else `.spectral.*` and `redocly.yaml`, merged as layers when both exist, D-55), else
// the built-in ruleset of the document's format. A protobuf module's base is its own `buf.yaml`; a native configuration
// (given or discovered) is applied on top of it, Spectral and Redocly configurations lint JSON and YAML documents only.

import { basename, isAbsolute, resolve } from "node:path"
import { AspecLintError, presetName, type Ruleset } from "@aspec/lint-core"
import {
  findConfigFiles,
  loadBufRulesets,
  loadVendorFiles,
  type BufModuleRuleset,
  type LoadedRuleset,
} from "@aspec/lint-loader"
import { graphapi } from "@aspec/lint-model"
import type { CompatMode } from "@aspec/lint-rulesets"
import {
  asLoaded,
  builtinRuleset,
  defaultRuleset,
  isBuiltinName,
  isLoaded,
  ownImportPaths,
  protoapiFor,
  rulesetsModule,
} from "./builtin.ts"
import { loadRuleset, withCompat } from "./cache.ts"
import type { Unit } from "./input.ts"
import type { LintOptions, RulesetInput } from "./types.ts"

/** A ruleset choice: a loaded ruleset, `aspec:protoapi` (each module's own config), or the modules of a `buf.yaml`. */
export type Choice =
  | { readonly kind: "loaded"; readonly loaded: LoadedRuleset }
  | { readonly kind: "protoapi" }
  | { readonly kind: "buf"; readonly modules: readonly BufModuleRuleset[] }

const PROTOAPI: Choice = { kind: "protoapi" }

const isRemote = (file: string): boolean => /^https?:/i.test(file)

/** A built-in preset's ruleset for GraphAPI documents (`aspec:*` with the GraphQL rules), by the loaded preset. */
const graphapiVariants = new WeakMap<LoadedRuleset, () => Promise<Ruleset>>()

const loadBuiltin = async (name: string, options: LintOptions): Promise<Choice> => {
  const loaded = asLoaded(await builtinRuleset(name, options.compat))
  graphapiVariants.set(loaded, () => builtinRuleset(name, options.compat, "graphapi"))
  return { kind: "loaded", loaded }
}

const loadNamed = async (written: string, options: LintOptions): Promise<Choice> => {
  const name = presetName(written)
  if (name === "aspec:protoapi") return { kind: "protoapi" }
  if (isBuiltinName(name)) return loadBuiltin(name, options)
  const file = isRemote(name) || isAbsolute(name) ? name : resolve(options.cwd ?? process.cwd(), name)
  if (basename(file) === "buf.yaml") {
    const io = options.loader?.io
    return { kind: "buf", modules: await loadBufRulesets(file, io === undefined ? {} : { io }) }
  }
  return { kind: "loaded", loaded: await loadRuleset(file, options.loader, options.compat) }
}

/** Loads the given ruleset. */
export const loadChoice = (input: RulesetInput, options: LintOptions): Promise<Choice> => {
  if (typeof input === "string") return loadNamed(input, options)
  return Promise.resolve({ kind: "loaded", loaded: isLoaded(input) ? input : asLoaded(input) })
}

/** The configuration files of `cwd`, loaded (vendor files found together merged); undefined when there is none. */
export const discoverChoice = async (options: LintOptions): Promise<Choice | undefined> => {
  const { native, vendors } = await findConfigFiles(options.cwd ?? process.cwd())
  const [first] = vendors
  const single = native ?? (vendors.length === 1 ? first : undefined)
  if (single !== undefined) return loadNamed(single, options)
  if (first === undefined) return undefined
  const loader = await withCompat(options.loader ?? {}, options.compat ?? "auto")
  return { kind: "loaded", loaded: await loadVendorFiles(vendors, loader) }
}

const bufRuleset = async (modules: readonly BufModuleRuleset[], unit: Unit): Promise<Ruleset> => {
  const files = unit.proto === undefined ? undefined : ownImportPaths(unit.proto)
  const [first] = modules
  if (first !== undefined) return first.rulesetFor(files)
  return (await rulesetsModule()).protoapiRulesetFor(undefined, files === undefined ? {} : { files })
}

export interface Selection {
  /** The given ruleset (every unit). */
  readonly given: Choice | undefined
  /** The discovered ruleset (JSON and YAML units without a given ruleset). */
  readonly discovered: Choice | undefined
  readonly defaults: boolean
  /** The compat mode of the built-in rulesets (D-66). */
  readonly compat?: CompatMode
}

const fromChoice = async (choice: Choice, unit: Unit, referenced: readonly string[]): Promise<Ruleset> => {
  if (choice.kind === "loaded") return choice.loaded.forSource(unit.document.source, referenced)
  if (choice.kind === "buf") return bufRuleset(choice.modules, unit)
  return unit.proto === undefined ? builtinRuleset("aspec:protoapi") : protoapiFor(unit.proto)
}

/** A protobuf module's ruleset: its `buf.yaml` with a native configuration on top, else the given ruleset as before. */
const protoRuleset = async (selection: Selection, unit: Unit, proto: NonNullable<Unit["proto"]>): Promise<Ruleset> => {
  const choice = selection.given ?? selection.discovered
  const forProto = choice?.kind === "loaded" ? choice.loaded.forProto?.bind(choice.loaded) : undefined
  if (forProto !== undefined) return forProto(await protoapiFor(proto), unit.document.source)
  return fromChoice(selection.given ?? PROTOAPI, unit, [])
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
  if (choice !== undefined) return fromChoice(choice, unit, referenced)
  if (selection.defaults) return defaultRuleset(unit.document.data, selection.compat)
  throw new AspecLintError("ruleset-not-found", "No ruleset has been found")
}

/** The ruleset of a GraphAPI document: a built-in preset's GraphAPI variant, else the choice's ruleset. */
const graphapiRuleset = async (selection: Selection, unit: Unit, referenced: readonly string[]): Promise<Ruleset> => {
  const choice = selection.given ?? selection.discovered
  const variant = choice?.kind === "loaded" ? graphapiVariants.get(choice.loaded) : undefined
  return forGraphapi(variant === undefined ? await choose(selection, unit, referenced) : await variant())
}

/** The ruleset of one unit; `referenced` are the other documents its bundle read (location overrides need them). */
export const rulesetFor = async (selection: Selection, unit: Unit, referenced: readonly string[]): Promise<Ruleset> => {
  if (unit.proto !== undefined) return protoRuleset(selection, unit, unit.proto)
  if (graphapi(unit.document.data, unit.document.source)) return graphapiRuleset(selection, unit, referenced)
  return choose(selection, unit, referenced)
}
