// A YAML stream given as bytes (YAML 1.2, 5.2): the encoding is taken from a byte order mark, else deduced from the
// pattern of null bytes around the first character, which must be ASCII; UTF-8, UTF-16 and, for JSON, UTF-32, either
// byte order. UTF-8 and UTF-16 are decoded by the platform's `TextDecoder` (which has no UTF-32: that is decoded
// here). The byte order mark stays at the start of the text, where the parser skips it. Bytes that are not valid in
// their encoding are an `invalid-encoding` error.

import { LineIndex, YamlSyntaxError } from "./syntax-error.ts"

/** Any byte in a pattern. */
const ANY = -1

/** The table of 5.2, in order: the first bytes and the encoding they give (a byte order mark, or an ASCII character). */
const PATTERNS: readonly (readonly [readonly number[], string])[] = [
  [[0x00, 0x00, 0xfe, 0xff], "utf-32be"],
  [[0x00, 0x00, 0x00, ANY], "utf-32be"],
  [[0xff, 0xfe, 0x00, 0x00], "utf-32le"],
  [[ANY, 0x00, 0x00, 0x00], "utf-32le"],
  [[0xfe, 0xff], "utf-16be"],
  [[0x00, ANY], "utf-16be"],
  [[0xff, 0xfe], "utf-16le"],
  [[ANY, 0x00], "utf-16le"],
]

/** Whether the stream starts with `pattern`. */
const starts = (bytes: Uint8Array, pattern: readonly number[]): boolean =>
  bytes.length >= pattern.length && pattern.every((byte, i) => byte === ANY || bytes[i] === byte)

/** The encoding of a stream by its first bytes: the first row of the table that matches, else UTF-8. */
export const encodingOf = (bytes: Uint8Array): string =>
  PATTERNS.find(([pattern]) => starts(bytes, pattern))?.[1] ?? "utf-8"

const invalid = (encoding: string): never => {
  throw new YamlSyntaxError(
    "invalid-encoding",
    `the bytes are not valid ${encoding.toUpperCase()}`,
    new LineIndex("").span(0, 0),
  )
}

/** UTF-32 (no platform decoder has it): one code point per four bytes. */
const utf32 = (bytes: Uint8Array, little: boolean): string => {
  if (bytes.length % 4 !== 0) return invalid(little ? "utf-32le" : "utf-32be")
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const chunk: number[] = []
  let text = ""
  for (let i = 0; i < bytes.length; i += 4) {
    const code = view.getUint32(i, little)
    if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return invalid(little ? "utf-32le" : "utf-32be")
    chunk.push(code)
    if (chunk.length === 4096) {
      text += String.fromCodePoint(...chunk)
      chunk.length = 0
    }
  }
  return text + String.fromCodePoint(...chunk)
}

/** The text of a YAML stream given as bytes. */
export const decode = (bytes: Uint8Array): string => {
  const encoding = encodingOf(bytes)
  if (encoding.startsWith("utf-32")) return utf32(bytes, encoding === "utf-32le")
  try {
    return new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return invalid(encoding)
  }
}

/** A stream's text: a string as it is, bytes decoded. */
export const textOf = (input: string | Uint8Array): string => (typeof input === "string" ? input : decode(input))
