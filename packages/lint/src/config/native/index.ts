// The native configuration front end (design 04 §4.2, §4.4): `aspec-lint.yaml` with declarative rules, the rule files
// and built-in rulesets it extends, severity settings, API scoping, top-level `formats` and `parserOptions`, compiled to
// the IR of `src/core`. Presets and ruleset files of external tools and `import:` entries run those tools
// (`./tools.ts`); `aspec:*` presets and settings that name rules of the native catalog compile from `src/native`
// (`./presets.ts`), and a setting that names no rule is an error unless an extended tool takes it. Loaded through
// `import()` by `loadRuleset`.

import { dirname, resolve } from "node:path"
import type { JsonPath, ParserOptions, Rule, Ruleset } from "../../core/index.ts"
import { toSeverity } from "../../core/index.ts"
import type { ConfigError } from "../errors.ts"
import type { LoaderIO } from "../io.ts"
import type { LoadedRuleset, ToolSettings } from "../loaded.ts"
import type { ToolConfig, ToolRuleSetting } from "../../vendors/index.ts"
import { allSettings, scopesOf, settingsFor, type Scopes } from "./apis.ts"
import { applySettings, extendBuiltins, formatsOf, unknownRule } from "./build.ts"
import { collect, type BuiltinUse, type Collected, type Operation } from "./collect.ts"
import { loadRuleModules } from "./modules.ts"
import type { ConfigFile } from "./files.ts"
import { withCatalogFormats, withCatalogRules, withNativePresets } from "./presets.ts"

export interface NativeLoadOptions {
  readonly io: LoaderIO
}

const throwIfAny = (errors: readonly ConfigError[], file: string): void => {
  if (errors.length > 0) throw new AggregateError(errors, `Invalid aspec lint configuration ${file}`)
}

/** One entry of a configuration that can set a rule: an `extends` entry naming a built-in ruleset, or a setting. */
export interface SettingEntry {
  /** The file the entry is written in. */
  readonly file: string
  /** Where in the file. */
  readonly path: JsonPath
  /** The built-in ruleset an `extends` entry names; undefined for a setting. */
  readonly extends?: string
  /** The rule a setting names; undefined for an `extends` entry. */
  readonly rule?: string
  /** The severity a setting gives as written; undefined for an `extends` entry or a definition. */
  readonly value?: unknown
  readonly options?: Readonly<Record<string, unknown>>
  /** The setting is one of `apis` or `overrides`: it applies to some documents only. */
  readonly scoped: boolean
  /** The entry defines the rule (a rule of the configuration) instead of setting it. */
  readonly defines?: boolean
}

export class NativeRuleset implements LoadedRuleset {
  readonly source: string
  readonly files: readonly string[]
  readonly hasOverrides: boolean
  readonly ruleset: Ruleset
  readonly ignoreFiles?: readonly string[]
  /** The external tools the configuration runs besides its native rules. */
  tools?: readonly ToolConfig[]
  /** The tool settings of the scoped settings, by setting. */
  #toolScoped: ReadonlyMap<Operation, ToolRuleSetting> = new Map()
  readonly #scopes: Scopes
  readonly #root: readonly Operation[]
  readonly #extended: readonly BuiltinUse[]
  readonly #bySettings = new Map<string, Ruleset>()

