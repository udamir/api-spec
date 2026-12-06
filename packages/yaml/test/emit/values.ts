// Generated JSON values for the writer's round-trip fuzz: strings biased to what readers type or fold (YAML 1.1 words,
// number-like and date-like strings, indicators first, `: ` and ` #` inside, leading and trailing blanks, line breaks
// of every count, U+2028, U+2029, U+0085, U+FEFF, C0 and C1 controls, DEL, lone surrogates, `<<`, `__proto__`, ""),
// numbers (-0, large integers, fractions, non-finite), booleans, null, and nested maps and sequences.

import { random } from "../fuzz-inputs.ts"

export { random }

const PIECES = [
  "",
  " ",
  "  ",
  "\t",
  "\n",
  "\n\n",
  "\r",
  "\r\n",
  "a",
  "b",
  "word",
  "two words",
  "x".repeat(30),
  "-",
  "- ",
  "?",
  "? ",
  ":",
  ": ",
  " :",
  "#",
  " #",
  "# ",
  "&",
  "*",
  "!",
  "%",
  "@",
  "`",
  "|",
  ">",
  "'",
  '"',
  "''",
  ",",
  "[",
  "]",
  "{",
  "}",
  "~",
  "<<",
  "=",
  "---",
  "...",
  "--- ",
  "... ",
  "y",
  "n",
  "Y",
  "N",
  "yes",
  "No",
  "on",
  "OFF",
  "true",
  "False",
  "null",
  "NULL",
  "Null",
  "0",
  "1",
  "-1",
  "+1",
  "0.5",
  ".5",
  "1.",
  "1.0",
  "1e3",
  "e5",
  "1_000",
  "0b101",
  "0o17",
  "017",
  "0x1F",
  "0x",
  "12:30",
  "1:2:3",
  "190:20:30.15",
  ".inf",
  "-.Inf",
  ".nan",
  "NaN",
  "2026-12-06",
  "2001-12-14 21:59:43.10 -5",
  "2001-12-14t21:59:43.10-05:00",
  "__proto__",
  "\\",
  "\\n",
  "/pets/{id}",
  "#/components/schemas/Pet",
  "application/json",
  "a b",
  "a  b",
  " a",
  "a ",
  "\ta",
  "a\t",
  "\n a",
  "\n\ta",
  " \n",
  "é",
  "日本",
  ...[0x2028, 0x2029, 0x85, 0xfeff, 0xa0, 0, 7, 0x1b, 0x7f, 0x80, 0x9f, 0xd800, 0xdc00].map((c) =>
    String.fromCharCode(c),
  ),
  String.fromCharCode(0xd83d, 0xde00),
]

const escaped = (c: number): boolean =>
  (c < 0x20 && c !== 0x09 && c !== 0x0a) || (c >= 0x7f && c <= 0xa0) || c === 0x2028 || c === 0x2029 || c === 0xfeff

/** Whether a piece has no character that only a double-quoted scalar can carry (lone surrogates included). */
const isClean = (piece: string): boolean => {
  for (let i = 0; i < piece.length; i++) {
    const c = piece.charCodeAt(i)
    if (escaped(c)) return false
    if (c < 0xd800 || c > 0xdfff) continue
    const low = piece.charCodeAt(i + 1)
    if (c > 0xdbff || !(low >= 0xdc00 && low <= 0xdfff)) return false
    i++
  }
  return true
}

/** The pieces without characters that need escapes: block and multi-row styles get written. */
const CLEAN = PIECES.filter(isClean)

/** A string of 0 to 6 pieces (`clean`: without characters that need escapes). */
export const randomString = (next: () => number, clean = false): string => {
  const pieces = clean ? CLEAN : PIECES
  const count = Math.floor(next() * 7)
  let s = ""
  for (let i = 0; i < count; i++) s += pieces[Math.floor(next() * pieces.length)] ?? ""
  return s
}

const NUMBERS = [
  0,
  -0,
  1,
  -1,
  0.5,
  -2.25,
  1e21,
  1e-7,
  2 ** 53,
  2 ** 53 + 2,
  -(2 ** 63),
  123456789012345680000,
  5e-324,
  Number.MAX_VALUE,
  Infinity,
  -Infinity,
  NaN,
  3.5,
  100,
]

export const randomScalar = (next: () => number, clean = false): string | number | boolean | null => {
  const r = next()
  if (r < 0.7) return randomString(next, clean)
  if (r < 0.85) return NUMBERS[Math.floor(next() * NUMBERS.length)] ?? 0
  if (r < 0.95) return next() < 0.5
  return null
}

const define = (map: Record<string, unknown>, key: string, value: unknown): void => {
  Object.defineProperty(map, key, { value, enumerable: true, writable: true, configurable: true })
}

/** A JSON value with up to `depth` levels of maps and sequences (`clean`: strings without escapes). */
export const randomValue = (next: () => number, depth = 3, clean = false): unknown => {
  const r = next()
  if (depth === 0 || r < 0.5) return randomScalar(next, clean)
  const size = Math.floor(next() * 4)
  if (r < 0.75) return Array.from({ length: size }, () => randomValue(next, depth - 1, clean))
  const map: Record<string, unknown> = {}
  for (let i = 0; i < size; i++) define(map, randomString(next, clean), randomValue(next, depth - 1, clean))
  return map
}
