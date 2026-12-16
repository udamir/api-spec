// A `then` item of a given/then rule (`field`, `function`, `functionOptions`) as a check of a native declarative rule:
// the subject (`field` as a member path, `@key` as the object's keys, the matched key when the path ends with `~`) and
// the assertions of the core function's meaning. A function that is not a core function is custom code.

import { isPlainObject } from "../../core/index.ts"
import { CORE_FUNCTIONS, FUNCTION_CASINGS, FUNCTION_OPTIONS, type CoreFunction } from "../mapping/tools.ts"
import type { Reason } from "../types.ts"
import { nativePattern } from "./patterns.ts"

export type Check = Readonly<Record<string, unknown>>

/** Something that converted only approximately. */
export interface Issue {
  readonly reason: Reason
  readonly note: string
}

/** A converted `then` item: its check, a path step the position needs (`/*`), and its approximations. */
export interface ConvertedThen {
  readonly check: Check
  readonly step?: string
  readonly issues: readonly Issue[]
}

/** A `then` item that does not convert, or one that a catalog rule stands for. */
export type ThenFailure =
  | { readonly failure: Reason; readonly note: string }
  | { readonly catalog: string; readonly note: string }

type Options = Readonly<Record<string, unknown>>

const isCore = (name: string): name is CoreFunction => CORE_FUNCTIONS.some((core) => core === name)

const optionIssue = (name: string, option: string): Issue => ({
  reason: "unsupported-option",
  note: `the option "${option}" of ${name} has no native counterpart`,
})

/** The assertions of a function call, or the failure. */
type Assertions =
  | { readonly assertions: Check; readonly issues?: readonly Issue[]; readonly step?: string }
  | ThenFailure

const casingOf = (options: Options): Assertions => {
  const type = options["type"]
  const native = typeof type === "string" && Object.hasOwn(FUNCTION_CASINGS, type) ? FUNCTION_CASINGS[type] : undefined
  if (native === undefined) return { failure: "unsupported-option", note: `the casing type ${JSON.stringify(type)}` }
  if (options["separator"] !== undefined)
    return { failure: "unsupported-option", note: `the casing option "separator" has no native counterpart` }
  return { assertions: { casing: options["disallowDigits"] === true ? { type: native, digits: false } : native } }
}

const patternOf = (options: Options): Assertions => {
  const assertions: Record<string, unknown> = {}
  for (const [option, assertion] of [
    ["match", "pattern"],
    ["notMatch", "notPattern"],
  ] as const) {
    const text = options[option]
    if (typeof text !== "string") continue
    const native = nativePattern(text)
    if (native === undefined)
      return { failure: "unsupported-option", note: `the regular expression ${JSON.stringify(text)}` }
    assertions[assertion] = native
  }
  return Object.keys(assertions).length === 0
    ? { failure: "unsupported-option", note: "pattern needs match or notMatch" }
    : { assertions }
}

const lengthOf = (options: Options): Assertions => {
  const range = Object.fromEntries(
    ["min", "max"].filter((key) => typeof options[key] === "number").map((key) => [key, options[key]]),
  )
  return Object.keys(range).length === 0
    ? { failure: "unsupported-option", note: "length needs min or max" }
    : { assertions: { length: range } }
}

const membersOf = (name: "or" | "xor", options: Options): Assertions => {
  const properties = options["properties"]
  return Array.isArray(properties) && properties.length >= 2 && properties.every((item) => typeof item === "string")
    ? { assertions: { [name]: properties } }
    : { failure: "unsupported-option", note: `${name} needs at least two properties` }
}

const schemaOf = (options: Options): Assertions => {
  const schema = options["schema"]
  if (!isPlainObject(schema)) return { failure: "unsupported-option", note: "schema needs a schema object" }
  const dialect = options["dialect"]
  const issues = [
    ...(dialect === undefined || dialect === "auto" ? [] : [optionIssue("schema", "dialect")]),
    ...(options["allErrors"] === true ? [optionIssue("schema", "allErrors")] : []),
  ]
  return { assertions: { schema }, issues }
}

const alphabeticalOf = (options: Options): Assertions => {
  const keyedBy = options["keyedBy"]
  return {
    assertions: { sortOrder: typeof keyedBy === "string" ? { direction: "asc", property: keyedBy } : "asc" },
    issues: [{ reason: "unsupported-option", note: "the native order is checked on lists only, not on object keys" }],
  }
}

const enumerationOf = (options: Options): Assertions =>
  Array.isArray(options["values"])
    ? { assertions: { enum: options["values"] } }
    : { failure: "unsupported-option", note: "enumeration needs values" }

const FUNCTIONS: Readonly<Record<CoreFunction, (options: Options) => Assertions>> = {
  truthy: () => ({ assertions: { truthy: true } }),
  falsy: () => ({ assertions: { falsy: true } }),
  defined: () => ({ assertions: { defined: true } }),
  undefined: () => ({ assertions: { undefined: true } }),
  pattern: patternOf,
  casing: casingOf,
  enumeration: enumerationOf,
  length: lengthOf,
  alphabetical: alphabeticalOf,
  schema: schemaOf,
  or: (options) => membersOf("or", options),
  xor: (options) => membersOf("xor", options),
  unreferencedReusableObject: () => ({ assertions: { references: "used" }, step: "*" }),
  typedEnum: () => ({
    catalog: "schema-enum-matches-type",
    note: "the catalog rule checks enum values against the type",
  }),
}

const MEMBER_PATH = /^[^.[\]$]+(?:\.[^.[\]]+)*$/

/** The subject of a `then` item: `{}` (the target), a member path, the object's keys, or the matched key. */
const subjectOf = (field: unknown, keys: boolean): Check | ThenFailure => {
  if (field === undefined) return keys ? { field: "@key" } : {}
  if (keys) return { failure: "unsupported-path", note: `a field below a "~" target` }
  if (field === "@key") return { keys: true }
  if (typeof field === "string" && MEMBER_PATH.test(field)) return { field }
  return { failure: "unsupported-path", note: `the field ${JSON.stringify(field)}` }
}

const isFailure = (value: unknown): value is ThenFailure =>
  isPlainObject(value) && ("failure" in value || "catalog" in value)

/** The check of a core function call on a subject, with its issues. */
const callCheck = (name: CoreFunction, options: Options, subject: Check): ConvertedThen | ThenFailure => {
  const converted = FUNCTIONS[name](options)
  if (isFailure(converted)) return converted
  if (converted.step !== undefined && Object.keys(subject).length > 0)
    return { failure: "unsupported-path", note: `${name} on a field` }
  const unknown = Object.keys(options).filter((option) => !FUNCTION_OPTIONS[name].includes(option))
  const issues = [...(converted.issues ?? []), ...unknown.map((option) => optionIssue(name, option))]
  return {
    check: { ...subject, ...converted.assertions },
    issues,
    ...(converted.step === undefined ? {} : { step: converted.step }),
  }
}

/** Converts one `then` item; `keys`: the path ends with `~`. */
export const convertThen = (item: unknown, keys: boolean): ConvertedThen | ThenFailure => {
  if (!isPlainObject(item)) return { failure: "unsupported-option", note: "a then item that is not an object" }
  const name = item["function"]
  if (typeof name !== "string" || !isCore(name))
    return { failure: "custom-function", note: `the function ${JSON.stringify(name)}` }
  const subject = subjectOf(item["field"], keys)
  if (isFailure(subject)) return subject
  return callCheck(name, isPlainObject(item["functionOptions"]) ? item["functionOptions"] : {}, subject)
}
