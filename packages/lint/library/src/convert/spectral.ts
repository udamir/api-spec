// A Spectral rule as a declarative rule of `aspec-lint.yaml` (design chapter 16 §16.7.3): each certified `given`
// expression becomes a compact path pattern of the rule's API types (`$.paths[*]['get','put']` → `/paths/*/{get,put}`,
// `$..x` → `/**/x`), `resolved` becomes `follow`, and each `then` item a check whose core function maps onto an
// assertion of the declarative vocabulary, in the Spectral dialect (`dialect: spectral`: `field` and absent values as
// Spectral's runner and core functions read them). What does not map stays a Spectral rule (the fallback route).

import type { Format, SeverityOrOff, SpectralRule, ThenClause } from "@aspec/lint-core"
import { FORMATS } from "@aspec/lint-functions/assert"
import { familyOf } from "@aspec/lint-model"
import type { Certified, Step } from "@aspec/lint-query"
import type { Certification } from "./certify.ts"
import type { Fidelity } from "./types.ts"

type Json = Readonly<Record<string, unknown>>

/** A converted rule: its definition, or why it stays on the fallback route. */
export interface SpectralConversion {
  readonly fidelity: Fidelity
  readonly reason?: string
  readonly definition?: Json
}

class NotConvertible extends Error {}

const refuse = (reason: string): never => {
  throw new NotConvertible(reason)
}

/** A member name as a compact-pattern segment (names the pattern syntax would read otherwise are refused). */
const segmentName = (name: string | number): string => {
  const text = String(name)
  // certified names never end with `*` (json-crawl's prefixes), so only braces and commas remain to refuse
  if (/[{},]/.test(text)) refuse(`the member name ${JSON.stringify(text)} has no pattern form`)
  return text.replaceAll("~", "~0").replaceAll("/", "~1")
}

const stepSegment = (step: Step): string => {
  const deep = step.deep ? "**/" : ""
  if (step.kind === "wildcard") return `${deep}*`
  if (step.kind === "member") return `${deep}${segmentName(step.name)}`
  if (step.kind === "union") return `${deep}{${step.names.map(segmentName).join(",")}}`
  // a certified filter is the last step: `patternOf` reads it as a `*` level with a filter
  /* v8 ignore next -- certified expressions have no slices, and filters are handled by patternOf */
  return step.kind === "filter" ? `${deep}*` : refuse(`a ${step.kind} step has no pattern form`)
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

/**
 * The options of a core function as the assertion of the same check. Spectral's validators accepted the options when
 * the ruleset loaded, so their shape is known; only options the vocabulary lacks refuse.
 */
const ASSERTIONS: Readonly<Record<string, (options: Json) => Json>> = {
  pattern: (options) => ({
    ...(options["match"] === undefined ? {} : { pattern: options["match"] }),
    ...(options["notMatch"] === undefined ? {} : { notPattern: options["notMatch"] }),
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
  severity: rule.enabled === false ? "off" : SEVERITY_NAMES[rule.severity],
  ...(rule.documentationUrl === null ? {} : { documentationUrl: rule.documentationUrl }),
})

/** The API types a rule's patterns apply to: its formats' families, else every type Spectral rules run on. */
const familiesOf = (rule: SpectralRule): readonly string[] =>
  rule.formats === null
    ? PATH_FAMILIES
    : [...new Set(rule.formats.map(FAMILY_OF_FORMAT))].filter((family) => family !== "unknown")

const definitionOf = (rule: SpectralRule, certified: readonly Certified[], core: ReadonlySet<string>): Json => {
  // a key match (`~`) gives the functions the key, which a check of the Spectral dialect cannot select
  if (certified.some((item) => item.key)) refuse("a key match (~) has no declarative form")
  const checks = rule.then.map((clause) => checkOf(clause, core))
  if (checks.length === 0) refuse("it has no then items")
  const patterns = Object.fromEntries(certified.map((item) => [patternOf(item), {}]))
  const families = familiesOf(rule)
  if (families.length === 0) refuse("its formats have no API type with path targets")
  return {
    ...metadata(rule),
    dialect: "spectral",
    ...(rule.formats === null ? {} : { formats: formatNames(rule.formats) }),
    follow: rule.resolved ? "resolved" : "written",
    // oxlint-disable-next-line unicorn/no-thenable -- the rule member `then`
    then: checks.length === 1 ? checks[0] : checks,
    paths: Object.fromEntries(families.map((family) => [family, patterns])),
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
    const definition = definitionOf(
      rule,
      certification.certified.map(([, certified]) => certified),
      core,
    )
    if (rule.formats === null)
      return {
        fidelity: "approximate",
        reason: "no formats: Spectral runs the rule on documents of any format, path targets on API documents only",
        definition,
      }
    return { fidelity: "exact", definition }
  } catch (error) {
    if (error instanceof NotConvertible) return { fidelity: "not convertible", reason: error.message }
    throw error
  }
}
