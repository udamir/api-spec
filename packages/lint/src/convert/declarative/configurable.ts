// A configurable rule (`subject`, `where`, `assertions`, `message`, `severity`) as a native declarative rule: the
// subject's node type becomes the `on` kinds, its parent-key filters and `where` items on the same node become `when`
// checks, each property (or the node, or its keys) gets the native assertions of the same meaning. Assertions defined
// by plugins are custom code; `where` on another node type and assertions without a native one do not convert.

import { getProp, isPlainObject } from "../../core/index.ts"
import type { Mapping } from "../mapping/index.ts"
import {
  ASSERTION_CASINGS,
  ASSERTION_PLACEHOLDERS,
  ASSERTION_SEVERITIES,
  ASSERTIONS,
  SUBJECT_MEMBERS,
} from "../mapping/tools.ts"
import type { NativeRule, Reason } from "../types.ts"
import type { Check, Issue } from "./functions.ts"
import { convertMessage } from "./messages.ts"
import { nativePattern } from "./patterns.ts"

export type ConfigurableConversion =
  | { readonly rule: NativeRule; readonly issues: readonly Issue[] }
  | { readonly failure: Reason; readonly note: string }

type Failure = { readonly failure: Reason; readonly note: string }

/** Assertions whose value is a regular expression. */
const PATTERNS: ReadonlySet<string> = new Set(["pattern", "notPattern"])
type Data = Readonly<Record<string, unknown>>

/** The kind prefix of each API type. */
const PREFIXES: Readonly<Record<string, string>> = { openapi: "oas:", asyncapi: "asyncapi:", arazzo: "arazzo:" }

const isFailure = (value: unknown): value is Failure => isPlainObject(value) && "failure" in value

/** The native value of one assertion, or the failure. */
const assertionValue = (name: string, value: unknown): unknown => {
  if (PATTERNS.has(name)) {
    const native = typeof value === "string" ? nativePattern(value) : undefined
    return native ?? { failure: "unsupported-option", note: `the regular expression ${JSON.stringify(value)}` }
  }
  if (name !== "casing") return value
  const casing =
    typeof value === "string" && Object.hasOwn(ASSERTION_CASINGS, value) ? ASSERTION_CASINGS[value] : undefined
  return casing ?? { failure: "unsupported-option", note: `the casing ${JSON.stringify(value)}` }
}

/** The assertions of an `assertions` object, split by what they check. */
interface Split {
  readonly node: Record<string, unknown>
  readonly keys: Record<string, unknown>
  readonly required: Check[]
}

/** Adds one assertion to the split; a failure when it has no native assertion. */
const addAssertion = (split: Split, name: string, value: unknown, properties: readonly string[] | undefined) => {
  if (name.includes("/")) return { failure: "custom-function" as const, note: `the assertion function "${name}"` }
  if (name === "required" && Array.isArray(value)) {
    split.required.push(...value.map((member: unknown) => ({ field: String(member), defined: true })))
    return undefined
  }
  const known = Object.hasOwn(ASSERTIONS, name) ? ASSERTIONS[name] : undefined
  if (known === undefined) return { failure: "unsupported-option" as const, note: `the assertion "${name}"` }
  const converted = assertionValue(name, value)
  if (isFailure(converted)) return converted
  ;(properties === undefined && known.target === "keys" ? split.keys : split.node)[known.native] = converted
  return undefined
}

/** The checks of an `assertions` object on a subject (`properties`: members, else the node and its keys). */
const assertionChecks = (assertions: unknown, properties: readonly string[] | undefined): Check[] | Failure => {
  if (!isPlainObject(assertions) || Object.keys(assertions).length === 0)
    return { failure: "unsupported-option", note: "a rule without assertions" }
  const split: Split = { node: {}, keys: {}, required: [] }
  for (const [name, value] of Object.entries(assertions)) {
    const failure = addAssertion(split, name, value, properties)
    if (failure !== undefined) return failure
  }
  const { node, keys, required } = split
  if (properties !== undefined) return [...properties.map((field) => ({ field, ...node })), ...required]
  return [
    ...(Object.keys(node).length > 0 ? [node] : []),
    ...(Object.keys(keys).length > 0 ? [{ keys: true, ...keys }] : []),
    ...required,
  ]
}

const propertiesOf = (property: unknown): readonly string[] | undefined | Failure => {
  if (property === undefined) return undefined
  if (typeof property === "string") return [property]
  if (Array.isArray(property) && property.every((item) => typeof item === "string")) return property
  return { failure: "unsupported-option", note: "a subject property that is not a name or a list of names" }
}

