// A rule written with `given`/`then` as native declarative rules: aliases expanded (a scoped alias gives one native
// rule per group of formats), every `given` lowered to a path pattern with `when` checks, every `then` item converted
// to a check, `formats` to API types (the `paths` keys) and native format names, `resolved: false` to the written
// tree, the message template to native placeholders. A rule converts only when every part does; parts that convert
// approximately are listed as issues.

import { codePointCompare, isPlainObject } from "../../core/index.ts"
import { RULESET_FORMATS, RULESET_PLACEHOLDERS, RULESET_SEVERITIES } from "../mapping/tools.ts"
import { lowerPath } from "../paths/lower.ts"
import type { NativeRule, Reason } from "../types.ts"
import { convertThen, type Check, type Issue } from "./functions.ts"
import { convertMessage } from "./messages.ts"

/** What a ruleset gives its rules: its aliases and formats. */
export interface RulesetScope {
  readonly aliases: Readonly<Record<string, unknown>>
  readonly formats: readonly string[] | undefined
}

/** A converted rule: native declarative rules by name, a catalog rule that stands for it, or the failure. */
/** A rule converted to native declarative rules (by name), with what converted only approximately. */
export interface DeclarativeConversion {
  readonly rules: readonly (readonly [string, NativeRule])[]
  readonly issues: readonly Issue[]
}

export type GivenThenConversion =
  | DeclarativeConversion
  | { readonly catalog: string; readonly note: string }
  | { readonly failure: Reason; readonly note: string }

/** One expanded `given` expression, with the formats of the scoped alias it came from. */
interface Target {
  readonly expression: string
  readonly formats?: readonly string[]
}

type Failure = { readonly failure: Reason; readonly note: string }

const isFailure = (value: object): value is Failure => "failure" in value

const ALIAS = /^#([A-Za-z0-9_-]+)(.*)$/s
const MAX_ALIAS_DEPTH = 8

const stringList = (value: unknown): readonly string[] | undefined =>
  typeof value === "string"
    ? [value]
    : Array.isArray(value) && value.every((item) => typeof item === "string")
      ? value
      : undefined

/** The targets of a scoped alias (`targets: [{ formats, given }]`). */
const scopedTargets = (value: Readonly<Record<string, unknown>>, rest: string, depth: number): Target[] | Failure => {
  const targets = value["targets"]
  if (!Array.isArray(targets)) return { failure: "unsupported-path", note: "an alias without targets" }
  const out: Target[] = []
  for (const target of targets) {
    const given = stringList(getMember(target, "given"))
    const formats = stringList(getMember(target, "formats"))
    if (given === undefined || formats === undefined)
      return { failure: "unsupported-path", note: "an alias target without given or formats" }
    for (const expression of given) {
      const expanded = expand(`${expression}${rest}`, {}, depth + 1)
      if (isFailure(expanded)) return expanded
      out.push(...expanded.map((item) => ({ expression: item.expression, formats })))
    }
  }
  return out
}

const getMember = (value: unknown, key: string): unknown => (isPlainObject(value) ? value[key] : undefined)

/** Expands every expression of a list (with the aliases of `aliases`). */
const expandAll = (
  expressions: readonly string[],
  rest: string,
  aliases: Readonly<Record<string, unknown>>,
  depth: number,
) => {
  const out: Target[] = []
  for (const item of expressions) {
    const expanded = expand(`${item}${rest}`, aliases, depth + 1)
    if (isFailure(expanded)) return expanded
    out.push(...expanded)
  }
  return out
}

/** Expands the aliases of one expression. */
function expand(expression: string, aliases: Readonly<Record<string, unknown>>, depth = 0): Target[] | Failure {
  const match = ALIAS.exec(expression)
  if (match === null) return [{ expression }]
  const [, name = "", rest = ""] = match
  if (depth >= MAX_ALIAS_DEPTH) return { failure: "unsupported-path", note: `the alias "#${name}" refers to itself` }
  const value = Object.hasOwn(aliases, name) ? aliases[name] : undefined
  if (isPlainObject(value)) return scopedTargets(value, rest, depth)
  const given = stringList(value)
  if (given === undefined) return { failure: "unsupported-path", note: `the unknown alias "#${name}"` }
  return expandAll(given, rest, aliases, depth)
}

