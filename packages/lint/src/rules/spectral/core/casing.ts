// Spectral's `casing`: a non-empty string in one of seven casings, digits optional, with an optional separator.

import { checked, defineFunction, PATH_INDEPENDENT } from "../define/define.ts"
import type { CASING_TYPES } from "./option-schemas.ts"
import { OPTION_SCHEMAS } from "./option-schemas.ts"

type CasingType = (typeof CASING_TYPES)[number]

/** Options of Spectral's `casing`. */
export interface CasingOptions {
  readonly type: CasingType
  readonly disallowDigits?: boolean
  readonly separator?: { readonly char: string; readonly allowLeading?: boolean }
}

const CASES: Readonly<Record<CasingType, string>> = {
  flat: "[a-z][a-z{__DIGITS__}]*",
  camel: "[a-z][a-z{__DIGITS__}]*(?:[A-Z{__DIGITS__}](?:[a-z{__DIGITS__}]+|$))*",
  pascal: "[A-Z][a-z{__DIGITS__}]*(?:[A-Z{__DIGITS__}](?:[a-z{__DIGITS__}]+|$))*",
  kebab: "[a-z][a-z{__DIGITS__}]*(?:-[a-z{__DIGITS__}]+)*",
  cobol: "[A-Z][A-Z{__DIGITS__}]*(?:-[A-Z{__DIGITS__}]+)*",
  snake: "[a-z][a-z{__DIGITS__}]*(?:_[a-z{__DIGITS__}]+)*",
  macro: "[A-Z][A-Z{__DIGITS__}]*(?:_[A-Z{__DIGITS__}]+)*",
}

/** lodash's `escapeRegExp`. */
const escapeRegExp = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")

const build = (options: CasingOptions): RegExp => {
  const pattern = CASES[options.type].replace(/\{__DIGITS__\}/g, options.disallowDigits === true ? "" : "0-9")
  const separator = options.separator
  if (separator === undefined) return new RegExp(`^${pattern}$`)
  const char = `[${escapeRegExp(separator.char)}]`
  const leading = separator.allowLeading === true ? `${char}?` : ""
  return new RegExp(`^${leading}${pattern}(?:${char}${pattern})*$`)
}

const cache = new WeakMap<CasingOptions, RegExp>()

/** The regular expression of a casing (cached per options object). */
export const casingRegExp = (options: CasingOptions): RegExp => {
  let regex = cache.get(options)
  if (regex === undefined) {
    regex = build(options)
    cache.set(options, regex)
  }
  return regex
}

export const casing = defineFunction(
  {
    name: "casing",
    memoKey: PATH_INDEPENDENT,
    input: checked<string>({ type: "string", minLength: 1 }),
    options: checked<CasingOptions>(OPTION_SCHEMAS.casing),
  },
  (input, options) => {
    const separator = options.separator
    if (input.length === 1 && separator !== undefined && separator.allowLeading === true && input === separator.char)
      return undefined
    return casingRegExp(options).test(input) ? undefined : [{ message: `must be ${options.type} case` }]
  },
)
