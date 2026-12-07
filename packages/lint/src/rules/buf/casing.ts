// Name conversions of buf lint: a port of `ToPascalCase`, `ToLowerSnakeCase` and `ToUpperSnakeCase` of
// buf.build/go/standard `xstrings` (Apache-2.0, Buf Technologies), which iterate runes but look at the neighbouring
// bytes of the UTF-8 text. Case changes are Go's simple per-rune mappings.

import { itemAt } from "../../core/index.ts"

const DELIMITERS = new Set([".", "-", "_", " ", "\t", "\n", "\r"])

const isDelimiter = (c: string): boolean => DELIMITERS.has(c)
const isUpper = (c: string): boolean => /^\p{Lu}$/u.test(c)
const isLower = (c: string): boolean => /^\p{Ll}$/u.test(c)
const isDigit = (c: string): boolean => /^\p{Nd}$/u.test(c)

/** Go's `unicode.ToUpper` / `ToLower` of one rune: simple mappings only, a rune never becomes two. */
const mapRune = (c: string, upper: boolean): string => {
  const mapped = upper ? c.toUpperCase() : c.toLowerCase()
  return Array.from(mapped).length === 1 ? mapped : c
}

const mapRunes = (s: string, upper: boolean): string => {
  let out = ""
  for (const c of s) out += mapRune(c, upper)
  return out
}

// ASCII names each conversion keeps as they are (most names): the rune-by-rune conversion is skipped for them.
const PASCAL = /^[A-Z][A-Za-z0-9]*$/
const LOWER_SNAKE = /^[a-z0-9]+(?:_[a-z0-9]+)*$/
const UPPER_SNAKE = /^[A-Z0-9]+(?:_[A-Z0-9]+)*$/

/** `xstrings.ToPascalCase`: drops delimiters, upper-cases the first rune of each word, keeps upper-case runes. */
export const toPascalCase = (s: string): string => {
  if (PASCAL.test(s)) return s
  let out = ""
  let previous = ""
  let first = true
  for (const c of s.trim()) {
    if (!isDelimiter(c)) out += first || isDelimiter(previous) || isUpper(c) ? mapRune(c, true) : mapRune(c, false)
    previous = c
    first = false
  }
  return out
}

/** The UTF-8 bytes of a rune. */
const utf8 = (rune: string): number[] => {
  const code = Number(rune.codePointAt(0))
  if (code < 0x80) return [code]
  if (code < 0x800) return [0xc0 | (code >> 6), 0x80 | (code & 0x3f)]
  if (code < 0x10000) return [0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f)]
  return [0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f)]
}

/** The rune Go's `rune(s[i])` reads: one byte of the UTF-8 text as a Latin-1 code point. */
const byteRune = (bytes: readonly number[], index: number): string => String.fromCharCode(itemAt(bytes, index))

interface SnakeStep {
  readonly bytes: readonly number[]
  readonly offset: number
  readonly output: string
}

/** Whether the rune at `offset` starts a new word (`toSnakeCase` without `SnakeCaseWithNewWordOnDigits`). */
const startsWord = (c: string, step: SnakeStep): boolean => {
  const { bytes, offset, output } = step
  if (!isUpper(c) || output.endsWith("_")) return false
  const next = offset < bytes.length - 1 ? byteRune(bytes, offset + 1) : undefined
  const beforeLowerNext = next !== undefined && !isUpper(next) && !isDigit(next) && !isDelimiter(next)
  return beforeLowerNext || isLower(byteRune(bytes, offset - 1))
}

const trimDelimiters = (s: string): string => {
  const runes = Array.from(s)
  let start = 0
  let end = runes.length
  while (start < end && isDelimiter(itemAt(runes, start))) start++
  while (end > start && isDelimiter(itemAt(runes, end - 1))) end--
  return runes.slice(start, end).join("")
}

const toSnakeCase = (input: string): string => {
  const s = trimDelimiters(input)
  const bytes = Array.from(s).flatMap(utf8)
  let output = ""
  let offset = 0
  for (const rune of s) {
    const c = isDelimiter(rune) ? "_" : rune
    if (offset === 0) output += c
    else if (startsWord(c, { bytes, offset, output })) output += `_${c}`
    else if (!(c === "_" && output.endsWith("_"))) output += c
    offset += utf8(rune).length
  }
  return output
}

/** `xstrings.ToLowerSnakeCase`. */
export const toLowerSnakeCase = (s: string): string => (LOWER_SNAKE.test(s) ? s : mapRunes(toSnakeCase(s), false))

/** `xstrings.ToUpperSnakeCase`. */
export const toUpperSnakeCase = (s: string): string => (UPPER_SNAKE.test(s) ? s : mapRunes(toSnakeCase(s), true))
