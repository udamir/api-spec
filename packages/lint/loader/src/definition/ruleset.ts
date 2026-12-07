// spectral-core's `Ruleset` (ruleset/ruleset.ts): a definition validated, its extensions compiled in order, its rules
// merged into the extended ones with the `extends` modes, formats and documentation URLs as Spectral assigns them.

import { isPlainObject, setOwn, type Format, type Ruleset } from "@api-spec/lint-core"
import type { SourceContext } from "../errors.ts"
import { assertValidRuleset } from "../validate/index.ts"
import { isSimpleAlias, type AliasMap } from "./alias.ts"
import { extensionsOf, mergeRule } from "./merge.ts"
import { formatList, isEnabled, RuleState, type ExtendsMode, type RuleOwner } from "./rule.ts"

/** A ruleset that is already compiled (a built-in ruleset of `@api-spec/lint-rulesets`) used as an extension. */
export class CompiledInput {
  readonly ruleset: Ruleset
  readonly name: string

  constructor(ruleset: Ruleset, name: string) {
    this.ruleset = ruleset
    this.name = name
  }
}

export interface CompileContext {
  /** The `extends` mode this ruleset is used with (default `recommended`). */
  readonly severity?: ExtendsMode
  readonly source?: string | null
  readonly sourceContext?: SourceContext | undefined
  /** The definitions being compiled above this one (spectral-core's stack: a definition extending itself is skipped). */
  readonly stack?: Map<unknown, true>
  /** The mode was written explicitly (`[ruleset, mode]`). */
  readonly explicit?: boolean
}

type Definition = Readonly<Record<string, unknown>>

let seed = 1

const validated = (input: unknown, context: CompileContext | undefined): Definition => {
  if (isPlainObject(input) && "extends" in input) {
    const { extends: _extends, ...rest } = input
    assertValidRuleset({ extends: [], ...rest }, context?.sourceContext)
    return input
  }
  assertValidRuleset(input, context?.sourceContext)
  return input
}

const isComplex = (aliases: Definition | undefined): boolean =>
  aliases !== undefined && Object.values(aliases).some((alias) => !isSimpleAlias(alias))

/** What a ruleset is made of before its rules are merged. */
interface Shape {
  readonly definition: Definition
  readonly aliases: AliasMap
  readonly hasComplexAliases: boolean
  readonly definitionFormats: readonly Format[] | undefined
  readonly extends: readonly CompiledRuleset[] | null
  readonly overrides: readonly unknown[] | null
  readonly compiled: Ruleset | undefined
}

type Stack = Map<unknown, true>

const extensions = (value: unknown, stack: Stack): CompiledRuleset[] => {
  const compiled: CompiledRuleset[] = []
  for (const extension of extensionsOf(value)) {
    const explicit = Array.isArray(extension)
    const target: unknown = explicit ? extension[0] : extension
    if (stack.has(target)) continue
    const severity: ExtendsMode = explicit ? String(extension[1]) : "recommended"
    compiled.push(new CompiledRuleset(target, { severity, stack, explicit }))
  }
  return compiled
}

const compiledShape = (ruleset: Ruleset): Shape => ({
  definition: {},
  aliases: null,
  hasComplexAliases: false,
  definitionFormats: undefined,
  extends: null,
  overrides: null,
  compiled: ruleset,
})

/** The definition validated, its extensions compiled (a definition that extends itself is skipped). */
const definitionShape = (input: unknown, context: CompileContext | undefined): Shape => {
  const definition = validated(input, context)
  const aliases = isPlainObject(definition["aliases"]) ? definition["aliases"] : undefined
  const stack: Stack = context?.stack ?? new Map()
  stack.set(definition, true)
  const extended = "extends" in definition ? extensions(definition["extends"], stack) : null
  const overrides = definition["overrides"]
  const top = stack.size === 1 && Array.isArray(overrides) ? (overrides as unknown[]) : null
  stack.delete(definition)
  return {
    definition,
    aliases: aliases ?? null,
    hasComplexAliases: isComplex(aliases),
    definitionFormats: Array.isArray(definition["formats"]) ? formatList(definition["formats"]) : undefined,
    extends: extended,
    overrides: top,
    compiled: undefined,
  }
}

