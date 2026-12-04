// The native configuration front end (design 04 §4.2, §4.4): `fast-lint.yaml` with declarative rules, the rule files
// and built-in rulesets it extends, severity settings, and API scoping, compiled to the IR of `@fast-lint/core`.
// Loaded through `import()` by `loadRuleset`, so Spectral rulesets never load it.

import type { Rule, Ruleset } from "@fast-lint/core"
import type { LoadedRuleset } from "../definition/compile.ts"
import type { RulesetValidationError } from "../errors.ts"
import type { LoaderIO } from "../io.ts"
import { allSettings, scopesOf, settingsFor, type Scopes } from "./apis.ts"
import { applySettings, extendBuiltins, formatsOf } from "./build.ts"
import { collect, type Operation } from "./collect.ts"

export interface NativeLoadOptions {
  readonly io: LoaderIO
  /** The built-in rulesets `extends` can name. */
  readonly builtins: () => Promise<Readonly<Record<string, Ruleset>>>
}

const throwIfAny = (errors: readonly RulesetValidationError[], file: string): void => {
  if (errors.length > 0) throw new AggregateError(errors, `Invalid fast-lint configuration ${file}`)
}

class NativeRuleset implements LoadedRuleset {
  readonly source: string
  readonly files: readonly string[]
  readonly hasOverrides: boolean
  readonly ruleset: Ruleset
  readonly #scopes: Scopes
  readonly #bySettings = new Map<string, Ruleset>()

  constructor(source: string, files: readonly string[], ruleset: Ruleset, scopes: Scopes) {
    this.source = source
    this.files = files
    this.ruleset = ruleset
    this.#scopes = scopes
    this.hasOverrides = allSettings(scopes).length > 0
  }

  /** The ruleset with the settings of the APIs and overrides the document belongs to. */
  forSource(source: string | null): Ruleset {
    if (source === null || !this.hasOverrides) return this.ruleset
    const { key, settings } = settingsFor(this.#scopes, this.source, source)
    if (settings.length === 0) return this.ruleset
    let ruleset = this.#bySettings.get(key)
    if (ruleset === undefined) {
      ruleset = withSettings(this.ruleset, settings, [])
      this.#bySettings.set(key, ruleset)
    }
    return ruleset
  }
}

const withSettings = (ruleset: Ruleset, settings: readonly Operation[], errors: RulesetValidationError[]): Ruleset => {
  const rules: Record<string, Rule> = { ...ruleset.rules }
  applySettings(rules, settings, errors)
  return { ...ruleset, rules }
}

/** Loads a `fast-lint.yaml` (or `.json`) configuration. */
export const loadNativeConfig = async (file: string, options: NativeLoadOptions): Promise<LoadedRuleset> => {
  const collected = await collect(file, options.io)
  const errors: RulesetValidationError[] = [...collected.errors]
  const builtins = collected.builtins.length === 0 ? {} : await options.builtins()
  const base = extendBuiltins(collected.builtins, builtins, errors)
  const rules: Record<string, Rule> = { ...base.rules }
  applySettings(rules, collected.operations, errors)
  const ruleset: Ruleset = { ...base, rules, formats: formatsOf(base) }
  const scopes = scopesOf(collected.root)
  withSettings(ruleset, allSettings(scopes), errors)
  throwIfAny(errors, file)
  return new NativeRuleset(file, collected.files, ruleset, scopes)
}
