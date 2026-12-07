// spectral-ruleset-migrator transformers/rules.ts and the parts of formats.ts for rules: renamed OpenAPI rules,
// function names turned into functions (Spectral's core functions first, then the ruleset's own), formats.

import { isObject, objectFromEntries, type RuleFunction } from "../../core/index.ts"
import { coreFunctions } from "../../rules/functions.ts"
import { formatsNamed } from "./formats.ts"

/** Rules spectral-rulesets renamed; a severity (not a definition) written for the old name moves to the new one. */
const REPLACEMENTS: Readonly<Record<string, string>> = {
  "operation-2xx-response": "operation-default-response",
  "oas3-unused-components-schema": "oas3-unused-components",
  "oas2-valid-parameter-example": "oas2-valid-schema-example",
  "oas2-valid-response-schema-example": "oas2-valid-schema-example",
  "oas2-valid-definition-example": "oas2-valid-schema-example",
  "oas2-valid-response-example": "oas2-valid-media-example",
  "oas3-valid-oas-parameter-example": "oas3-valid-media-example",
  "oas3-valid-oas-content-example": "oas3-valid-media-example",
  "oas3-valid-oas-header-example": "oas3-valid-media-example",
  "oas3-valid-header-schema-example": "oas3-valid-schema-example",
  "oas3-valid-parameter-schema-example": "oas3-valid-schema-example",
}

const SEVERITIES: Readonly<Record<string, number>> = { error: 0, warn: 1, info: 2, hint: 3, off: -1 }

const severityOf = (value: string): number | undefined => {
  const number = Number(value)
  if (!Number.isNaN(number)) return number
  return Object.hasOwn(SEVERITIES, value) ? SEVERITIES[value] : undefined
}

/** The migrator's `max`: the more severe of two severities, ignoring `off` on the right. */
const maxSeverity = (left: string, right: string): string => {
  const l = severityOf(left)
  const r = severityOf(right)
  if (r === -1) return left
  return l !== undefined && r !== undefined && l > r ? right : left
}

/** `String(value)` of a rule entry that is not an object. */
const scalarText = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : "undefined"

const replacementOf = (name: string): string | undefined =>
  Object.hasOwn(REPLACEMENTS, name) ? REPLACEMENTS[name] : undefined

/** The rules with renamed entries, in the order the migrator keeps (a renamed entry takes the old one's place). */
export const renameRules = (rules: Readonly<Record<string, unknown>>): Record<string, unknown> => {
  const values = new Map(Object.entries(rules))
  const order: string[] = []
  for (const [key, value] of Object.entries(rules)) {
    const target = replacementOf(key)
    if (target === undefined || typeof value === "object") {
      order.push(key)
      continue
    }
    const existing = values.get(target)
    values.set(target, existing === undefined ? value : maxSeverity(scalarText(value), scalarText(existing)))
    values.delete(key)
    order.push(target)
  }
  return objectFromEntries([...new Set(order)].map((key) => [key, values.get(key)]))
}

/** Custom functions declared by one ruleset file, by name. */
export type FunctionScope = ReadonlyMap<string, unknown>

const KNOWN: ReadonlyMap<string, RuleFunction> = new Map(Object.entries(coreFunctions))

/** A `then.function` name: a core function, the ruleset's function, or undefined ("Function is not defined"). */
const functionNamed = (name: unknown, scope: FunctionScope): unknown => {
  if (typeof name !== "string") throw new TypeError(`${String(name)} is not a string`)
  return KNOWN.get(name) ?? scope.get(name)
}

const migrateThenItem = (item: unknown, scope: FunctionScope): unknown => {
  if (!isObject(item) || !("function" in item)) return item
  return { ...item, function: functionNamed(item["function"], scope) }
}

const migrateThen = (then: unknown, scope: FunctionScope): unknown =>
  Array.isArray(then) ? then.map((item: unknown) => migrateThenItem(item, scope)) : migrateThenItem(then, scope)

const migrateRule = (rule: unknown, scope: FunctionScope): unknown => {
  if (!isObject(rule)) return rule
  const out: Record<string, unknown> = { ...rule }
  if ("formats" in rule) out["formats"] = formatsNamed(rule["formats"])
  // oxlint-disable-next-line unicorn/no-thenable -- Spectral's rule member `then`
  if ("then" in rule) out["then"] = migrateThen(rule["then"], scope)
  return out
}

/** The `rules` of a ruleset or an override, with functions and formats resolved. */
export const migrateRules = (rules: unknown, scope: FunctionScope): unknown => {
  if (!isObject(rules)) return rules
  return objectFromEntries(Object.entries(rules).map(([name, rule]) => [name, migrateRule(rule, scope)]))
}
