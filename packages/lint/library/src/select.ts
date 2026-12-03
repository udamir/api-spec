// Which ruleset lints a unit: the given one (a file, a built-in name, a compiled ruleset), else for JSON and YAML
// documents the discovered `.spectral.*` file and for protobuf modules their own `buf.yaml`, else the built-in
// ruleset of the document's format.

import { basename, isAbsolute, resolve } from "node:path"
import { FastLintError, type Ruleset } from "@fast-lint/core"
import { findRuleset, loadBufRulesets, type BufModuleRuleset, type LoadedRuleset } from "@fast-lint/loader"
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
import { loadRuleset } from "./cache.ts"
import type { Unit } from "./input.ts"
import type { LintOptions, RulesetInput } from "./types.ts"

/** A ruleset choice: a loaded ruleset, `fast-lint:protoapi` (each module's own config), or the modules of a `buf.yaml`. */
export type Choice =
  | { readonly kind: "loaded"; readonly loaded: LoadedRuleset }
  | { readonly kind: "protoapi" }
  | { readonly kind: "buf"; readonly modules: readonly BufModuleRuleset[] }

const PROTOAPI: Choice = { kind: "protoapi" }

const isRemote = (file: string): boolean => /^https?:/i.test(file)

const loadNamed = async (name: string, options: LintOptions): Promise<Choice> => {
  if (name === "fast-lint:protoapi") return { kind: "protoapi" }
  if (isBuiltinName(name)) return { kind: "loaded", loaded: asLoaded(await builtinRuleset(name)) }
  const file = isRemote(name) || isAbsolute(name) ? name : resolve(options.cwd ?? process.cwd(), name)
  if (basename(file) === "buf.yaml") {
    const io = options.loader?.io
    return { kind: "buf", modules: await loadBufRulesets(file, io === undefined ? {} : { io }) }
  }
  return { kind: "loaded", loaded: await loadRuleset(file, options.loader) }
}

/** Loads the given ruleset. */
export const loadChoice = (input: RulesetInput, options: LintOptions): Promise<Choice> => {
  if (typeof input === "string") return loadNamed(input, options)
  return Promise.resolve({ kind: "loaded", loaded: isLoaded(input) ? input : asLoaded(input) })
}

/** The default ruleset file of `cwd`, loaded; undefined when there is none. */
export const discoverChoice = async (options: LintOptions): Promise<Choice | undefined> => {
  const file = await findRuleset(options.cwd ?? process.cwd())
  return file === undefined ? undefined : loadNamed(file, options)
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
}

const fromChoice = async (choice: Choice, unit: Unit, referenced: readonly string[]): Promise<Ruleset> => {
  if (choice.kind === "loaded") return choice.loaded.forSource(unit.document.source, referenced)
  if (choice.kind === "buf") return bufRuleset(choice.modules, unit)
  return unit.proto === undefined ? builtinRuleset("fast-lint:protoapi") : protoapiFor(unit.proto)
}

/** The ruleset of one unit; `referenced` are the other documents its bundle read (location overrides need them). */
export const rulesetFor = async (selection: Selection, unit: Unit, referenced: readonly string[]): Promise<Ruleset> => {
  const choice = selection.given ?? (unit.proto === undefined ? selection.discovered : PROTOAPI)
  if (choice !== undefined) return fromChoice(choice, unit, referenced)
  if (selection.defaults) return defaultRuleset(unit.document.data)
  throw new FastLintError("ruleset-not-found", "No ruleset has been found")
}