/** The `when` checks of a subject's parent-key filters. */
const keyFilters = (subject: Data): Check[] | Failure => {
  const checks: Check[] = []
  if (Array.isArray(subject["filterInParentKeys"])) checks.push({ field: "@key", enum: subject["filterInParentKeys"] })
  if (Array.isArray(subject["filterOutParentKeys"]))
    checks.push({ not: { field: "@key", enum: subject["filterOutParentKeys"] } })
  const keys = subject["matchParentKeys"]
  if (typeof keys === "string") {
    const pattern = nativePattern(keys)
    if (pattern === undefined)
      return { failure: "unsupported-option", note: `the regular expression ${JSON.stringify(keys)}` }
    checks.push({ field: "@key", pattern })
  }
  return checks
}

/** The checks of a subject with assertions (`where` items and the rule itself). */
const subjectChecks = (subject: Data, assertions: unknown): { when: Check[]; checks: Check[] } | Failure => {
  const unknown = Object.keys(subject).find((key) => !SUBJECT_MEMBERS.includes(key))
  if (unknown !== undefined) return { failure: "unsupported-option", note: `the subject member "${unknown}"` }
  const properties = propertiesOf(subject["property"])
  if (isFailure(properties)) return properties
  const checks = assertionChecks(assertions, properties)
  if (isFailure(checks)) return checks
  const when = keyFilters(subject)
  return isFailure(when) ? when : { when, checks }
}

const whereChecks = (where: unknown, type: unknown): Check[] | Failure => {
  if (where === undefined) return []
  if (!Array.isArray(where)) return { failure: "unsupported-option", note: "a where that is not a list" }
  const checks: Check[] = []
  for (const item of where) {
    const subject = isPlainObject(item) && isPlainObject(item["subject"]) ? item["subject"] : undefined
    if (subject === undefined || subject["type"] !== type)
      return { failure: "unsupported-path", note: "a where condition on another node than the subject" }
    const converted = subjectChecks(subject, getProp(item, "assertions"))
    if (isFailure(converted)) return converted
    checks.push(...converted.when, ...converted.checks)
  }
  return checks
}

/** The kinds of a node type in the given API types. */
const kindsOf = (mapping: Mapping, type: unknown, families: readonly string[] | undefined): string[] | Failure => {
  const kinds = typeof type === "string" ? mapping.kindsOf(type) : undefined
  if (kinds === undefined) return { failure: "unsupported-path", note: `the node type ${JSON.stringify(type)}` }
  const prefixes = (families ?? Object.keys(PREFIXES)).map((family) => PREFIXES[family] ?? "")
  const kept = kinds.filter((kind) => prefixes.some((prefix) => prefix !== "" && kind.startsWith(prefix)))
  return kept.length === 0
    ? { failure: "unsupported-path", note: `the node type "${String(type)}" in this version` }
    : kept
}

/** The native severity of a rule's severity (`error`, reported, for an unknown one). */
const severityOf = (severity: unknown, issues: Issue[]): string => {
  const native = typeof severity === "string" ? ASSERTION_SEVERITIES[severity] : undefined
  if (native === undefined)
    issues.push({ reason: "unsupported-option", note: `the severity ${JSON.stringify(severity)}` })
  return native ?? "error"
}

/** The members around the checks: description, message, severity, formats; their issues. */
const membersOf = (rule: Data, section: { readonly formats: readonly string[] } | undefined, issues: Issue[]) => {
  const native: Record<string, unknown> =
    typeof rule["description"] === "string" ? { description: rule["description"] } : {}
  if (typeof rule["message"] === "string") {
    const converted = convertMessage(rule["message"], ASSERTION_PLACEHOLDERS)
    if (converted.dropped.length > 0)
      issues.push({ reason: "unsupported-message", note: `the placeholders ${converted.dropped.join(", ")}` })
    native["message"] = converted.message
  }
  native["severity"] = severityOf(rule["severity"] ?? "error", issues)
  if (section !== undefined && section.formats.length > 0) native["formats"] = section.formats
  if (rule["suggest"] !== undefined) issues.push({ reason: "unsupported-option", note: "suggest" })
  return native
}

/** Converts a configurable rule; `families`/`formats`: the version section it is written in. */
export const convertConfigurable = (
  mapping: Mapping,
  rule: Data,
  section?: { readonly families: readonly string[]; readonly formats: readonly string[] },
): ConfigurableConversion => {
  const subject = isPlainObject(rule["subject"]) ? rule["subject"] : undefined
  if (subject === undefined) return { failure: "unsupported-path", note: "a rule without a subject" }
  const kinds = kindsOf(mapping, subject["type"], section?.families)
  if (isFailure(kinds)) return kinds
  const own = subjectChecks(subject, rule["assertions"])
  if (isFailure(own)) return own
  const where = whereChecks(rule["where"], subject["type"])
  if (isFailure(where)) return where
  const issues: Issue[] = []
  const when = [...own.when, ...where]
  const native: NativeRule = {
    ...membersOf(rule, section, issues),
    on: kinds.length === 1 ? kinds[0] : kinds,
    ...(when.length > 0 ? { when } : {}),
    // oxlint-disable-next-line unicorn/no-thenable -- the rule member `then`
    then: own.checks.length === 1 ? own.checks[0] : own.checks,
  }
  return { rule: native, issues }
}
