// Scalar typing of the data parse: the recommended schemas of YAML 1.2 (chapter 10: failsafe, JSON, core) and the
// YAML 1.1 types (yaml 2's `version: '1.1'` rules: booleans `y`/`yes`/`on`…, octal `0…`, binary, `_` in numbers,
// sexagesimal; timestamps stay strings).
// A plain scalar is typed from its first character: most start with a letter that begins no typed word and are the
// string itself without another test.

/* oxlint-disable typescript/no-unsafe-type-assertion -- the class tables are read for codes below their size */

/** A scalar's value. */
export type Scalar = string | number | boolean | null

/** Resolves a plain scalar's text to its value (undefined: the JSON schema resolves none of its forms). */
export type Resolve = (text: string) => Scalar | undefined

/** The schemas: how plain scalars resolve and which tags are known. */
export const CORE = 0
export const YAML_11 = 1
export const JSON_SCHEMA = 2
export const FAILSAFE = 3

const STRING = 0
const WORD = 1
const NUMBER = 2

/** What a plain scalar's first character can start (core schema). */
const CORE_CLASS = new Uint8Array(0x80)
for (const char of "nNtTfF~") CORE_CLASS[char.charCodeAt(0)] = WORD
for (const char of "0123456789-+.") CORE_CLASS[char.charCodeAt(0)] = NUMBER

/** The same for YAML 1.1 (`y`, `Y`, `o`, `O` start booleans too). */
const V11 = new Uint8Array(CORE_CLASS)
for (const char of "yYoO") V11[char.charCodeAt(0)] = WORD

const CORE_WORDS: ReadonlyMap<string, Scalar> = new Map<string, Scalar>([
  ["null", null],
  ["Null", null],
  ["NULL", null],
  ["~", null],
  ["true", true],
  ["True", true],
  ["TRUE", true],
  ["false", false],
  ["False", false],
  ["FALSE", false],
])

const V11_WORDS: ReadonlyMap<string, Scalar> = new Map<string, Scalar>([
  ...CORE_WORDS,
  ...["y", "Y", "yes", "Yes", "YES", "on", "On", "ON"].map((word): [string, Scalar] => [word, true]),
  ...["n", "N", "no", "No", "NO", "off", "Off", "OFF"].map((word): [string, Scalar] => [word, false]),
])

/** Up to 15 decimal digits: their value (exact), else -1. */
const digits = (text: string): number => {
  const length = text.length
  if (length > 15) return -1
  let value = 0
  for (let i = 0; i < length; i++) {
    const code = text.charCodeAt(i) - 0x30
    if (code < 0 || code > 9) return -1
    value = value * 10 + code
  }
  return value
}

const CORE_DECIMAL = /^[-+]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][-+]?[0-9]+)?$/
const CORE_SPECIAL = /^(?:[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)|0o[0-7]+|0x[0-9a-fA-F]+)$/

/** A core-schema number, or the text. */
const coreNumber = (text: string): Scalar => {
  const value = digits(text)
  if (value !== -1) return value
  if (CORE_DECIMAL.test(text)) return integerZero(text, Number(text))
  if (!CORE_SPECIAL.test(text)) return text
  return special(text, text.charCodeAt(1) === 0x6f ? 8 : 16)
}

/** An integer has no negative zero (`-0` is 0); a float keeps it (`-0.0`). */
const integerZero = (text: string, value: number): number => (value === 0 && !/[.eE]/.test(text) ? 0 : value)

/** `.inf`, `.nan` (with a sign) or a prefixed integer in `radix`. */
const special = (text: string, radix: number): number => {
  const sign = text.charCodeAt(0) === 0x2d ? -1 : 1
  const at = text.indexOf(".")
  if (at !== -1)
    return text.charCodeAt(at + 1) === 0x6e || text.charCodeAt(at + 1) === 0x4e ? Number.NaN : sign * Infinity
  return Number.parseInt(text.slice(2), radix)
}

/** YAML 1.2 core schema. */
export const resolveCore: Resolve = (text) => {
  const code = text.charCodeAt(0)
  const kind = code < 0x80 ? (CORE_CLASS[code] as number) : STRING
  if (kind === STRING) return text.length === 0 ? null : text
  if (kind === NUMBER) return coreNumber(text)
  const word = CORE_WORDS.get(text)
  return word === undefined ? text : word
}

