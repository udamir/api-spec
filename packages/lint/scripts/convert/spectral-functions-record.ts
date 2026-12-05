// Serialization of recorded core-function cases (values that JSON cannot hold are tagged) and the evaluation of
// the upstream assertions against Spectral 6.17.1's outcome, for spectral-functions-convert.ts.

import type { Assertion, Spy } from "./spectral-functions-jest.ts"
import type { Result } from "./spectral-rulesets-oracle.ts"
import { equals } from "./spectral-rulesets-oracle.ts"

export type Outcome = { readonly results: readonly Result[] } | { readonly error: unknown }

export interface Case {
  readonly file: string
  readonly test: string
  readonly function: string
  readonly rule: Record<string, unknown>
  readonly input: {
    readonly text: string | null
    readonly parser: "json" | "yaml"
    readonly sourceless: boolean
    readonly dataOverride: boolean
  }
  readonly assertions: Assertion[]
  outcome: Outcome
}

interface Encoded {
  readonly value: unknown
  /** The value holds something a JSON or YAML ruleset cannot express (a RegExp or a function). */
  readonly special: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

const encodeError = (error: Error): Encoded => {
  const own = encodeObject(Object.fromEntries(Object.entries(error)))
  const errors = "errors" in error && Array.isArray(error.errors) ? encodeArray(error.errors).value : undefined
  return {
    value: { $error: error.name, message: error.message, ...(own.value as object), ...(errors ? { errors } : {}) },
    special: false,
  }
}

const encodeArray = (values: readonly unknown[]): Encoded => {
  const items = values.map(encode)
  return { value: items.map((i) => i.value), special: items.some((i) => i.special) }
}

const encodeObject = (value: Record<string, unknown>): Encoded => {
  const entries = Object.entries(value).map(([k, v]) => [k, encode(v)] as const)
  return {
    value: Object.fromEntries(entries.map(([k, v]) => [k, v.value])),
    special: entries.some(([, v]) => v.special),
  }
}

/** JSON-ready value: RegExps become `{ "$regexp": "/x/g" }`, functions `{ "$function": name, "source": ... }`. */
export const encode = (value: unknown): Encoded => {
  if (value instanceof RegExp) return { value: { $regexp: String(value) }, special: true }
  if (typeof value === "function") return { value: { $function: value.name, source: String(value) }, special: true }
  if (value instanceof Error) return encodeError(value)
  if (Array.isArray(value)) return encodeArray(value)
  if (isRecord(value)) return encodeObject(value)
  return { value, special: false }
}

const projected = (outcome: Outcome): unknown[] | undefined =>
  "results" in outcome
    ? outcome.results.filter((r) => r.code === "my-rule").map((r) => ({ path: r.path, message: r.message }))
    : undefined

const errorOf = (outcome: Outcome): Error | undefined =>
  "error" in outcome && outcome.error instanceof Error ? outcome.error : undefined

const throwsLike = (error: Error | undefined, expected: unknown): boolean => {
  if (error === undefined) return false
  if (typeof expected === "string") return error.message.includes(expected)
  if (expected instanceof RegExp) return expected.test(error.message)
  if (expected instanceof Error) return error.message === expected.message
  return true
}

const plainError = (error: unknown): unknown =>
  error instanceof Error
    ? { ...Object.fromEntries(Object.entries(error)), message: error.message, name: error.name }
    : error

/** spectral-test-utils' `toThrowAggregateError`: same message and the same errors (own members, message, name). */
const throwsAggregate = (error: Error | undefined, expected: unknown): boolean => {
  if (!(error instanceof AggregateError) || !(expected instanceof AggregateError)) return false
  return error.message === expected.message && equals(expected.errors.map(plainError), error.errors.map(plainError))
}

const isSpy = (value: unknown): value is Spy => isRecord(value) && Array.isArray(value["calls"])

type Check = (outcome: Outcome, expected: unknown, subject: unknown) => boolean

const CHECKS: Readonly<Record<string, Check>> = {
  toEqual: (o, e) => equals(e, projected(o)),
  toStrictEqual: (o, e) => equals(e, projected(o)),
  toContainEqual: (o, e) => (projected(o) ?? []).some((p) => equals(e, p)),
  toHaveLength: (o, e) => projected(o)?.length === e,
  toBeInstanceOf: (o, e) => e === Array && projected(o) !== undefined,
  "resolves.toBeInstanceOf": (o, e) => e === Array && projected(o) !== undefined,
  "rejects.toThrow": (o, e) => throwsLike(errorOf(o), e),
  "rejects.toThrowAggregateError": (o, e) => throwsAggregate(errorOf(o), e),
  "not.toHaveBeenCalled": (_o, _e, subject) => isSpy(subject) && subject.calls.length === 0,
}

const holds = (assertion: Assertion, outcome: Outcome): boolean | undefined =>
  CHECKS[assertion.matcher]?.(outcome, assertion.expected, assertion.subject)

const subjectName = (assertion: Assertion): string | undefined =>
  isSpy(assertion.subject) ? "console.warn" : undefined

/** The upstream assertions as JSON, Spectral's outcome, and the first assertion Spectral's outcome breaks. */
export const evaluate = (record: Case) => {
  const outcome = record.outcome
  const recorded = record.assertions.map((assertion) => {
    const subject = subjectName(assertion)
    return {
      matcher: assertion.matcher,
      ...(subject === undefined ? {} : { subject }),
      ...(assertion.expected === undefined ? {} : { expected: encode(assertion.expected).value }),
    }
  })
  const broken = record.assertions.findIndex((a) => holds(a, outcome) !== true)
  const spectral = "results" in outcome ? { results: outcome.results } : { error: encode(outcome.error).value }
  const divergence =
    broken < 0
      ? undefined
      : `assertion ${broken} (${record.assertions[broken]?.matcher ?? ""}) does not hold for Spectral 6.17.1`
  return { assertions: recorded, spectral, divergence }
}
