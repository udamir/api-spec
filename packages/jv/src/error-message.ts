// Reproduces the behaviour of ajv-errors 3.0.0's `errorMessage` keyword, prepared: a message for every error, per
// keyword, per keyword and property, per property and per item. A message is plain text or a template whose
// `${pointer}` parts read the data when the message is reported (ajv-errors' `templateExpr`: an absolute JSON pointer
// from the root data, a relative one `N/…` from the data N levels up, or `N#` for the property name or index N levels
// up). A value ajv-errors' meta-schema rejects is not prepared (`null`): Ajv's compile throws, see
// `errorMessageValueIssue`.

import { isObject } from "./base.ts"

const INTERPOLATION = /\$\{[^}]+\}/
const INTERPOLATION_REPLACE = /\$\{([^}]+)\}/g
const JSON_POINTER = /^\/(?:[^~]|~0|~1)*$/
const RELATIVE_JSON_POINTER = /^([0-9]+)(#|\/(?:[^~]|~0|~1)*)?$/

/** One `${…}` of a template, as Ajv's `getData` reads it (the text is the pointer inside the JSON-escaped message). */
export class Pointer {
  readonly text: string
  /** `null`: absolute (from the root data); otherwise the number of data levels up. */
  readonly up: number | null
  /** `N#`: the property name or index, not the data. */
  readonly key: boolean
  /** Property names to read below the data (unescaped segments, empty ones skipped). */
  readonly segments: readonly string[]
  constructor(text: string, up: number | null, key: boolean, segments: readonly string[]) {
    this.text = text
    this.up = up
    this.key = key
    this.segments = segments
  }
}

/** A message with `${…}` parts: literal text and pointers; `single` when the message is one pointer alone. */
export class Template {
  readonly parts: readonly (string | Pointer)[]
  readonly single: boolean
  constructor(parts: readonly (string | Pointer)[], single: boolean) {
    this.parts = parts
    this.single = single
  }
}

export type Message = string | Template
export type Messages = ReadonlyMap<string, Message>

/** A prepared `errorMessage` value. */
export class ErrorMessageKw {
  /** The message for every remaining error (`errorMessage` as a string, or its `_` member). */
  all: Message | null = null
  /** Messages per keyword (`{ type: "…" }`). */
  keywords: Messages | null = null
  /** Messages per keyword and property (`{ required: { a: "…" } }`). */
  keywordProps: ReadonlyMap<string, Messages> | null = null
  /** Messages per property (`properties`) and per item (`items`). */
  props: Messages | null = null
  items: Messages | null = null
  /** Every template, in the order Ajv's code generator compiles them (where a pointer can fail to compile). */
  templates: readonly Template[] = []
}

/** Ajv's `safeStringify`. */
const safeStringify = (text: string): string =>
  JSON.stringify(text)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")

const unescapeSegment = (segment: string): string => segment.replace(/~1/g, "/").replace(/~0/g, "~")

const segmentsOf = (pointer: string): string[] =>
  pointer
    .split("/")
    .filter((segment) => segment !== "")
    .map(unescapeSegment)

/** The pointer as Ajv's `getData` parses it, or `null` when Ajv throws "Invalid JSON-pointer". */
const parsePointer = (text: string): Pointer | null => {
  if (text.startsWith("/")) return JSON_POINTER.test(text) ? new Pointer(text, null, false, segmentsOf(text)) : null
  const match = RELATIVE_JSON_POINTER.exec(text)
  if (match === null) return null
  const rest = match[2] ?? ""
  return new Pointer(text, Number(match[1]), rest === "#", rest === "#" ? [] : segmentsOf(rest))
}

/** A fragment of the JSON-escaped message, decoded. */
const decode = (fragment: string): string => {
  const text: unknown = JSON.parse(`"${fragment}"`)
  return String(text)
}

/** A message: plain text, or the template ajv-errors compiles from the JSON-escaped text. */
const parseMessage = (text: string): Message => {
  if (!INTERPOLATION.test(text)) return text
  const code = safeStringify(text)
  const parts: (string | Pointer)[] = []
  let last = 1
  for (const match of code.matchAll(INTERPOLATION_REPLACE)) {
    parts.push(decode(code.slice(last, match.index)))
    const pointer = String(match[1])
    parts.push(parsePointer(pointer) ?? new Pointer(pointer, -1, false, []))
    last = match.index + match[0].length
  }
  parts.push(decode(code.slice(last, -1)))
  return new Template(parts, parts.length === 3 && parts[0] === "" && parts[2] === "")
}

const isText = (value: unknown): value is string => typeof value === "string"

/** A map of messages (ajv-errors' `stringMap`), or `null` when a value is not a string. */
const textMap = (value: unknown): Map<string, Message> | null => {
  if (!isObject(value)) return null
  const map = new Map<string, Message>()
  for (const [key, text] of Object.entries(value)) {
    if (!isText(text)) return null
    map.set(key, parseMessage(text))
  }
  return map
}

const MAP_KEYS = new Set(["required", "dependencies"])

/** `items`: a list of messages. */
const addItems = (k: ErrorMessageKw, value: unknown): boolean => {
  if (!Array.isArray(value) || !value.every(isText)) return false
  k.items = new Map(value.map((text: string, i) => [String(i), parseMessage(text)]))
  return true
}

/** A message for a keyword (`_`: for every error). */
const addText = (k: ErrorMessageKw, key: string, value: string): true => {
  const message = parseMessage(value)
  k.keywords = new Map([...(k.keywords ?? []), [key, message]])
  if (key === "_") k.all = message
  return true
}

/** One member of an object `errorMessage`; false when ajv-errors' meta-schema rejects it. */
const addMember = (k: ErrorMessageKw, key: string, value: unknown): boolean => {
  if (key === "items") return addItems(k, value)
  if (isText(value) && key !== "properties") return addText(k, key, value)
  const map = textMap(value)
  if (map === null || (key !== "properties" && !MAP_KEYS.has(key))) return false
  if (key === "properties") k.props = map
  else k.keywordProps = new Map([...(k.keywordProps ?? []), [key, map]])
  return true
}

const templatesOf = (messages: Iterable<Message> | null | undefined): Template[] =>
  [...(messages ?? [])].filter((message) => message instanceof Template)

/** ajv-errors' compile order: keyword messages, keyword-property messages, item messages, property messages. */
const compileOrder = (k: ErrorMessageKw): Template[] => [
  ...templatesOf(k.keywords?.values()),
  ...[...(k.keywordProps?.values() ?? [])].flatMap((map) => templatesOf(map.values())),
  ...templatesOf(k.items?.values()),
  ...templatesOf(k.props?.values()),
  ...(k.keywords === null ? templatesOf(k.all === null ? [] : [k.all]) : []),
]

/** The prepared value, or `null` when ajv-errors' meta-schema rejects it. */
export const prepareErrorMessage = (value: unknown): ErrorMessageKw | null => {
  const k = new ErrorMessageKw()
  if (isText(value)) k.all = parseMessage(value)
  else if (!isObject(value)) return null
  else for (const [key, member] of Object.entries(value)) if (!addMember(k, key, member)) return null
  k.templates = compileOrder(k)
  return k
}

/** What Ajv's `getData` throws for a pointer at data level `level` of its function, or `null`. */
export const pointerIssue = (pointer: Pointer, level: number): string | null => {
  const up = pointer.up
  if (up === -1) return `Invalid JSON-pointer: ${pointer.text}`
  if (up === null) return null
  if (pointer.key && up >= level) return `Cannot access property/index ${up} levels up, current level is ${level}`
  if (!pointer.key && up > level) return `Cannot access data ${up} levels up, current level is ${level}`
  return null
}

const messageText = (path: string, message: string): string => `data${path} ${message}`

const stringErrors = (value: unknown, path: string): string[] =>
  isText(value) ? [] : [messageText(path, "must be string")]

const escapeKey = (key: string): string => key.replace(/~/g, "~0").replace(/\//g, "~1")

/** `stringMap`: an object whose values are strings. */
const mapErrors = (value: unknown, path: string): string[] => {
  if (!isObject(value)) return [messageText(path, "must be object")]
  return Object.entries(value).flatMap(([key, text]) => stringErrors(text, `${path}/${escapeKey(key)}`))
}

/** `stringList`: an array of strings. */
const listErrors = (value: unknown, path: string): string[] => {
  if (!Array.isArray(value)) return [messageText(path, "must be array")]
  return value.flatMap((text: unknown, i) => stringErrors(text, `${path}/${i}`))
}

/** `stringOrMap`: a string, or a map of strings. */
const stringOrMapErrors = (value: unknown, path: string): string[] => {
  if (isText(value)) return []
  const map = mapErrors(value, path)
  return map.length === 0
    ? []
    : [messageText(path, "must be string"), ...map, messageText(path, "must match a schema in anyOf")]
}

const MEMBER_ERRORS: ReadonlyMap<string, (value: unknown, path: string) => string[]> = new Map([
  ["properties", mapErrors],
  ["items", listErrors],
  ["required", stringOrMapErrors],
  ["dependencies", stringOrMapErrors],
])

/** The object branch of ajv-errors' meta-schema, in Ajv's order (additionalProperties, then properties). */
const objectErrors = (value: Readonly<Record<string, unknown>>): string[] => {
  const extra = Object.entries(value)
    .filter(([key]) => !MEMBER_ERRORS.has(key))
    .flatMap(([key, member]) => stringErrors(member, `/${escapeKey(key)}`))
  const members = [...MEMBER_ERRORS].flatMap(([key, check]) =>
    value[key] === undefined ? [] : check(value[key], `/${key}`),
  )
  return [...extra, ...members]
}

/**
 * What Ajv throws when ajv-errors' meta-schema rejects an `errorMessage` value (`validateKeywordUsage`, run on
 * Spectral's allErrors instance), or `null` for a valid value.
 */
export const errorMessageValueIssue = (value: unknown, errSchemaPath: string): string | null => {
  if (isText(value)) return null
  const object = isObject(value) ? objectErrors(value) : [messageText("", "must be object")]
  if (object.length === 0) return null
  const text = [messageText("", "must be string"), ...object, messageText("", "must match a schema in anyOf")]
  return `keyword "errorMessage" value is invalid at path "${errSchemaPath}": ${text.join(", ")}`
}
