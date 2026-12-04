// fast-lint's own wording of native rule messages (`docs/rule-messages.md`, D-75): how a message names values from
// the document, the templates of the common shapes, and the style check every native-profile message passes. Vendor
// profiles keep the vendor's texts; these helpers serve the native profile only.

/** Longest quoted value a message prints (longer strings are cut with an ellipsis inside the quotes). */
const MAX_VALUE = 60

/**
 * A name or value from the document as a message names it: a string in straight double quotes (JSON escapes), any
 * other value as JSON (`42`, `true`, `null`, `[1,2]`).
 */
export const quote = (value: unknown): string => {
  if (typeof value === "string")
    return JSON.stringify(value.length > MAX_VALUE ? `${value.slice(0, MAX_VALUE - 1)}…` : value)
  const json: string | undefined = JSON.stringify(value)
  // oxlint-disable-next-line typescript/no-base-to-string -- undefined, functions and symbols print as text
  return json === undefined ? String(value) : json.length > MAX_VALUE ? `${json.slice(0, MAX_VALUE - 1)}…` : json
}

/** Quoted values joined as a list: `"a"`, `"a" or "b"`, `"a", "b" or "c"`. */
export const quoteList = (values: readonly unknown[], conjunction: "and" | "or" = "or"): string => {
  const quoted = values.map(quote)
  const last = quoted.pop()
  if (last === undefined) return ""
  return quoted.length === 0 ? last : `${quoted.join(", ")} ${conjunction} ${last}`
}

/** `<Subject> has no "<field>"`: a member that is absent (or present but null, false or empty where that counts). */
export const missing = (subject: string, field: string): string => `${subject} has no ${quote(field)}`

/** `<Subject> has an empty "<field>"`: a member that is present but empty. */
export const empty = (subject: string, field: string): string => `${subject} has an empty ${quote(field)}`

/** `<Subject> "<value>" is not unique`: a name or value that occurs more than once where it must be unique. */
export const notUnique = (subject: string, value: unknown): string => `${subject} ${quote(value)} is not unique`

/** `<Subject> "<name>" is not used`: a declared name nothing uses. */
export const unused = (subject: string, name: unknown): string => `${subject} ${quote(name)} is not used`

/** `<Subject> "<name>" is not defined[ in <where>]`: a name used but not declared. */
export const notDefined = (subject: string, name: unknown, where?: string): string =>
  `${subject} ${quote(name)} is not defined${where === undefined ? "" : ` in ${where}`}`

/** `Reference "<ref>" does not resolve[: <reason>]`: a `$ref` (or another reference) without a target. */
export const unresolved = (ref: string, reason?: string): string =>
  `Reference ${quote(ref)} does not resolve${reason === undefined ? "" : `: ${reason}`}`

/** `<Subject> "<value>" is not <casing>`: a name in the wrong case style (`kebab-case`, `camelCase`, ...). */
export const notCase = (subject: string, value: unknown, casing: string): string =>
  `${subject} ${quote(value)} is not ${casing}`

/** `<Subject> "<value>" does not match "<pattern>"`: a value outside a pattern. */
export const noMatch = (subject: string, value: unknown, pattern: string): string =>
  `${subject} ${quote(value)} does not match ${quote(pattern)}`

/** `<Subject> is <actual>, not <expected>`: a value of the wrong type or kind (`a string`, `an object`). */
export const typeMismatch = (subject: string, actual: string, expected: string): string =>
  `${subject} is ${actual}, not ${expected}`

/** `<Subject> is not allowed[ <where>]`: something present where the specification or the rule forbids it. */
export const notAllowed = (subject: string, where?: string): string =>
  `${subject} is not allowed${where === undefined ? "" : ` ${where}`}`

/** The JSON type of a value with its article, as `typeMismatch` names it (`a string`, `an array`, `null`). */
export const typeName = (value: unknown): string => {
  if (value === null) return "null"
  if (Array.isArray(value)) return "an array"
  const type = typeof value
  return type === "object" || type === "undefined" ? `an ${type}` : `a ${type}`
}

// ---------------------------------------------------------------------------------------------------------------
// The style check
// ---------------------------------------------------------------------------------------------------------------

const VENDORS = /\b(?:redocly|spectral|stoplight|vacuum|parser-js|ajv)\b/i
const SHOULD = /\bshould\b/i
const SINGLE_QUOTED = /(?:^|[\s(:,[])'[^'\s][^']*'(?=$|[\s),.:;\]])/
const TYPOGRAPHIC = /[‘’“”]/
const SECOND_SENTENCE = /[.!?] +[A-Z]/
const START = /^["A-Z0-9#/$]/

/** The message with each quoted value emptied: words inside a quoted value are the document's, not the message's. */
const unquoted = (message: string): string => message.replaceAll(/"(?:[^"\\]|\\.)*"/g, '""')

/** Straight double quotes not escaped with a backslash. */
const quoteCount = (message: string): number => message.match(/(?<!\\)"/g)?.length ?? 0

const CHECKS: readonly (readonly [string, (message: string) => boolean])[] = [
  ["is empty or padded with whitespace", (message) => message === "" || message.trim() !== message],
  ["spans several lines", (message) => message.includes("\n")],
  ["does not start with a capital letter, a digit or a quoted name", (message) => !START.test(message)],
  ["ends with a period", (message) => message.endsWith(".")],
  ['says "should"', (message) => SHOULD.test(unquoted(message))],
  ["names a vendor", (message) => VENDORS.test(unquoted(message))],
  ["quotes with backticks", (message) => message.includes("`")],
  ["quotes with single quotes", (message) => SINGLE_QUOTED.test(unquoted(message))],
  ["quotes with typographic quotes", (message) => TYPOGRAPHIC.test(message)],
  ["has unbalanced double quotes", (message) => quoteCount(message) % 2 !== 0],
  ["has more than one sentence", (message) => SECOND_SENTENCE.test(unquoted(message))],
]

/**
 * What a native-profile message breaks of the style guide (`docs/rule-messages.md`): one line, one sentence, starts
 * with a capital letter (or a quoted name), no trailing period, no "should", no vendor name, values and names in
 * straight double quotes. Empty for a message that follows it.
 */
export const messageStyleProblems = (message: string): string[] =>
  CHECKS.filter(([, broken]) => broken(message)).map(([problem]) => problem)
