// The parameters of one example validator: the preset of its semantics for its version, then `parameters`, then the
// options' own values, merged as the types say (top-level members replace; `dialects`, `wording` and its `templates`
// merge one level; `items` per site kind, then per field). The result is frozen and keys the validator cache.

import { NO_RULES, presets } from "./presets.ts"
import type {
  ExampleParameters,
  ExampleValidatorOptions,
  ItemRules,
  ResolvedExampleParameters,
  ResolvedItemRules,
  ResolvedWording,
  SiteKind,
  Wording,
} from "./types.ts"

/** The members of the options that are not parameters. */
const NOT_PARAMETERS: ReadonlySet<string> = new Set(["semantics", "version", "parameters", "schemas"])

type Mutable = Record<string, unknown>

/** The defined members of an object (an `undefined` member counts as absent). */
const defined = (values: object): Mutable => {
  const out: Mutable = {}
  for (const [key, value] of Object.entries(values)) if (value !== undefined) out[key] = value
  return out
}

const mergeWording = (base: ResolvedWording, over: Wording): ResolvedWording => {
  const { templates, ...rest } = over
  const merged = { ...base, ...defined(rest) }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the wording's members over a resolved wording
  return Object.freeze({
    ...merged,
    templates: Object.freeze({ ...base.templates, ...defined(templates ?? {}) }),
  }) as ResolvedWording
}

const mergeRules = (base: ResolvedItemRules | null, over: ItemRules): ResolvedItemRules =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- item rules over resolved item rules
  Object.freeze({ ...(base ?? NO_RULES), ...defined(over) }) as ResolvedItemRules

const mergeItems = (
  base: ResolvedExampleParameters["items"],
  over: NonNullable<ExampleParameters["items"]>,
): ResolvedExampleParameters["items"] => {
  const items: Partial<Record<SiteKind, ResolvedItemRules | null>> = { ...base }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `over` is a partial record keyed by site kinds
  for (const [kind, rules] of Object.entries(over) as [SiteKind, ItemRules | null | undefined][]) {
    if (rules === undefined) continue
    items[kind] = rules === null ? null : mergeRules(base[kind], rules)
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every kind of the base is kept
  return Object.freeze(items) as ResolvedExampleParameters["items"]
}

/** One merge step: parameters over resolved parameters. */
export const mergeParameters = (
  base: ResolvedExampleParameters,
  over: ExampleParameters,
): ResolvedExampleParameters => {
  const { wording, items, dialects, ...rest } = over
  const merged: Mutable = { ...base, ...defined(rest) }
  if (wording !== undefined) merged["wording"] = mergeWording(base.wording, wording)
  if (items !== undefined) merged["items"] = mergeItems(base.items, items)
  if (dialects !== undefined) merged["dialects"] = Object.freeze({ ...base.dialects, ...defined(dialects) })
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- parameters over resolved parameters
  return Object.freeze(merged) as unknown as ResolvedExampleParameters
}

/** The parameters the options give themselves (every member but the semantics, version, parameters and schemas). */
const ownParameters = (options: ExampleValidatorOptions): ExampleParameters => {
  const own: Mutable = {}
  for (const [key, value] of Object.entries(options)) if (!NOT_PARAMETERS.has(key)) own[key] = value
  return own
}

/**
 * The parameters a validator with these options validates with: the preset of `semantics` (default `native`) for
 * the version, then `parameters`, then the options' own parameters. Frozen.
 */
export const resolveParameters = (options: ExampleValidatorOptions): ResolvedExampleParameters => {
  const preset = presetOf(options)
  const base = options.parameters === undefined ? preset : mergeParameters(preset, options.parameters)
  const own = defined(ownParameters(options))
  return Object.keys(own).length === 0 ? base : mergeParameters(base, own)
}

/** The presets resolved so far, by semantics and version (a preset is a pure function of both). */
const resolvedPresets = new Map<string, ResolvedExampleParameters>()

const presetOf = (options: ExampleValidatorOptions): ResolvedExampleParameters => {
  const semantics = options.semantics ?? "native"
  const key = `${semantics}:${options.version}`
  let preset = resolvedPresets.get(key)
  if (preset === undefined) {
    preset = presets[semantics](options.version)
    resolvedPresets.set(key, preset)
  }
  return preset
}

const parameterKeys = new WeakMap<object, string>()

/** `parametersKey` of resolved parameters, computed once per object. */
export const keyOfParameters = (parameters: ResolvedExampleParameters): string => {
  let key = parameterKeys.get(parameters)
  if (key === undefined) {
    key = parametersKey(parameters)
    parameterKeys.set(parameters, key)
  }
  return key
}

const functionIds = new WeakMap<object, number>()
let nextFunctionId = 0

/** A stable text of resolved parameters: members sorted by code point, functions by identity. */
export const parametersKey = (value: unknown): string => {
  if (typeof value === "function") {
    let id = functionIds.get(value)
    if (id === undefined) {
      id = nextFunctionId++
      functionIds.set(value, id)
    }
    return `#fn${id}`
  }
  if (Array.isArray(value)) return `[${value.map(parametersKey).join(",")}]`
  if (typeof value !== "object" || value === null) return JSON.stringify(value) ?? "u"
  const keys = Object.keys(value).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${parametersKey(Reflect.get(value, key))}`).join(",")}}`
}
