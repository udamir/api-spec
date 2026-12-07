// Spectral's `or` (at least one of `properties`) and `xor` (exactly one of `properties`).

import type { FunctionResult } from "../../../core/index.ts"
import { checked, defineFunction, PATH_INDEPENDENT } from "../define/define.ts"
import { OPTION_SCHEMAS } from "./option-schemas.ts"

interface Options {
  readonly properties: readonly string[]
}

const noneDefined = (properties: readonly string[]): FunctionResult =>
  properties.length > 4
    ? {
        message: `At least one of "${properties.slice(0, 3).join('" or "')}" or ${properties.length - 3} other properties must be defined`,
      }
    : { message: `At least one of "${properties.join('" or "')}" must be defined` }

const present = (target: object, properties: readonly string[]): string[] =>
  Object.keys(target).filter((key) => properties.includes(key))

export const or = defineFunction(
  {
    name: "or",
    memoKey: PATH_INDEPENDENT,
    input: checked<object>({ type: "object" }),
    options: checked<Options>(OPTION_SCHEMAS.or),
  },
  (input, { properties }) => (present(input, properties).length === 0 ? [noneDefined(properties)] : []),
)

export const xor = defineFunction(
  {
    name: "xor",
    memoKey: PATH_INDEPENDENT,
    input: checked<object>({ type: "object" }),
    options: checked<Options>(OPTION_SCHEMAS.xor),
  },
  (input, { properties }) => {
    const found = present(input, properties)
    if (found.length === 0) return [noneDefined(properties)]
    return found.length > 1 ? [{ message: `Just one of "${found.join('" and "')}" must be defined` }] : []
  },
)
