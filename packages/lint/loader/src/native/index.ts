// The native configuration front end (design 04 §4.2, §4.4): `aspec-lint.yaml` with declarative rules, the rule files,
// built-in rulesets and Spectral rulesets it extends, severity settings, API scoping, top-level `formats` and
// `parserOptions`, compiled to the IR of `@api-spec/lint-core`. A configuration that names catalog rules its IR does not
// have, or imports vendor files (`import:`), is merged with them as layers (design 14 §14.5, `./layered.ts`, loaded on
// first use). Loaded through `import()` by `loadRuleset`, so Spectral rulesets never load it.

import { dirname, resolve } from "node:path"
import type { ParserOptions, Rule, Ruleset } from "@api-spec/lint-core"
import { errorMessage, toSeverity } from "@api-spec/lint-core"
import type { Catalog, CompatMode, ImplementationProvider } from "@api-spec/lint-rulesets"
import type { LoadedRuleset } from "../definition/compile.ts"
import type { CatalogSetting } from "../layers/ir.ts"
import type { RulesetValidationError } from "../errors.ts"
import type { LoaderIO } from "../io.ts"
import { allSettings, scopesOf, settingsFor, type Scopes } from "./apis.ts"
import { applySettings, extendBuiltins, formatsOf, setsPresetOptions } from "./build.ts"
import { collect, errorAt, type Collected, type Operation } from "./collect.ts"
import { loadRuleModules } from "./modules.ts"
import type { ConfigFile } from "./files.ts"
import { withNativePresets } from "./presets.ts"
import { protoRuleset } from "./proto.ts"

export interface NativeLoadOptions {
  readonly io: LoaderIO
  /** The built-in rulesets `extends` can name. */
  readonly builtins: () => Promise<Readonly<Record<string, Ruleset>>>
  /** Spectral rulesets `extends` names by path, loaded with Spectral's semantics. */
  readonly loadSpectral: (file: string) => Promise<LoadedRuleset>
  /** The rule catalog (loaded only when the configuration names catalog rules or imports vendor files). */
  readonly catalog: () => Promise<Catalog>
  /** Hosts remote Redocly configurations may be read from (`import:`). */
  readonly allowRemote?: boolean | readonly string[]
  /** Native rule implementations for catalog cells (C4; loaded only when the configuration is merged with layers). */
  readonly implementations: () => Promise<readonly ImplementationProvider[]>
  /** `--compat` for the merged cells. */
  readonly compat?: CompatMode | undefined
}

const throwIfAny = (errors: readonly RulesetValidationError[], file: string): void => {
  if (errors.length > 0) throw new AggregateError(errors, `Invalid aspec lint configuration ${file}`)
}

/** What a layer needs of the configuration for one document. */
export interface NativeParts {
  readonly key: string
  /** The IR with the document's settings applied. */
  readonly ruleset: Ruleset
  /** Names the configuration file itself (and its matching scopes) sets. */
  readonly explicit: ReadonlySet<string>
  /** Settings naming catalog rules the IR does not have, in order. */
  readonly settings: readonly CatalogSetting[]
}

export class NativeRuleset implements LoadedRuleset {
  readonly source: string
  readonly files: readonly string[]
  readonly hasOverrides: boolean
  readonly ruleset: Ruleset
  /** The file writes `parserOptions` (else, merged as a layer, the parser options of its imports apply). */
  readonly ownParserOptions: boolean
  readonly ignoreFiles?: readonly string[]
  readonly #scopes: Scopes
  readonly #root: readonly Operation[]
  readonly #protoNames: ((name: string) => readonly string[]) | undefined
  readonly #bySettings = new Map<string, Ruleset>()

  /** `protoNames`: the protobuf rule names a catalog id or alias names (given when the catalog is loaded). */
  constructor(
    collected: Collected,
    ruleset: Ruleset,
    scopes: Scopes,
    protoNames?: (name: string) => readonly string[],
  ) {
    this.source = collected.root.file
    this.files = collected.files
    this.ruleset = ruleset
    this.#scopes = scopes
    this.#root = collected.operations
    this.#protoNames = protoNames
    this.hasOverrides = allSettings(scopes).length > 0
    this.ownParserOptions = collected.root.data["parserOptions"] !== undefined
    const ignoreFiles = ignoreFilesOf(collected.root)
    if (ignoreFiles !== undefined) this.ignoreFiles = ignoreFiles
  }

