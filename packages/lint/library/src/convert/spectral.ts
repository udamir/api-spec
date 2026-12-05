// A Spectral rule as a declarative rule of `aspec-lint.yaml` (design chapter 16 §16.7.3): each certified `given`
// expression becomes a compact path pattern of the rule's API types (`$.paths[*]['get','put']` → `/paths/*/{get,put}`,
// `$..x` → `/**/x`), `resolved` becomes `follow`, and each `then` item a check whose core function maps onto an
// assertion of the declarative vocabulary, in the Spectral dialect (`dialect: spectral`: `field` and absent values as
// Spectral's runner and core functions read them). What does not map stays a Spectral rule (the fallback route).

import { escapePathKey, type Format, type SeverityOrOff, type SpectralRule, type ThenClause } from "@aspec/lint-core"
import { FORMATS } from "@aspec/lint-functions/assert"
import { familyOf } from "@aspec/lint-model"
import type { Certified, Step } from "@aspec/lint-query"
import type { Certification } from "./certify.ts"
import type { MutationTarget } from "./mutate.ts"

type Json = Readonly<Record<string, unknown>>

/** A converted rule: its definition and where it checks (the verifier mutates there), or why it stays a Spectral rule. */
export type SpectralConversion =
  | { readonly fidelity: "exact"; readonly definition: Json; readonly target: MutationTarget }
  | {
      readonly fidelity: "approximate"
      readonly reason: string
      readonly definition: Json
      readonly target: MutationTarget
    }
  | { readonly fidelity: "not convertible"; readonly reason: string }

class NotConvertible extends Error {}

const refuse = (reason: string): never => {
  throw new NotConvertible(reason)
}

/**
 * A member name as a compact-pattern segment, escaped as path-tree keys are (`~0`, `~1`, `~2` for `*`). Braces and
 * commas are literal in a name unless it is wholly braced or one of an alternation (`{a,b}`): those are refused.
 */
const segmentName = (name: string | number, alternative: boolean): string => {
  const text = String(name)
  const braced = text.length > 1 && text.startsWith("{") && text.endsWith("}")
  if (braced || (alternative && /[{},]/.test(text)))
    refuse(`the member name ${JSON.stringify(text)} has no pattern form`)
  return escapePathKey(text)
}

/** A step as a pattern segment: `*` (a wildcard; a last filter's level, its test is the filter), a name, `{a,b}`. */
const stepSegment = (step: Step): string => {
  const deep = step.deep ? "**/" : ""
  const names = step.kind === "member" ? [step.name] : step.kind === "union" ? step.names : []
  if (names.length === 0) return `${deep}*`
  const alternative = names.length > 1
  const text = names.map((name) => segmentName(name, alternative))
  return `${deep}${alternative ? `{${text.join(",")}}` : text.join("")}`
}

/** The compact pattern of a certified expression (`/` for the root). */
export const patternOf = (certified: Certified): string => {
  if (certified.filter !== undefined) refuse(`the filter ${certified.filter.source} has no declarative form`)
  return `/${certified.steps.map(stepSegment).join("/")}`
}

const FAMILY_OF_FORMAT = (format: Format): string => familyOf(new Set([format]))

const PATH_FAMILIES = ["openapi", "asyncapi", "arazzo"] as const

/** The declarative names of the rule's formats (Spectral's format names). */
const formatNames = (formats: readonly Format[]): string[] =>
  formats.map((format) => {
    const name = Object.entries(FORMATS).find(([, known]) => known === format)?.[0]
    return name ?? refuse(`the format ${format.displayName} has no declarative name`)
  })

const isPlain = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value)

/** A pattern as written in YAML: a JavaScript ruleset's `RegExp` as `/source/flags`, which Spectral reads alike. */
const regExpText = (pattern: unknown): unknown =>
  pattern instanceof RegExp ? `/${pattern.source}/${pattern.flags}` : pattern

/**
 * The options of a core function as the assertion of the same check. Spectral's validators accepted the options when
 * the ruleset loaded, so their shape is known; only options the vocabulary lacks refuse.
 */
const ASSERTIONS: Readonly<Record<string, (options: Json) => Json>> = {
  pattern: (options) => ({
    ...(options["match"] === undefined ? {} : { pattern: regExpText(options["match"]) }),
    ...(options["notMatch"] === undefined ? {} : { notPattern: regExpText(options["notMatch"]) }),
  }),
  casing: (options) => ({ casing: Object.keys(options).length === 1 ? options["type"] : options }),
  enumeration: (options) => ({ enum: options["values"] }),
  length: (options) => ({ length: options }),
  schema: (options) =>
    Object.keys(options).length === 1 ? { schema: options["schema"] } : refuse("schema options beyond the schema"),
  xor: (options) => ({ xor: options["properties"] }),
  or: (options) => ({ or: options["properties"] }),
}

