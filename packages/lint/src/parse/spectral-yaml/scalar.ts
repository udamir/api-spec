// Scalar values as `@stoplight/yaml` reads them from yaml-ast-parser's nodes (`getScalarValue` over yaml-ast-parser's
// `scalarInference`: `determineScalarType`, `parseYamlBoolean`, `parseYamlBigInteger`, `parseYamlFloat`): YAML 1.2
// core-schema types for plain scalars, strings for quoted and block scalars.

import { STYLE } from "./node.ts"
import type { AstNode } from "./node.ts"

const TYPE = { NULL: 0, BOOL: 1, INT: 2, FLOAT: 3, STRING: 4 } as const
type ScalarType = (typeof TYPE)[keyof typeof TYPE]

const NULLS: ReadonlySet<string> = new Set(["null", "Null", "NULL", "~", ""])
const BOOLS: ReadonlySet<string> = new Set(["true", "True", "TRUE", "false", "False", "FALSE"])
const TRUES: ReadonlySet<string> = new Set(["true", "True", "TRUE"])
const NANS: ReadonlySet<string> = new Set([".nan", ".NaN", ".NAN"])
const INT = /^[-+]?[0-9]+$|^0o[0-7]+$|^0x[0-9a-fA-F]+$/
const FLOAT = /^[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?$/
const INFINITY = /^([-+])?(?:\.inf|\.Inf|\.INF)$/

/** Null or bool for a text starting with a letter or `~` (no number pattern can match such a text). */
const wordType = (text: string): ScalarType => {
  if (NULLS.has(text)) return TYPE.NULL
  return BOOLS.has(text) ? TYPE.BOOL : TYPE.STRING
}

/** Int or float for a text starting with a sign, a digit or `.`. */
const numberType = (text: string): ScalarType => {
  if (INT.test(text)) return TYPE.INT
  if (FLOAT.test(text) || INFINITY.test(text) || NANS.has(text)) return TYPE.FLOAT
  return TYPE.STRING
}

/**
 * The type of a plain scalar's text. Typed texts start with a sign, a digit or `.` (numbers), a letter of
 * null/true/false or `~` (null and bool), or are empty (null); every other text is a string.
 */
const plainType = (text: string): ScalarType => {
  if (text.length === 0) return TYPE.NULL
  const start = FIRST[text.charCodeAt(0)] ?? 0
  if (start === NUMBER) return numberType(text)
  return start === WORD ? wordType(text) : TYPE.STRING
}

/** What a text's first character allows: a number (sign, digit, `.`), a null or bool word (letters, `~`). */
const NUMBER = 1
const WORD = 2
const FIRST = new Uint8Array(128)
for (const character of "+-.0123456789") FIRST[character.charCodeAt(0)] = NUMBER
for (const character of "nNtTfF~") FIRST[character.charCodeAt(0)] = WORD

/** The text of a scalar (always a string for scalars this parser reads). */
const textOf = (node: AstNode): string => String(node.value)

/** yaml-ast-parser `determineScalarType`: plain scalars are typed, quoted and block scalars are strings. */
const scalarType = (node: AstNode): ScalarType => {
  if ((node.style & (STYLE.PLAIN | STYLE.SINGLE | STYLE.DOUBLE)) !== STYLE.PLAIN) return TYPE.STRING
  const text = textOf(node)
  return (node.style & STYLE.RESOLVED) !== 0 && FIRST[text.charCodeAt(0)] === WORD
    ? resolvedWord(node)
    : plainType(text)
}

/**
 * A word's type from the parser's implicit resolution: for a text starting with a letter or `~`, yaml-ast-parser's
 * null and bool types accept exactly the texts `scalarInference` types as null and bool.
 */
const resolvedWord = (node: AstNode): ScalarType => {
  if ((node.style & STYLE.NULL_VALUE) !== 0) return TYPE.NULL
  return (node.style & STYLE.BOOL_VALUE) !== 0 ? TYPE.BOOL : TYPE.STRING
}

/** yaml-ast-parser `parseYamlBigInteger`: a number, or a bigint above the safe range. */
const parseInteger = (text: string): number | bigint => {
  const octal = text.startsWith("0o")
  const result = octal ? Number.parseInt(text.slice(2), 8) : Number.parseInt(text)
  return result > Number.MAX_SAFE_INTEGER && !octal ? BigInt(text) : result
}

/** yaml-ast-parser `parseYamlFloat`. */
const parseFloatValue = (text: string): number => {
  if (NANS.has(text)) return Number.NaN
  const infinity = INFINITY.exec(text)
  if (infinity !== null) return infinity[1] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY
  return Number.parseFloat(text)
}

/** `@stoplight/yaml` `getScalarValue`: the typed value of a scalar (a bigint for large integers). */
export const scalarValue = (node: AstNode): unknown => {
  const text = textOf(node)
  const type = scalarType(node)
  if (type === TYPE.STRING) return text
  if (type === TYPE.NULL) return null
  if (type === TYPE.BOOL) return TRUES.has(text)
  return type === TYPE.INT ? parseInteger(text) : parseFloatValue(text)
}

/** The value of a scalar in the data: bigints become numbers (Spectral does not pass `bigInt`). */
export const scalarData = (node: AstNode): unknown => {
  const value = scalarValue(node)
  return typeof value === "bigint" ? Number(value) : value
}
