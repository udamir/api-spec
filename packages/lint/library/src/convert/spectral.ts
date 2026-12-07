// A Spectral rule as a declarative rule of `aspec-lint.yaml` (design chapter 16 §16.7.3): each certified `given`
// expression becomes a compact path pattern of the rule's API types (`$.paths[*]['get','put']` → `/paths/*/{get,put}`,
// `$..x` → `/**/x`), `resolved` becomes `follow`, and each `then` item a check whose core function maps onto an
// assertion of the declarative vocabulary, in the Spectral dialect (`dialect: spectral`: `field` and absent values as
// Spectral's runner and core functions read them). What does not map stays a Spectral rule (the fallback route).

import { escapePathKey, type Format, type SeverityOrOff, type SpectralRule, type ThenClause } from "@api-spec/lint-core"
import { FORMATS } from "@api-spec/lint-functions/assert"
import { familyOf } from "@api-spec/lint-model"
import type { Certified, Step } from "@api-spec/lint-query"
import type { Certification } from "./certify.ts"
import { filterPosition } from "./filters.ts"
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

/** A step as a pattern segment: `*` (a wildcard; a last filter's level, `name` when the filter names its key), `{a,b}`. */
const stepSegment = (step: Step, name?: string): string => {
  const deep = step.deep ? "**/" : ""
  const names =
    step.kind === "member" ? [step.name] : step.kind === "union" ? step.names : name === undefined ? [] : [name]
  if (names.length === 0) return `${deep}*`
  const alternative = names.length > 1
  const text = names.map((item) => segmentName(item, alternative))
  return `${deep}${alternative ? `{${text.join(",")}}` : text.join("")}`
}

/** A certified expression as a position: its compact pattern (`/` for the root), its filter's `when`, a key match. */
interface Given {
  readonly pattern: string
  readonly when: Json | undefined
  readonly key: boolean
}

/** The position of a certified expression (a last filter as the position's `when` and key name). */
const givenOf = (certified: Certified): Given => {
  const filter = certified.filter === undefined ? undefined : filterPosition(certified.filter.source)
  if (certified.filter !== undefined && filter === undefined)
    refuse(`the filter ${certified.filter.source} has no declarative form`)
  const last = certified.steps.length - 1
  const segments = certified.steps.map((step, i) => stepSegment(step, i === last ? filter?.name : undefined))
  return {
    pattern: `/${segments.join("/")}`,
    when: filter?.schema === undefined ? undefined : { schema: filter.schema },
    key: certified.key,
  }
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

/** The checks of a key match (`~`): the key is the value Spectral's functions get (`key: true`). */
const keyChecks = (rule: SpectralRule, core: ReadonlySet<string>): Json[] =>
  rule.then.map((clause) => {
    if (clause.field !== undefined) refuse("a key match (~) with a field has no declarative form")
    return { key: true, ...checkOf(clause, core) }
  })

const single = (checks: readonly Json[]): Json | readonly Json[] => {
  const [first] = checks
  return checks.length === 1 && first !== undefined ? first : checks
}

/** The positions of the givens: their `when`, and their own `then` where they differ from the rule's. */
const positionsOf = (givens: readonly Given[], own: (given: Given) => readonly Json[] | undefined): Json => {
  const positions: Record<string, Json> = {}
  for (const given of givens) {
    const then = own(given)
    const position: Json = {
      ...(given.when === undefined ? {} : { when: given.when }),
      // oxlint-disable-next-line unicorn/no-thenable -- the position member `then`
      ...(then === undefined ? {} : { then: single(then) }),
    }
    const known = positions[given.pattern]
    if (known !== undefined && JSON.stringify(known) !== JSON.stringify(position))
      refuse(`two givens at ${given.pattern} check differently`)
    positions[given.pattern] = position
  }
  return positions
}

const definitionOf = (rule: SpectralRule, givens: readonly Given[], core: ReadonlySet<string>): Json => {
  if (rule.then.length === 0) refuse("it has no then items")
  const allKeys = givens.every((given) => given.key)
  const keys = givens.some((given) => given.key) ? keyChecks(rule, core) : []
  const checks = allKeys ? keys : rule.then.map((clause) => checkOf(clause, core))
  const positions = positionsOf(givens, (given) => (given.key && !allKeys ? keys : undefined))
  return {
    ...metadata(rule),
    dialect: "spectral",
    ...(rule.formats === null ? {} : { formats: formatNames(rule.formats) }),
    follow: rule.resolved ? "resolved" : "written",
    // oxlint-disable-next-line unicorn/no-thenable -- the rule member `then`
    then: single(checks),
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
  const givens = certified.map(givenOf)
  const patterns = [...new Set(givens.map((given) => given.pattern))]
  const definition = definitionOf(rule, givens, core)
  const target: MutationTarget = {
    code: rule.name,
    patterns,
    // a key match checks the key, which is not mutated
    fields: givens.every((given) => given.key) ? [] : rule.then.map((clause) => clause.field),
  }
  return rule.formats === null
    ? { fidelity: "approximate", reason: NO_FORMATS, definition, target }
    : { fidelity: "exact", definition, target }
}

/**
 * Where a rule with certified expressions checks, for the verifier's mutations (no patterns where an expression has no
 * pattern form: the rule is then compared on the documents only).
 */
export const mutationTarget = (rule: SpectralRule, certified: readonly Certified[]): MutationTarget => {
  try {
    const givens = certified.map(givenOf)
    return {
      code: rule.name,
      patterns: [...new Set(givens.map((given) => given.pattern))],
      fields: givens.every((given) => given.key) ? [] : rule.then.map((clause) => clause.field),
    }
  } catch (error) {
    /* v8 ignore next -- the patterns refuse with NotConvertible only */
    if (!(error instanceof NotConvertible)) throw error
    return { code: rule.name, patterns: [], fields: [] }
  }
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