const PRESENCE: Readonly<Record<string, Json>> = {
  truthy: { truthy: true },
  falsy: { falsy: true },
  defined: { defined: true },
  undefined: { undefined: true },
}

/** The field of a check: read as Spectral reads it (the rule's `dialect: spectral`). */
const fieldOf = (field: string | undefined): Json => (field === undefined ? {} : { field })

/** The check of one `then` item. */
const checkOf = (clause: ThenClause, core: ReadonlySet<string>): Json => {
  const name = clause.functionName
  // a function given as a value (a JavaScript ruleset) has no registered name: its own name, if any, says which
  if (!core.has(name))
    refuse(
      `the custom function ${name === "" ? clause.function.name || "(anonymous)" : name} is hosted only by TypeScript output`,
    )
  const options = isPlain(clause.functionOptions) ? clause.functionOptions : {}
  const check = PRESENCE[name] ?? ASSERTIONS[name]?.(options) ?? refuse(`the function ${name} has no assertion`)
  return { ...fieldOf(clause.field), ...check }
}

const SEVERITY_NAMES: Readonly<Record<SeverityOrOff, string>> = {
  [-1]: "off",
  0: "error",
  1: "warn",
  2: "info",
  3: "hint",
}

const metadata = (rule: SpectralRule): Json => ({
  ...(rule.description === null ? {} : { description: rule.description }),
  ...(rule.message === null ? {} : { message: rule.message }),
  severity: SEVERITY_NAMES[rule.severity],
  ...(rule.documentationUrl === null ? {} : { documentationUrl: rule.documentationUrl }),
})

/** The API types a rule's patterns apply to: its formats' families, else every type Spectral rules run on. */
const familiesOf = (rule: SpectralRule): readonly string[] =>
  rule.formats === null ? PATH_FAMILIES : [...new Set(rule.formats.map(FAMILY_OF_FORMAT))]

const definitionOf = (rule: SpectralRule, patterns: readonly string[], core: ReadonlySet<string>): Json => {
  const checks = rule.then.map((clause) => checkOf(clause, core))
  if (checks.length === 0) refuse("it has no then items")
  const positions = Object.fromEntries(patterns.map((pattern) => [pattern, {}]))
  return {
    ...metadata(rule),
    dialect: "spectral",
    ...(rule.formats === null ? {} : { formats: formatNames(rule.formats) }),
    follow: rule.resolved ? "resolved" : "written",
    // oxlint-disable-next-line unicorn/no-thenable -- the rule member `then`
    then: checks.length === 1 ? checks[0] : checks,
    paths: Object.fromEntries(familiesOf(rule).map((family) => [family, positions])),
  }
}

const NO_FORMATS = "no formats: Spectral runs the rule on documents of any format, path targets on API documents only"

/** The conversion of a rule whose expressions are certified. */
const converted = (
  rule: SpectralRule,
  certified: readonly Certified[],
  core: ReadonlySet<string>,
): SpectralConversion => {
  // a key match (`~`) gives the functions the key, which a check of the Spectral dialect cannot select
  if (certified.some((item) => item.key)) refuse("a key match (~) has no declarative form")
  const patterns = [...new Set(certified.map(patternOf))]
  const definition = definitionOf(rule, patterns, core)
  const target: MutationTarget = {
    code: rule.name,
    patterns,
    fields: rule.then.map((clause) => clause.field),
  }
  return rule.formats === null
    ? { fidelity: "approximate", reason: NO_FORMATS, definition, target }
    : { fidelity: "exact", definition, target }
}

/** Converts a Spectral rule (`core`: the names of Spectral's core functions). */
export const convertSpectralRule = (
  rule: SpectralRule,
  certification: Certification,
  core: ReadonlySet<string>,
): SpectralConversion => {
  try {
    if (rule.formats !== null) formatNames(rule.formats)
    if ("reason" in certification) return { fidelity: "not convertible", reason: certification.reason }
    return converted(
      rule,
      certification.certified.map(([, certified]) => certified),
      core,
    )
  } catch (error) {
    /* v8 ignore next -- the conversion refuses with NotConvertible only */
    if (!(error instanceof NotConvertible)) throw error
    return { fidelity: "not convertible", reason: error.message }
  }
}
