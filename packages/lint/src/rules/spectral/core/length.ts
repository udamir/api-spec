// Spectral's `length`: the length of a string, array or object, or a number, between `min` and `max`.

import { isPlainObject, type FunctionResult } from "../../../core/index.ts"
import { checked, defineFunction, PATH_INDEPENDENT } from "../define/define.ts"
import { printValue } from "../print.ts"
import { OPTION_SCHEMAS } from "./option-schemas.ts"

interface Options {
  readonly min?: number
  readonly max?: number
}

const measure = (value: string | number | object): number => {
  if (typeof value === "number") return value
  if (typeof value === "string" || Array.isArray(value)) return value.length
  return isPlainObject(value) ? Object.keys(value).length : Number(Reflect.get(value, "length"))
}

export const length = defineFunction(
  {
    name: "length",
    memoKey: PATH_INDEPENDENT,
    input: checked<string | number | object>({ type: ["array", "object", "string", "number"] }),
    options: checked<Options>(OPTION_SCHEMAS.length),
  },
  (input, options) => {
    const value = measure(input)
    const results: FunctionResult[] = []
    if (options.min !== undefined && value < options.min)
      results.push({ message: `#{{print("property")}}must be longer than ${printValue(options.min)}` })
    if (options.max !== undefined && value > options.max)
      results.push({ message: `#{{print("property")}}must be shorter than ${printValue(options.max)}` })
    return results.length === 0 ? undefined : results
  },
)
