// Spectral's `defined`, `undefined`, `truthy` and `falsy`: no options, any input.

import { ANY_INPUT, defineFunction, PATH_INDEPENDENT } from "../define/define.ts"

export const defined = defineFunction(
  { name: "defined", memoKey: PATH_INDEPENDENT, input: ANY_INPUT, options: null },
  (input) => (input === undefined ? [{ message: '#{{print("property")}}must be defined' }] : undefined),
)

const undefinedFunction = defineFunction(
  { name: "undefined", memoKey: PATH_INDEPENDENT, input: ANY_INPUT, options: null },
  (input) => (input === undefined ? undefined : [{ message: '#{{print("property")}}must be undefined' }]),
)
export { undefinedFunction as undefined }

export const truthy = defineFunction(
  { name: "truthy", memoKey: PATH_INDEPENDENT, input: ANY_INPUT, options: null },
  (input) => (input ? undefined : [{ message: '#{{print("property")}}must be truthy' }]),
)

export const falsy = defineFunction(
  { name: "falsy", memoKey: PATH_INDEPENDENT, input: ANY_INPUT, options: null },
  (input) => (input ? [{ message: '#{{print("property")}}must be falsy' }] : undefined),
)