  constructor(collected: Collected, ruleset: Ruleset, scopes: Scopes) {
    this.source = collected.root.file
    this.files = collected.files
    this.ruleset = ruleset
    this.#scopes = scopes
    this.#root = collected.operations
    this.#extended = [...collected.builtins]
    this.hasOverrides = allSettings(scopes).length > 0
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

  /** Every scoped setting the extended tools take. */
  get scopedToolSettings(): readonly ToolRuleSetting[] {
    return [...this.#toolScoped.values()]
  }

  /** Sets the tool settings of the scoped settings. */
  scopeToolSettings(settings: ReadonlyMap<Operation, ToolRuleSetting>): void {
    this.#toolScoped = settings
  }

  /** The tool settings of the APIs and overrides the document belongs to; undefined when there are none. */
  toolSettingsFor(source: string | null): ToolSettings | undefined {
    if (source === null || this.#toolScoped.size === 0) return undefined
    const { key, settings } = settingsFor(this.#scopes, this.source, source)
    // the map holds every scoped setting in scope order, of which the document's are a subsequence
    const matching = new Set(settings)
    const own = [...this.#toolScoped].filter(([operation]) => matching.has(operation)).map(([, setting]) => setting)
    return own.length === 0 ? undefined : { key, settings: own }
  }

  /** The `extends` entries of built-in rulesets, then every setting (the top level's, then the scoped ones), in order. */
  entries(): SettingEntry[] {
    return [
      ...this.#extended.map((use) => ({
        file: use.place.context.source,
        path: use.place.path,
        extends: use.name,
        scoped: false,
      })),
      ...this.#root.flatMap((operation) => settingEntry(operation, false)),
      ...allSettings(this.#scopes).flatMap((operation) => settingEntry(operation, true)),
    ]
  }
}

/** The entry of one setting or definition. */
const settingEntry = (operation: Operation, scoped: boolean): SettingEntry[] =>
  operation.kind === "define"
    ? [
        {
          file: operation.place.context.source,
          path: operation.place.path,
          rule: operation.name,
          scoped,
          defines: true,
        },
      ]
    : [
        {
          file: operation.place.context.source,
          path: operation.place.path,
          rule: operation.name,
          value: operation.value,
          ...(operation.options === undefined ? {} : { options: operation.options }),
          scoped,
        },
      ]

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
  const given: unknown = Reflect.get(options, "duplicateKeys")
  return { duplicateKeys: given === undefined ? base.duplicateKeys : toSeverity(given) }
}

/** Loads a `aspec-lint.yaml` (or `.json`) configuration. */
export const loadNativeConfig = async (file: string, options: NativeLoadOptions): Promise<LoadedRuleset> => {
  const collected = await collect(file, options.io)
  // tool presets, tool ruleset files and `import:` entries run their tools (`./tools.ts`)
  const { scopedToolSettings, splitTools, withToolSettings } = await import("./tools.ts")
  const tools = await splitTools(collected)
  const errors: ConfigError[] = [...collected.errors]
  // rules defined in modules: each module imported once, before the rules compile
  if (collected.operations.some((operation) => operation.kind === "define" && "module" in operation.definition))
    collected.operations.splice(
      0,
      Infinity,
      ...(await loadRuleModules(collected.operations, options.io, errors, collected.files)),
    )
  const base = extendBuiltins(collected.builtins, await withNativePresets(collected.builtins), errors)
  const rules: Record<string, Rule> = { ...base.rules }
  const root: Operation[] = []
  applySettings(rules, collected.operations, errors, root)
  const scopes = scopesOf(collected.root)
  const scoped: Operation[] = []
  applySettings({ ...rules }, allSettings(scopes), errors, scoped)
  // settings of rules the IR does not have: rules of the native catalog, else rules of the extended tools
  const unknown = await withCatalogRules(rules, { root, scoped }, (target, operations) =>
    applySettings(target, operations, errors, []),
  )
  if (!tools.some((tool) => tool.extends !== undefined))
    errors.push(...unknown.map((operation) => unknownRule(operation)))
  throwIfAny(errors, file)
  const parserOptions = parserOptionsOf(collected.root.data, base.parserOptions)
  const ruleset: Ruleset = { ...base, rules, formats: withCatalogFormats(formatsOf(base), rules), parserOptions }
  const native = new NativeRuleset(collected, ruleset, scopes)
  if (tools.length > 0) {
    // the settings of `apis` and `overrides` reach the tools only for their documents (`toolSettingsFor`)
    const known = root.filter((operation) => !unknown.includes(operation))
    native.tools = withToolSettings(
      tools,
      unknown.filter((operation) => !scoped.includes(operation)),
      known,
    )
    native.scopeToolSettings(scopedToolSettings(allSettings(scopes), unknown))
  }
  return native
}

/** The entries of a native configuration that can set rules; undefined for any other loaded ruleset. */
export const settingEntriesOf = (loaded: LoadedRuleset): SettingEntry[] | undefined =>
  loaded instanceof NativeRuleset ? loaded.entries() : undefined