/** The API types and native format names of formats, and the formats with no native counterpart. */
const formatsOf = (formats: readonly string[] | undefined) => {
  if (formats === undefined)
    return { families: ["arazzo", "asyncapi", "openapi"], native: [], unknown: [], wider: [] as string[] }
  const families = new Set<string>()
  const native = new Set<string>()
  const unknown: string[] = []
  const wider: string[] = []
  for (const name of formats) {
    const known = Object.hasOwn(RULESET_FORMATS, name) ? RULESET_FORMATS[name] : undefined
    if (known === undefined) unknown.push(name)
    else {
      families.add(known.family)
      for (const format of known.formats) native.add(format)
      if (known.wider === true) wider.push(name)
    }
  }
  return { families: [...families].sort(codePointCompare), native: [...native], unknown, wider }
}

/** The positions of the targets (pattern → `when` checks), or the failure. */
const positionsOf = (
  targets: readonly Target[],
  step: string | undefined,
): { readonly positions: Map<string, readonly Check[]> } | Failure => {
  const positions = new Map<string, readonly Check[]>()
  for (const target of targets) {
    const lowered = lowerPath(target.expression)
    if ("failure" in lowered) return { failure: "unsupported-path", note: lowered.failure }
    const { pattern, when } = lowered.path
    const key = step === undefined ? pattern : `${pattern === "/" ? "" : pattern}/${step}`
    const earlier = positions.get(key)
    if (earlier !== undefined && JSON.stringify(earlier) !== JSON.stringify(when))
      return { failure: "unsupported-path", note: `two targets of "${key}" with different filters` }
    positions.set(key, when)
  }
  return { positions }
}

/** The `then` checks of a rule, the step its positions need, and their issues. */
const thenOf = (then: unknown, keys: boolean) => {
  const items = Array.isArray(then) ? then : [then]
  const checks: Check[] = []
  const issues: Issue[] = []
  const steps = new Set<string | undefined>()
  for (const item of items) {
    const converted = convertThen(item, keys)
    if ("catalog" in converted)
      return items.length === 1 ? converted : { failure: "unsupported-option" as const, note: converted.note }
    if ("failure" in converted) return converted
    checks.push(converted.check)
    issues.push(...converted.issues)
    steps.add(converted.step)
  }
  if (steps.size > 1) return { failure: "unsupported-path" as const, note: "then items that check different places" }
  return { checks, issues, step: [...steps][0] }
}

/** Whether the targets end with `~` (all or none). */
const keysOf = (targets: readonly Target[]): boolean | Failure => {
  const ends = new Set(targets.map((target) => /~\s*$/.test(target.expression)))
  return ends.size > 1 ? { failure: "unsupported-path", note: `"~" in some targets only` } : ends.has(true)
}

/** The members around the paths: description, message, severity, formats, follow, documentation. */
const membersOf = (rule: Readonly<Record<string, unknown>>, issues: Issue[]): Record<string, unknown> => {
  const members: Record<string, unknown> = {}
  if (typeof rule["description"] === "string") members["description"] = rule["description"]
  if (typeof rule["message"] === "string") {
    const converted = convertMessage(rule["message"], RULESET_PLACEHOLDERS)
    if (converted.dropped.length > 0)
      issues.push({ reason: "unsupported-message", note: `the placeholders ${converted.dropped.join(", ")}` })
    members["message"] = converted.message
  }
  const severity = rule["severity"] ?? "warn"
  const native =
    typeof severity === "string" || typeof severity === "number" || typeof severity === "boolean"
      ? RULESET_SEVERITIES[String(severity)]
      : undefined
  if (native === undefined)
    issues.push({ reason: "unsupported-option", note: `the severity ${JSON.stringify(severity)}` })
  members["severity"] = native ?? "warn"
  return members
}

/** The `when` member of a position. */
const position = (when: readonly Check[]) => (when.length === 0 ? {} : { when })

