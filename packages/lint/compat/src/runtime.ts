// The `@stoplight/spectral-runtime` facade (spectral-runtime 1.1.6): the printing and reference helpers custom
// functions use. `fetch` refuses network access (DECISIONS D-06); `readFile` and `readParsable` read local files.

import { readFile as readText } from "node:fs/promises"
import {
  AspecLintError,
  fromPointer,
  isObjectLike,
  isPlainObject,
  pathToPointer,
  printDotPath,
  unescapePointerToken,
  type JsonPath,
} from "@api-spec/lint-core"
import { printValue } from "@api-spec/lint-functions"

export const PrintStyle = Object.freeze({ Dot: "dot", Pointer: "pointer", EscapedPointer: "escapedPointer" })

/** spectral-runtime `printError`. */
export const printError = (error: unknown): string => (error instanceof Error ? error.message : "unknown error")

const decodeSegment = (segment: string | number): string | number =>
  typeof segment === "number" ? segment : unescapePointerToken(segment)

/** spectral-runtime `printPath`. */
export const printPath = (path: JsonPath, style: string): string => {
  if (style === PrintStyle.Dot) return printDotPath(path)
  if (style === PrintStyle.Pointer) return path.length === 0 ? "#" : `#/${unescapePointerToken(path.join("/"))}`
  if (style === PrintStyle.EscapedPointer) return pathToPointer(path.map(decodeSegment))
  return String(path)
}

/** spectral-runtime `decodeSegmentFragment`. */
export const decodeSegmentFragment = (segment: string | number): string =>
  typeof segment === "string" ? unescapePointerToken(segment) : String(segment)

/** spectral-runtime `startsWithProtocol`. */
export const startsWithProtocol = (input: string): boolean => /^[a-z]+:\/\//i.test(input)

/** spectral-runtime `isAbsoluteRef`. */
export const isAbsoluteRef = (ref: string): boolean => ref.startsWith("/") || startsWithProtocol(ref)

const refOf = (value: unknown): string | undefined => {
  const ref: unknown = isPlainObject(value) ? value["$ref"] : undefined
  return typeof ref === "string" ? ref : undefined
}

/** spectral-runtime `traverseObjUntilRef` (consumes `path` as Spectral does). */
export const traverseObjUntilRef = (obj: unknown, path: (string | number)[]): string | null => {
  let piece = obj
  for (const segment of path.slice()) {
    if (!isObjectLike(piece) && typeof piece !== "function") throw new TypeError("Segment is not a part of the object")
    const ref = refOf(piece)
    if (segment in piece) piece = Reflect.get(piece, segment)
    else if (ref !== undefined) return ref
    else throw new Error("Segment is not a part of the object")
    path.shift()
  }
  const ref = refOf(piece)
  return ref !== undefined && isPlainObject(piece) && Object.keys(piece).length === 1 ? ref : null
}

/** spectral-runtime `getEndRef`. */
export const getEndRef = (refMap: Readonly<Record<string, string>>, ref: string): string => {
  let end = ref
  const seen = new Set<string>()
  while (Object.hasOwn(refMap, end) && !seen.has(end)) {
    seen.add(end)
    end = String(refMap[end])
  }
  return end
}

/** spectral-runtime `safePointerToPath`. */
export const safePointerToPath = (pointer: string): JsonPath => {
  const hash = pointer.indexOf("#")
  return hash === -1 ? [] : fromPointer(pointer.slice(hash))
}

/** spectral-runtime `getClosestJsonPath`. */
export const getClosestJsonPath = (data: unknown, path: JsonPath): JsonPath => {
  const closest: (string | number)[] = []
  let piece = data
  for (const segment of path) {
    if (!isObjectLike(piece) || !(segment in piece)) break
    closest.push(segment)
    piece = Reflect.get(piece, segment)
  }
  return closest
}

/** spectral-runtime `fetch`: network access is not allowed to custom functions. */
export const fetch = (url: string): Promise<never> =>
  Promise.reject(new AspecLintError("unsupported-input", `Network access is disabled in aspec lint: ${url}`))

export const DEFAULT_REQUEST_OPTIONS = Object.freeze({})

/**
 * The text encodings Node reads files with (Node's `BufferEncoding`, written out so that the published types need no
 * `@types/node`: rule modules that import `@api-spec/lint/compat` compile without it).
 */
export type TextEncoding =
  | "ascii"
  | "utf8"
  | "utf-8"
  | "utf16le"
  | "utf-16le"
  | "ucs2"
  | "ucs-2"
  | "base64"
  | "base64url"
  | "latin1"
  | "binary"
  | "hex"

/** spectral-runtime `readFile` for local files. */
export const readFile = (name: string, encoding: TextEncoding = "utf8"): Promise<string> => readText(name, { encoding })

/** spectral-runtime `readParsable`: the text of a local file. */
export const readParsable = (name: string, options: { readonly encoding?: TextEncoding } = {}): Promise<string> =>
  readFile(name, options.encoding ?? "utf8")

/** The members of `@stoplight/spectral-runtime` the facade provides. */
export const spectralRuntime = {
  PrintStyle,
  printError,
  printPath,
  printValue,
  decodeSegmentFragment,
  startsWithProtocol,
  isAbsoluteRef,
  traverseObjUntilRef,
  getEndRef,
  safePointerToPath,
  getClosestJsonPath,
  fetch,
  DEFAULT_REQUEST_OPTIONS,
  readFile,
  readParsable,
}
