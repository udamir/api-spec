// Message helpers. Messages are Spectral templates: `#{{print("property")}}` names the result's member as Spectral's
// core functions do, `#{{print("value")}}` prints the value at the result path; a value the document does not hold at
// that path (a key, a normalized canonical value) is printed into the message.

import type { JsonPath } from "../../core/index.ts"
import { printValue } from "../spectral/print.ts"
import type { Failure, Subject } from "./types.ts"

/** Spectral's subject prefix: `"summary" property `, `The document `. */
export const PROPERTY = '#{{print("property")}}'

/** One value a check looks at: the subject, or an item of an array subject or of `keys`. */
export interface Item {
  readonly value: unknown
  readonly path: JsonPath
  readonly atValue: boolean
}

/** The value of an item in a message. */
export const valueText = (item: Item): string => (item.atValue ? '#{{print("value")}}' : printValue(item.value))

/** The subject, or its items when it is an array (the keys of `keys: true` are reported at their member). */
export const itemsOf = (subject: Subject): readonly Item[] => {
  const { value, path } = subject
  if (!Array.isArray(value)) return [{ value, path, atValue: subject.atValue }]
  return value.map((item: unknown, index): Item => {
    if (subject.keys) return { value: item, path: [...path, String(item)], atValue: false }
    return { value: item, path: [...path, index], atValue: subject.atValue }
  })
}

export const fail = (message: string, path: JsonPath): Failure => ({ message, path })

/** A list of names as Spectral's `or`/`xor` print them: `"a" or "b"`. */
export const quotedList = (names: readonly string[], separator: string): string => `"${names.join(`"${separator}"`)}"`
