// A Spectral ruleset definition compiled once, and the IR of `@api-spec/lint-core` for each document source: the
// overrides that match the source applied (spectral-core `fromSource`), cached per set of matching overrides.

import type { LocationOverride, Ruleset } from "@api-spec/lint-core"
import type { SourceContext } from "../errors.ts"
import { toIR } from "./ir.ts"
import {
  fromSource,
  globMatch,
  locationOverrides,
  relativeTo,
  requiredSources,
  type SourceRuleset,
} from "./overrides.ts"
import { CompiledRuleset } from "./ruleset.ts"
import { withoutRuleProperties } from "../strip.ts"
import { items, members } from "../values.ts"

/**
 * A loaded ruleset (`loadRuleset`, `Linter.ruleset`): an opaque handle to pass back as `LintOptions.ruleset`, so that
 * several linters share one load. Only `source`, `files` and `notes` are public; the compiled rules are internal.
 * Sealed (made by the loader only): new members are minor (extension point, design §16.4.8).
 */
export interface LoadedRuleset {
  /** The ruleset file (`null` for a definition compiled from memory). */
  readonly source: string | null
  /** The files read to build the ruleset (ruleset files and function modules), for cache keys. */
  readonly files: readonly string[]
  /** @internal True when the definition has overrides, so `forSource` can give different rulesets. */
  readonly hasOverrides: boolean
  /** @internal The ruleset with no override applied. */
  readonly ruleset: Ruleset
  /**
   * @internal The ruleset for a document: the overrides whose `files` match `source` applied, and location overrides
   * for `source` and the documents it references (`referenced`), whose results the pointer patterns also match. Throws
   * as Spectral does when the ruleset has overrides and `source` is null.
   */
  forSource(source: string | null, referenced?: readonly string[]): Ruleset
  /**
   * @internal The rule names the configuration sets itself for a document (its own `rules` and those of the overrides
   * that match `source`), as opposed to rules it takes from what it extends: the merge ranks these settings explicit
   * (D-55).
   */
  explicitRules?(source: string | null): ReadonlySet<string>
  /** Notes for the user about the configuration (conflicts between files, rules without an implementation yet). */
  readonly notes?: readonly string[]
  /**
   * @internal The ruleset of a protobuf module: `base` (the module's `buf.yaml` layer) with the configuration on top.
   * Only a native configuration has it: Spectral and Redocly configurations lint JSON and YAML documents (design 14
   * §14.5).
   */
  forProto?(base: Ruleset, source: string | null): Ruleset
  /**
   * @internal The ignore files the configuration names (`fast-lint.yaml` `ignoreFiles`, absolute): they replace the
   * ones found next to `redocly.yaml` or in the working directory. Absent: the configuration names none.
   */
  readonly ignoreFiles?: readonly string[]
}

export interface CompileOptions {
  /** The ruleset file: overrides match document sources relative to its directory. */
  readonly source?: string | null
  /** Locates validation errors in the ruleset file. */
  readonly sourceContext?: SourceContext
  /** Files read to build the definition. */
  readonly files?: readonly string[]
  /** Rule members removed before validation, in every rule of every definition (Azure's `rpcGuidelineCode`, …). */
  readonly ignoreRuleProperties?: readonly string[]
}

/** Which patterns of which overrides match a relative source: the key of the compiled ruleset for it. */
const signature = (overrides: readonly unknown[], relativeSource: string): string =>
  overrides
    .map((override) => {
      // validated: every override has an array of string patterns
      const files = items(members(override)["files"])
      return files.map((file) => (globMatch(relativeSource, sourcePart(String(file))) ? 1 : 0)).join("")
    })
    .join("|")

const sourcePart = (pattern: string): string => {
  if (pattern.startsWith("#")) return pattern
  const hash = pattern.indexOf("#")
  return hash === -1 ? pattern : pattern.slice(0, hash)
}

class Loaded implements LoadedRuleset {
  readonly source: string | null
  readonly files: readonly string[]
  readonly hasOverrides: boolean
  readonly ruleset: Ruleset
  readonly #compiled: CompiledRuleset
  readonly #bySignature = new Map<string, SourceRuleset>()
  readonly #irs = new Map<string, Ruleset>()

  constructor(compiled: CompiledRuleset, files: readonly string[]) {
    this.#compiled = compiled
    this.source = compiled.source
    this.files = files
    this.hasOverrides = compiled.overrides !== null
    this.ruleset = toIR(compiled, [])
  }

  forSource(source: string | null, referenced: readonly string[] = []): Ruleset {
    const overrides = this.#compiled.overrides
    if (overrides === null) return this.ruleset
    const sources = requiredSources(this.source, source)
    const key = signature(overrides, relativeTo(sources.ruleset, sources.document))
    const sourced = this.#bySignature.get(key) ?? fromSource(this.#compiled, { overrides, ...sources })
    this.#bySignature.set(key, sourced)
    const located: LocationOverride[] = locationOverrides(sources.ruleset, sourced.pointers, [
      sources.document,
      ...referenced,
    ])
    const irKey = `${key}\n${JSON.stringify(located)}`
    const cached = this.#irs.get(irKey)
    if (cached !== undefined) return cached
    const ir =
      located.length === 0 && sourced.compiled === this.#compiled ? this.ruleset : toIR(sourced.compiled, located)
    this.#irs.set(irKey, ir)
    return ir
  }

  explicitRules(source: string | null): ReadonlySet<string> {
    const names = new Set(Object.keys(members(this.#compiled.definition["rules"])))
    const overrides = this.#compiled.overrides
    if (overrides === null || source === null || this.source === null) return names
    const relativeSource = relativeTo(this.source, source)
    for (const override of overrides) {
      const { files, rules } = members(override)
      if (items(files).some((pattern) => globMatch(relativeSource, sourcePart(String(pattern)))))
        for (const name of Object.keys(members(rules))) names.add(name)
    }
    return names
  }
}

/**
 * spectral-core `new Ruleset(definition, { source })`: validates and compiles a JavaScript ruleset definition (rule
 * functions and formats as values, `extends` holding definitions or `[definition, mode]` tuples). Throws
 * Spectral's validation errors.
 */
export const compileRuleset = (definition: unknown, options: CompileOptions = {}): LoadedRuleset => {
  const names = options.ignoreRuleProperties
  const prepared = names === undefined ? definition : withoutRuleProperties(definition, names)
  const compiled = new CompiledRuleset(prepared, {
    source: options.source ?? null,
    sourceContext: options.sourceContext,
  })
  return new Loaded(compiled, options.files ?? [])
}

export { CompiledInput } from "./ruleset.ts"