/** The definition's (or compiled ruleset's) formats, then the extensions' formats. */
const shapeFormats = (shape: Shape): Format[] => {
  const formats = [...(shape.compiled?.formats ?? shape.definitionFormats ?? [])]
  for (const extension of shape.extends ?? []) formats.push(...extension.formats)
  return formats
}

interface Mode {
  readonly severity: ExtendsMode
  readonly nested: boolean
  readonly explicit: boolean
}

const modeOf = (context: CompileContext | undefined): Mode => ({
  severity: context?.severity ?? "recommended",
  nested: context?.stack !== undefined,
  explicit: context?.explicit === true,
})

export class CompiledRuleset implements RuleOwner {
  readonly id = seed++
  readonly definition: Definition
  readonly formats = new Set<Format>()
  readonly aliases: AliasMap
  readonly hasComplexAliases: boolean
  readonly definitionFormats: readonly Format[] | undefined
  readonly overrides: readonly unknown[] | null
  readonly extends: readonly CompiledRuleset[] | null
  readonly rules: Record<string, RuleState>
  readonly source: string | null
  readonly #mode: Mode

  constructor(input: unknown, context?: CompileContext) {
    this.#mode = modeOf(context)
    this.source = context?.source ?? null
    const shape = input instanceof CompiledInput ? compiledShape(input.ruleset) : definitionShape(input, context)
    this.definition = shape.definition
    this.aliases = shape.aliases
    this.hasComplexAliases = shape.hasComplexAliases
    this.definitionFormats = shape.definitionFormats
    this.extends = shape.extends
    this.overrides = shape.overrides
    for (const format of shapeFormats(shape)) this.formats.add(format)
    this.rules = shape.compiled === undefined ? this.#rules() : this.#compiledRules(shape.compiled)
  }

  #compiledRules(ruleset: Ruleset): Record<string, RuleState> {
    const rules: Record<string, RuleState> = {}
    for (const rule of Object.values(ruleset.rules)) {
      const state = RuleState.fromCompiled(rule, this)
      state.enabled = isEnabled(state, this.#mode.severity)
      setOwn(rules, rule.name, state)
    }
    return rules
  }

  #inherited(): Record<string, RuleState> {
    const rules: Record<string, RuleState> = {}
    for (const extension of this.extends ?? []) {
      for (const rule of Object.values(extension.rules)) {
        setOwn(rules, rule.name, rule)
        if (this.#mode.nested && this.#mode.explicit) rule.enabled = isEnabled(rule, this.#mode.severity)
      }
    }
    return rules
  }

  #rules(): Record<string, RuleState> {
    const rules = this.#inherited()
    const own: unknown = this.definition["rules"]
    if (!isPlainObject(own)) return rules
    const url = this.definition["documentationUrl"]
    for (const [name, entry] of Object.entries(own)) {
      const rule = mergeRule(Object.hasOwn(rules, name) ? rules[name] : undefined, name, entry, this)
      setOwn(rules, name, rule)
      if (rule.owner === this || this.#mode.explicit) rule.enabled = isEnabled(rule, this.#mode.severity)
      this.#assignFormats(rule)
      if (typeof url === "string" && rule.documentationUrl === null) rule.documentationUrl = `${url}#${name}`
    }
    return rules
  }

  #assignFormats(rule: RuleState): void {
    if (rule.formats !== null) for (const format of rule.formats) this.formats.add(format)
    else if (rule.owner !== this) rule.formats = rule.owner.definitionFormats ?? null
    else if (this.definitionFormats !== undefined) rule.formats = this.definitionFormats
  }
}
