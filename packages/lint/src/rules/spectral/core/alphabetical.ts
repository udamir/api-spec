// Spectral's `alphabetical`: array items or object keys (in source order) sorted, optionally by `keyedBy`.

import { textCollator, type FunctionContext, type FunctionResult } from "../../../core/index.ts"
import { checked, defineFunction } from "../define/define.ts"
import { printValue } from "../print.ts"
import { OPTION_SCHEMAS } from "./option-schemas.ts"

/**
 * Spectral's comparison: numbers (and numeric strings after a non-numeric one) numerically, else `localeCompare`
 * (with the pinned `en` collator instead of the machine's locale).
 */
const compare = (a: unknown, b: unknown): number => {
  if ((typeof a === "number" || Number.isNaN(Number(a))) && (typeof b === "number" || !Number.isNaN(Number(b))))
    return Math.min(1, Math.max(-1, Number(a) - Number(b)))
  if (typeof a !== "string" || typeof b !== "string") return 0
  return textCollator.compare(a, b)
}

const unsortedAt = (items: readonly unknown[]): number => {
  for (let i = 0; i < items.length - 1; i++) if (compare(items[i], items[i + 1]) >= 1) return i
  return -1
}

const isStringOrNumber = (value: unknown): value is string | number =>
  typeof value === "string" || typeof value === "number"

const isObjectOrFunction = (value: unknown): value is object =>
  (typeof value === "object" && value !== null) || typeof value === "function"

/** Object keys in source order, through the document that holds the object. */
const keysOf = (target: object, context: FunctionContext): string[] => {
  const item = context.documentInventory.findAssociatedItemForPath(context.path, true)
  return Object.keys(item === null ? target : item.document.trapAccess(target))
}

const byKey = (items: readonly unknown[], keyedBy: string): unknown[] | null => {
  const out: unknown[] = []
  for (const item of items) {
    if (!isObjectOrFunction(item)) return null
    out.push(Reflect.get(item, keyedBy))
  }
  return out
}

const check = (target: object, keyedBy: string | undefined, context: FunctionContext): FunctionResult[] | undefined => {
  const items: readonly unknown[] = Array.isArray(target) ? target : keysOf(target, context)
  if (items.length < 2) return undefined
  const values = keyedBy === undefined ? items : byKey(items, keyedBy)
  if (values === null) return [{ message: '#{{print("property")}}must be an object' }]
  if (!values.every(isStringOrNumber))
    return [{ message: '#{{print("property")}}must be one of the allowed types: number, string' }]
  const i = unsortedAt(values)
  if (i === -1) return undefined
  if (keyedBy !== undefined) return [{ message: "properties must follow the alphabetical order" }]
  const segment = Array.isArray(target) ? i : String(values[i])
  return [
    {
      path: [...context.path, segment],
      message: `${printValue(values[i])} must be placed after ${printValue(values[i + 1])}`,
    },
  ]
}

export const alphabetical = defineFunction(
  {
    name: "alphabetical",
    input: checked<object>({ type: ["object", "array"] }),
    options: checked<{ readonly keyedBy?: string } | null>(OPTION_SCHEMAS.alphabetical),
  },
  (input, options, context) => check(input, options?.keyedBy, context),
)