/** The targets of a rule's `given`, grouped by the formats of the scoped alias they came from. */
const targetGroups = (given: readonly string[], scope: RulesetScope): Map<string, Target[]> | Failure => {
  const groups = new Map<string, Target[]>()
  for (const expression of given) {
    const expanded = expand(expression, scope.aliases)
    if (isFailure(expanded)) return expanded
    for (const target of expanded) {
      const key = target.formats === undefined ? "" : target.formats.join(",")
      groups.set(key, [...(groups.get(key) ?? []), target])
    }
  }
  return groups
}

interface Then {
  readonly checks: readonly Check[]
  readonly step: string | undefined
}

/** The formats of a group of targets (reporting the unknown ones). */
const groupFormats = (
  group: readonly Target[],
  context: { readonly formats: readonly string[] | undefined; readonly issues: Issue[] },
) => {
  const formats = formatsOf(group[0]?.formats ?? context.formats)
  if (formats.unknown.length > 0)
    context.issues.push({ reason: "unsupported-option", note: `the formats ${formats.unknown.join(", ")}` })
  if (formats.wider.length > 0)
    context.issues.push({
      reason: "unsupported-option",
      note: `the formats ${formats.wider.join(", ")} (written as their major version: ${formats.native.join(", ")})`,
    })
  return formats
}

/** The native rule of one group of targets. */
const groupRule = (
  rule: Readonly<Record<string, unknown>>,
  group: readonly Target[],
  then: Then,
  context: { readonly formats: readonly string[] | undefined; readonly issues: Issue[] },
): NativeRule | Failure => {
  const formats = groupFormats(group, context)
  if (formats.families.length === 0)
    return { failure: "unsupported-option", note: "no format with a native counterpart" }
  const positions = positionsOf(group, then.step)
  if (isFailure(positions)) return positions
  const tree = Object.fromEntries([...positions.positions].map(([pattern, when]) => [pattern, position(when)] as const))
  return {
    ...membersOf(rule, context.issues),
    ...(formats.native.length > 0 ? { formats: formats.native } : {}),
    ...(rule["resolved"] === false ? {} : { follow: "resolved" }),
    paths: Object.fromEntries(formats.families.map((family) => [family, tree])),
    // oxlint-disable-next-line unicorn/no-thenable -- the rule member `then`
    then: then.checks.length === 1 ? then.checks[0] : then.checks,
    ...(typeof rule["documentationUrl"] === "string" ? { documentationUrl: rule["documentationUrl"] } : {}),
  }
}

/** Converts a rule (`name`, its definition) of a ruleset. */
export const convertGivenThen = (
  name: string,
  rule: Readonly<Record<string, unknown>>,
  scope: RulesetScope,
): GivenThenConversion => {
  const given = stringList(rule["given"])
  if (given === undefined || given.length === 0) return { failure: "unsupported-path", note: "a rule without given" }
  const groups = targetGroups(given, scope)
  if (isFailure(groups)) return groups
  const keys = keysOf([...groups.values()].flat())
  if (typeof keys !== "boolean") return keys
  const then = thenOf(rule["then"], keys)
  if ("catalog" in then || "failure" in then) return then
  const formats = stringList(rule["formats"]) ?? scope.formats
  return groupRules(name, rule, groups, { checks: then, formats })
}

/** The native rules of every group of targets (named after the group's formats when there are several). */
const groupRules = (
  name: string,
  rule: Readonly<Record<string, unknown>>,
  groups: ReadonlyMap<string, readonly Target[]>,
  given: {
    readonly checks: Then & { readonly issues: readonly Issue[] }
    readonly formats: readonly string[] | undefined
  },
): GivenThenConversion => {
  const issues: Issue[] = [...given.checks.issues]
  const context = { formats: given.formats, issues }
  const rules: (readonly [string, NativeRule])[] = []
  for (const [key, group] of groups) {
    const native = groupRule(rule, group, given.checks, context)
    if (isFailure(native)) return native
    rules.push([groups.size === 1 ? name : `${name}-${key.replaceAll(",", "-")}`, native])
  }
  return { rules, issues: dedupe(issues) }
}

const dedupe = (issues: readonly Issue[]): Issue[] => {
  const seen = new Set<string>()
  return issues.filter((issue) => {
    const key = `${issue.reason}\0${issue.note}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
