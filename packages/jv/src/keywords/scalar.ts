// Number and string keyword groups, in evaluation order: maximum, minimum, exclusiveMaximum, exclusiveMinimum,
// multipleOf, format; maxLength, minLength, pattern, format, formatMaximum, formatMinimum, formatExclusiveMaximum,
// formatExclusiveMinimum. A keyword function returns false when the keyword fails (and reports it in the error pass).

import { ucs2length } from "../core/equal.ts"
import { limitFails } from "../formats/formats.ts"
import type { NumKw, StrKw } from "../compile/node.ts"
import { fail, type State } from "../runtime/state.ts"

const limitError = (st: State, keyword: string, comparison: string, limit: number): false => {
  if (st.collect) fail(st, keyword, { comparison, limit }, `must be ${comparison} ${limit}`)
  return false
}

const maximumOk = (k: NumKw, data: number, st: State): boolean => {
  const max = k.maximum
  if (max === undefined) return true
  const excl = k.d4ExclMax
  if (!(excl ? data >= max : data > max) && !Number.isNaN(data)) return true
  return limitError(st, "maximum", excl ? "<" : "<=", max)
}

const minimumOk = (k: NumKw, data: number, st: State): boolean => {
  const min = k.minimum
  if (min === undefined) return true
  const excl = k.d4ExclMin
  if (!(excl ? data <= min : data < min) && !Number.isNaN(data)) return true
  return limitError(st, "minimum", excl ? ">" : ">=", min)
}

const exclusiveOk = (k: NumKw, data: number, st: State): boolean => {
  const max = k.exclMax
  if (max !== undefined && (data >= max || Number.isNaN(data))) return limitError(st, "exclusiveMaximum", "<", max)
  return true
}

const exclusiveMinOk = (k: NumKw, data: number, st: State): boolean => {
  const min = k.exclMin
  if (min !== undefined && (data <= min || Number.isNaN(data))) return limitError(st, "exclusiveMinimum", ">", min)
  return true
}

/** `Math.abs(Math.round(res) - res) > 1e-<precision>` negated (a NaN quotient passes, intended). */
const nearInteger = (res: number, precision: number): boolean =>
  !(Math.abs(Math.round(res) - res) > Number(`1e-${precision}`))

const multipleOfOk = (k: NumKw, data: number, st: State): boolean => {
  const m = k.multipleOf
  if (m === undefined) return true
  const res = data / m
  if (m !== 0 && (st.precision === undefined ? res === Number.parseInt(String(res)) : nearInteger(res, st.precision)))
    return true
  if (st.collect) fail(st, "multipleOf", { multipleOf: m }, `must be multiple of ${m}`)
  return false
}

const formatError = (st: State, name: string): false => {
  if (st.collect) fail(st, "format", { format: name }, `must match format "${name}"`)
  return false
}

const numberFormatOk = (k: NumKw, data: number, st: State): boolean => {
  const f = k.format
  return f === null || f.check(data) || formatError(st, f.name)
}

/** allErrors: every number keyword runs. */
const allNumberOk = (k: NumKw, data: number, st: State): boolean => {
  const max = maximumOk(k, data, st)
  const min = minimumOk(k, data, st)
  const exclMax = exclusiveOk(k, data, st)
  const exclMin = exclusiveMinOk(k, data, st)
  const multiple = multipleOfOk(k, data, st)
  return numberFormatOk(k, data, st) && max && min && exclMax && exclMin && multiple
}

/** The number group of a node for a number value. */
export const numberGroup = (k: NumKw, data: number, st: State): boolean => {
  if (st.collect && st.allErrors) return allNumberOk(k, data, st)
  return (
    maximumOk(k, data, st) &&
    minimumOk(k, data, st) &&
    exclusiveOk(k, data, st) &&
    exclusiveMinOk(k, data, st) &&
    multipleOfOk(k, data, st) &&
    numberFormatOk(k, data, st)
  )
}

const maxLengthOk = (k: StrKw, data: string, st: State): boolean => {
  const max = k.maxLength
  if (max === undefined || ucs2length(data) <= max) return true
  if (st.collect) fail(st, "maxLength", { limit: max }, `must NOT have more than ${max} characters`)
  return false
}

const minLengthOk = (k: StrKw, data: string, st: State): boolean => {
  const min = k.minLength
  if (min === undefined || ucs2length(data) >= min) return true
  if (st.collect) fail(st, "minLength", { limit: min }, `must NOT have fewer than ${min} characters`)
  return false
}

const patternOk = (k: StrKw, data: string, st: State): boolean => {
  const re = k.pattern
  if (re === null || re.test(data)) return true
  if (st.collect) fail(st, "pattern", { pattern: k.patternSrc }, `must match pattern "${k.patternSrc}"`)
  return false
}

const stringFormatOk = (k: StrKw, data: string, st: State): boolean => {
  const f = k.format
  return f === null || f.check(data) || formatError(st, f.name)
}

const limitsOk = (k: StrKw, data: string, st: State): boolean => {
  const limits = k.limits
  if (limits === null) return true
  let ok = true
  for (const limit of limits) {
    if (!limitFails(limit, data)) continue
    if (!st.collect) return false
    fail(st, limit.keyword, { comparison: limit.okStr, limit: limit.limit }, `should be ${limit.okStr} ${limit.limit}`)
    if (!st.allErrors) return false
    ok = false
  }
  return ok
}

/** allErrors: every string keyword runs. */
const allStringOk = (k: StrKw, data: string, st: State): boolean => {
  const max = maxLengthOk(k, data, st)
  const min = minLengthOk(k, data, st)
  const pattern = patternOk(k, data, st)
  const format = stringFormatOk(k, data, st)
  return limitsOk(k, data, st) && max && min && pattern && format
}

/** The string group of a node for a string value. */
export const stringGroup = (k: StrKw, data: string, st: State): boolean => {
  if (st.collect && st.allErrors) return allStringOk(k, data, st)
  return (
    maxLengthOk(k, data, st) &&
    minLengthOk(k, data, st) &&
    patternOk(k, data, st) &&
    stringFormatOk(k, data, st) &&
    limitsOk(k, data, st)
  )
}
