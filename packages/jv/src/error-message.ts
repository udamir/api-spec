// ajv-errors 3.0.0's `errorMessage` value, prepared: a message for every error, per keyword, per keyword and
// property, per property and per item. Message templates (`${pointer}`) and values ajv-errors' meta-schema rejects
// are left to the Ajv fallback (`null`).

import { isObject } from "@fast-lint/core"

const INTERPOLATION = /\$\{[^}]+\}/

export type Messages = ReadonlyMap<string, string>

/** A prepared `errorMessage` value. */
export class ErrorMessageKw {
  /** The message for every remaining error (`errorMessage` as a string, or its `_` member). */
  all: string | null = null
  /** Messages per keyword (`{ type: "…" }`). */
  keywords: Messages | null = null
  /** Messages per keyword and property (`{ required: { a: "…" } }`). */
  keywordProps: ReadonlyMap<string, Messages> | null = null
  /** Messages per property (`properties`) and per item (`items`). */
  props: Messages | null = null
  items: Messages | null = null
}

const isText = (value: unknown): value is string => typeof value === "string"

const plain = (text: string): boolean => !INTERPOLATION.test(text)

/** A map of plain messages (ajv-errors' `stringMap`), or `null`. */
const textMap = (value: unknown): Messages | null => {
  if (!isObject(value)) return null
  const map = new Map<string, string>()
  for (const [key, text] of Object.entries(value)) {
    if (!isText(text) || !plain(text)) return null
    map.set(key, text)
  }
  return map
}

const MAP_KEYS = new Set(["properties", "required", "dependencies"])

/** `items`: a list of plain messages. */
const addItems = (k: ErrorMessageKw, value: unknown): boolean => {
  if (!Array.isArray(value) || !value.every((text) => isText(text) && plain(text))) return false
  k.items = new Map(value.map((text: string, i) => [String(i), text]))
  return true
}

/** A message for a keyword (`_`: for every error). */
const addText = (k: ErrorMessageKw, key: string, value: string): boolean => {
  if (key === "properties") return false
  k.keywords = new Map([...(k.keywords ?? []), [key, value]])
  if (key === "_") k.all = value
  return plain(value)
}

/** One member of an object `errorMessage`; false when ajv-errors' meta-schema rejects it or it is a template. */
const addMember = (k: ErrorMessageKw, key: string, value: unknown): boolean => {
  if (key === "items") return addItems(k, value)
  if (isText(value)) return addText(k, key, value)
  const map = textMap(value)
  if (map === null || !MAP_KEYS.has(key)) return false
  if (key === "properties") k.props = map
  else k.keywordProps = new Map([...(k.keywordProps ?? []), [key, map]])
  return true
}

/** The prepared value, or `null` when the Ajv fallback must interpret it. */
export const prepareErrorMessage = (value: unknown): ErrorMessageKw | null => {
  const k = new ErrorMessageKw()
  if (isText(value)) {
    k.all = value
    return plain(value) ? k : null
  }
  if (!isObject(value)) return null
  for (const [key, member] of Object.entries(value)) if (!addMember(k, key, member)) return null
  return k
}