  /** The ruleset with the settings of the APIs and overrides the document belongs to. */
  forSource(source: string | null): Ruleset {
    if (source === null || !this.hasOverrides) return this.ruleset
    const { key, settings } = settingsFor(this.#scopes, this.source, source)
    if (settings.length === 0) return this.ruleset
    let ruleset = this.#bySettings.get(key)
    if (ruleset === undefined) {
      ruleset = withSettings(this.ruleset, settings)
      this.#bySettings.set(key, ruleset)
    }
    return ruleset
  }

  /** The parts a layer of this configuration needs for a document. */
  parts(source: string | null): NativeParts {
    const scoped = source === null || !this.hasOverrides ? undefined : settingsFor(this.#scopes, this.source, source)
    const own = this.#root.filter((operation) => operation.place.context.source === this.source)
    const operations = [...this.#root, ...(scoped?.settings ?? [])]
    const ruleset = this.forSource(source)
    return {
      key: scoped?.key ?? "",
      ruleset,
      explicit: new Set([...own, ...(scoped?.settings ?? [])].map((operation) => operation.name)),
      settings: operations.flatMap((operation) =>
        operation.kind === "set" && isCatalogSetting(ruleset, operation)
          ? [{ id: operation.name, value: operation.value, options: operation.options }]
          : [],
      ),
    }
  }

  /** A protobuf module's ruleset (its `buf.yaml` layer, `base`) with this configuration's rules and settings on top. */
  forProto(base: Ruleset, source: string | null): Ruleset {
    const own = this.forSource(source)
    return protoRuleset({ base, own, operations: this.operationsFor(source), protoNames: this.#protoNames })
  }

  /** Every setting that applies to a document, in order. */
  operationsFor(source: string | null): readonly Operation[] {
    if (source === null || !this.hasOverrides) return this.#root
    return [...this.#root, ...settingsFor(this.#scopes, this.source, source).settings]
  }
}

/**
 * A setting the catalog compiles: one naming no rule of the IR, or giving options to a catalog rule an extended preset
 * has (`applySettings` leaves both to the layers).
 */
const isCatalogSetting = (ruleset: Ruleset, operation: Operation & { readonly kind: "set" }): boolean =>
  !Object.hasOwn(ruleset.rules, operation.name) || setsPresetOptions(ruleset.rules, operation)

/** The `ignoreFiles` of a configuration (validated by the schema), relative to its directory. */
export const ignoreFilesOf = (root: ConfigFile): readonly string[] | undefined => {
  const list = root.data["ignoreFiles"]
  return Array.isArray(list) ? list.map((file) => resolve(dirname(root.file), String(file))) : undefined
}

const withSettings = (ruleset: Ruleset, settings: readonly Operation[]): Ruleset => {
  const rules: Record<string, Rule> = { ...ruleset.rules }
  applySettings(rules, settings, [], [])
  return { ...ruleset, rules }
}

/** The top-level `parserOptions` (validated by the schema). */
const parserOptionsOf = (data: Readonly<Record<string, unknown>>, base: ParserOptions): ParserOptions => {
  const options = data["parserOptions"]
  if (typeof options !== "object" || options === null) return base
  const value = (name: "duplicateKeys" | "incompatibleValues") => {
    const given: unknown = Reflect.get(options, name)
    return given === undefined ? base[name] : toSeverity(given)
  }
  return { duplicateKeys: value("duplicateKeys"), incompatibleValues: value("incompatibleValues") }
}

/** The Spectral rulesets `extends` names by path, loaded; a failure is an error at the entry. */
const loadRulesets = async (collected: Collected, options: NativeLoadOptions, errors: RulesetValidationError[]) => {
  const rulesets = new Map<string, Ruleset>()
  for (const use of collected.builtins.filter((item) => item.kind === "ruleset")) {
    try {
      const loaded = await options.loadSpectral(use.name)
      rulesets.set(use.name, loaded.ruleset)
      collected.files.push(...loaded.files.filter((file) => !collected.files.includes(file)))
    } catch (error) {
      errors.push(
        errorAt(use.place, `Spectral ruleset ${use.name}: ${errorMessage(error)}`, "invalid-extend-definition"),
      )
    }
  }
  return rulesets
}

/** Members that leave a configuration of one `import:` entry the imported file itself. */
const SOLE_IMPORT_MEMBERS = new Set(["import", "ignoreFiles", "description"])

/** True for a configuration that only imports one vendor file (with its ignore files): that file lints unchanged. */
const isSoleImport = (data: Readonly<Record<string, unknown>>): boolean => {
  const imports = data["import"]
  return (
    Array.isArray(imports) &&
    imports.length === 1 &&
    Object.keys(data).every((key) => SOLE_IMPORT_MEMBERS.has(key) || key.startsWith("x-"))
  )
}

/** Loads a `aspec-lint.yaml` (or `.json`) configuration. */
export const loadNativeConfig = async (file: string, options: NativeLoadOptions): Promise<LoadedRuleset> => {
  const collected = await collect(file, options.io)
  if (isSoleImport(collected.root.data)) return (await import("./sole-import.ts")).loadSoleImport(collected, options)
  const errors: RulesetValidationError[] = [...collected.errors]
  // rules defined in modules: each module imported once, before the rules compile
  if (collected.operations.some((operation) => operation.kind === "define" && "module" in operation.definition))
    collected.operations.splice(0, Infinity, ...(await loadRuleModules(collected.operations, options.io, errors)))
  const builtins = collected.builtins.some((use) => use.kind === "builtin")
    ? await withNativePresets(collected.builtins, await options.builtins(), options)
    : {}
  const base = extendBuiltins(collected.builtins, builtins, errors, await loadRulesets(collected, options, errors))
  const rules: Record<string, Rule> = { ...base.rules }
  const unknown: Operation[] = []
  applySettings(rules, collected.operations, errors, unknown)
  const parserOptions = parserOptionsOf(collected.root.data, base.parserOptions)
  const ruleset: Ruleset = { ...base, rules, formats: formatsOf(base), parserOptions }
  const scopes = scopesOf(collected.root)
  applySettings({ ...ruleset.rules }, allSettings(scopes), errors, unknown)
  const imports = collected.root.data["import"]
  if (unknown.length === 0 && imports === undefined) {
    throwIfAny(errors, file)
    return new NativeRuleset(collected, ruleset, scopes)
  }
  const { layeredNative } = await import("./layered.ts")
  return layeredNative({ collected, ruleset, scopes, unknown, errors, options })
}
