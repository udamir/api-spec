// One compiler per assertion keyword: checks the keyword's value (the loader's JSON Schema of `aspec-lint.yaml` checks
// it first; converters that build checks in memory get the same errors) and builds the native assertion.

import { isPlainObject } from "../../core/index.ts"
import { memberAssertion, presenceAssertion, type MemberKeyword, type PresenceKeyword } from "./basic.ts"
import {
  formatAssertion,
  refAssertion,
  referencesAssertion,
  schemaAssertion,
  schemaIssue,
  uniqueAssertion,
} from "./document.ts"
import { parsePattern } from "./patterns.ts"
import { countAssertion, definedAtAssertion, isCountOptions } from "./structure.ts"
import { AssertionDefinitionError, type Assertion } from "./types.ts"
import {
  casingAssertion,
  constAssertion,
  containsAssertion,
  disallowedAssertion,
  enumAssertion,
  lengthAssertion,
  maxLengthAssertion,
  minLengthAssertion,
  patternAssertion,
  patternRegExp,
  sortOrderAssertion,
  type CasingOptions,
  type LengthRange,
  type SortOrder,
} from "./values.ts"
import {
  CANONICAL_KINDS,
  CASINGS,
  FORMAT_KINDS,
  REFERENCE_STATES,
  STRING_FORMATS,
  type AssertionKeyword,
} from "./vocabulary.ts"

/** What a keyword compiler gets besides the value. */
export interface KeywordContext {
  readonly keyword: string
  readonly path: readonly (string | number)[]
  /** A new id for a stateful assertion (`unique`, `definedAt`). */
  readonly nextId: () => number
  /** The check's `message` (`definedAt` reports after the walk, so it applies the message itself). */
  readonly message?: string | undefined
}

type Compiler = (value: unknown, context: KeywordContext) => Assertion

const invalid = (context: KeywordContext, expected: string): AssertionDefinitionError =>
  new AssertionDefinitionError(`"${context.keyword}" must be ${expected}`, context.path)

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string")

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0

const oneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === "string" && values.some((item) => item === value)

const presence =
  (keyword: PresenceKeyword): Compiler =>
  (value, context) => {
    if (typeof value !== "boolean") throw invalid(context, "a boolean")
    return presenceAssertion(keyword, value)
  }

const members =
  (keyword: MemberKeyword): Compiler =>
  (value, context) => {
    if (!isStringList(value) || value.length < 2) throw invalid(context, "a list of at least two member names")
    return memberAssertion(keyword, value)
  }

/** A regular expression (`/source/flags`, or a source compiled with the `u` flag), checked to compile. */
const regExpText = (value: unknown, context: KeywordContext): string => {
  if (typeof value !== "string") throw invalid(context, "a regular expression (string)")
  try {
    patternRegExp(value)
  } catch (error) {
    /* v8 ignore next -- RegExp throws SyntaxError only */
    const reason = error instanceof Error ? error.message : String(error)
    throw invalid(context, `a valid regular expression (${reason})`)
  }
  return value
}

const pattern =
  (negated: boolean): Compiler =>
  (value, context) =>
    patternAssertion(regExpText(value, context), negated)

const isCasingOptions = (value: unknown): value is CasingOptions =>
  isPlainObject(value) &&
  oneOf(CASINGS, value["type"]) &&
  (value["digits"] === undefined || typeof value["digits"] === "boolean") &&
  Object.keys(value).every((key) => key === "type" || key === "digits")

const casing: Compiler = (value, context) => {
  if (oneOf(CASINGS, value)) return casingAssertion({ type: value })
  if (!isCasingOptions(value)) throw invalid(context, `one of ${CASINGS.join(", ")} or { type, digits }`)
  return casingAssertion(value)
}

const values =
  (build: (list: readonly unknown[]) => Assertion): Compiler =>
  (value, context) => {
    if (!Array.isArray(value)) throw invalid(context, "a list of values")
    return build(value)
  }