const V11_INT = /^[-+]?(?:0b[01_]+|0x[0-9a-fA-F_]+|0[0-7_]+|[0-9][0-9_]*)$/
const V11_FLOAT = /^[-+]?(?:[0-9][0-9_]*)?\.[0-9_]*(?:[eE][-+]?[0-9]+)?$|^[-+]?[0-9][0-9_]*[eE][-+]?[0-9]+$/
const V11_SEXAGESIMAL = /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+(?:\.[0-9_]*)?$/
const OCTAL = /^0[0-7]+$/
const V11_SPECIAL = /^(?:[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/

/** A YAML 1.1 integer: its value. */
const int11 = (text: string): number => {
  const sign = text.charCodeAt(0) === 0x2d ? -1 : 1
  const body = (text.charCodeAt(0) === 0x2d || text.charCodeAt(0) === 0x2b ? text.slice(1) : text).replaceAll("_", "")
  const second = body.charCodeAt(1)
  if (second === 0x62) return sign * Number.parseInt(body.slice(2), 2) + 0
  if (second === 0x78) return sign * Number.parseInt(body.slice(2), 16) + 0
  if (OCTAL.test(body)) return sign * Number.parseInt(body.slice(1), 8) + 0
  return sign * Number(body) + 0
}

/** A sexagesimal number (`1:30`, `1:30.5`): base 60 digits. */
const sexagesimal = (text: string): number => {
  const sign = text.charCodeAt(0) === 0x2d ? -1 : 1
  let value = 0
  for (const part of text.replace(/^[-+]/, "").replaceAll("_", "").split(":")) value = value * 60 + Number(part)
  return sign * value
}

/** A YAML 1.1 number, or the text (a float needs a digit: `.` and `+.` are strings). */
const number11 = (text: string): Scalar => {
  const value = digits(text)
  if (value !== -1 && (text.length === 1 || text.charCodeAt(0) !== 0x30)) return value
  if (V11_INT.test(text)) return int11(text)
  if (V11_FLOAT.test(text) && /[0-9]/.test(text)) return Number(text.replaceAll("_", ""))
  if (V11_SEXAGESIMAL.test(text)) return sexagesimal(text)
  return V11_SPECIAL.test(text) ? special(text, 10) : text
}

/** YAML 1.1 types. */
export const resolve11: Resolve = (text) => {
  const code = text.charCodeAt(0)
  const kind = code < 0x80 ? (V11[code] as number) : STRING
  if (kind === STRING) return text.length === 0 ? null : text
  if (kind === NUMBER) return number11(text)
  const word = V11_WORDS.get(text)
  return word === undefined ? text : word
}

const JSON_INT = /^-?(?:0|[1-9][0-9]*)$/
const JSON_FLOAT = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]*)?(?:[eE][-+]?[0-9]+)?$/

/** The JSON schema (10.2.2): `null`, `true`, `false` and JSON numbers; any other plain scalar resolves to nothing. */
export const resolveJson: Resolve = (text) => {
  if (text === "null") return null
  if (text === "true" || text === "false") return text === "true"
  if (JSON_INT.test(text)) return integerZero(text, Number(text))
  return JSON_FLOAT.test(text) ? Number(text) : undefined
}

/** The failsafe schema (10.1.2): plain scalars stay unresolved, which data reads as strings. */
export const resolveFailsafe: Resolve = (text) => text

/** The plain-scalar resolution of a schema. */
export const RESOLVE: readonly Resolve[] = [resolveCore, resolve11, resolveJson, resolveFailsafe]

/** The schema of a document: the option's, else by its `%YAML` version (1.1 and 1.0 read with the 1.1 types). */
export const schemaOf = (option: number | undefined, version: string | undefined): number =>
  option ?? (version === "1.1" || version === "1.0" ? YAML_11 : CORE)

/**
 * A plain key's text when it is its own key (the common case: a first character that starts no typed scalar, or
 * decimal digits without a leading zero; any key in the failsafe schema), else undefined: the key is then the typed
 * value as a string.
 */
export const plainKey = (text: string, schema: number): string | undefined => {
  if (schema >= JSON_SCHEMA) return schema === FAILSAFE ? text : undefined
  const code = text.charCodeAt(0)
  if (code >= 0x80) return text
  // An empty key's code is NaN, which has no class: it is typed (as null, the key "").
  const kind = (schema === YAML_11 ? V11 : CORE_CLASS)[code]
  if (kind === STRING) return text
  if (kind === NUMBER && code !== 0x30 && digits(text) !== -1) return text
  return undefined
}

/** A typed scalar as a mapping key: null is the empty string, other values their `String`. */
export const keyOf = (value: Scalar): string => (value === null ? "" : String(value))