const count =
  (build: (n: number) => Assertion): Compiler =>
  (value, context) => {
    if (!isCount(value)) throw invalid(context, "a non-negative integer")
    return build(value)
  }

const isRange = (value: unknown): value is LengthRange => {
  if (!isPlainObject(value) || Object.keys(value).length === 0) return false
  const { min, max } = value
  return (
    Object.entries(value).every(([key, item]) => (key === "min" || key === "max") && isCount(item)) &&
    (typeof min !== "number" || typeof max !== "number" || min <= max)
  )
}

const length: Compiler = (value, context) => {
  if (!isCount(value) && !isRange(value))
    throw invalid(context, "a non-negative integer or { min, max } with min <= max")
  return lengthAssertion(value)
}

const choice =
  <T extends string>(choices: readonly T[], build: (value: T, context: KeywordContext) => Assertion): Compiler =>
  (value, context) => {
    if (!oneOf(choices, value)) throw invalid(context, `one of ${choices.join(", ")}`)
    return build(value, context)
  }

const schema: Compiler = (value, context) => {
  if (!isPlainObject(value)) throw invalid(context, "a JSON Schema object")
  const issue = schemaIssue(value)
  if (issue !== undefined) throw invalid(context, `a valid JSON Schema (${issue})`)
  return schemaAssertion(value)
}

const isSortOrder = (value: unknown): value is SortOrder =>
  isPlainObject(value) &&
  oneOf(["asc", "desc"], value["direction"]) &&
  (value["property"] === undefined || typeof value["property"] === "string")

const sortOrder: Compiler = (value, context) => {
  if (oneOf(["asc", "desc"], value)) return sortOrderAssertion({ direction: value })
  if (!isSortOrder(value)) throw invalid(context, `"asc", "desc" or { direction, property }`)
  return sortOrderAssertion(value)
}

const ref: Compiler = (value, context) => refAssertion(typeof value === "boolean" ? value : regExpText(value, context))

/** Kinds and labels a `unique` assertion can be scoped to. */
const SCOPES: ReadonlySet<string> = new Set<string>([...CANONICAL_KINDS, ...FORMAT_KINDS])

const unique: Compiler = (value, context) => {
  if (typeof value !== "string" || !SCOPES.has(value)) throw invalid(context, "a kind or a canonical kind")
  return uniqueAssertion(value, context.nextId())
}

const definedAt: Compiler = (value, context) => {
  if (typeof value !== "string" || value === "") throw invalid(context, "a path pattern")
  parsePattern(value, context.path)
  return definedAtAssertion(value, context.nextId(), context.message)
}

const places: Compiler = (value, context) => {
  if (!isCountOptions(value)) throw invalid(context, "{ path, min, max } with a path pattern and at least one bound")
  parsePattern(value.path, [...context.path, "path"])
  return countAssertion(value)
}

/** The compiler of every assertion keyword. */
export const KEYWORDS: Readonly<Record<AssertionKeyword, Compiler>> = {
  defined: presence("defined"),
  undefined: presence("undefined"),
  truthy: presence("truthy"),
  falsy: presence("falsy"),
  nonEmpty: presence("nonEmpty"),
  or: members("or"),
  xor: members("xor"),
  requireAll: members("requireAll"),
  mutuallyExclusive: members("mutuallyExclusive"),
  mutuallyRequired: members("mutuallyRequired"),
  pattern: pattern(false),
  notPattern: pattern(true),
  casing,
  enum: values(enumAssertion),
  const: (value) => constAssertion(value),
  disallowed: values(disallowedAssertion),
  minLength: count(minLengthAssertion),
  maxLength: count(maxLengthAssertion),
  length,
  format: choice(STRING_FORMATS, (format) => formatAssertion(format)),
  schema,
  contains: values(containsAssertion),
  sortOrder,
  ref,
  references: choice(REFERENCE_STATES, (state) => referencesAssertion(state)),
  unique,
  definedAt,
  count: places,
}
