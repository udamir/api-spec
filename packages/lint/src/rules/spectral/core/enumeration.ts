// Spectral's `enumeration`: a primitive value must be one of `values`.

import { checked, defineFunction, PATH_INDEPENDENT } from "../define/define.ts"
import { printValue } from "../print.ts"
import { OPTION_SCHEMAS } from "./option-schemas.ts"

type Primitive = string | number | boolean | null

export const enumeration = defineFunction(
  {
    name: "enumeration",
    memoKey: PATH_INDEPENDENT,
    input: checked<Primitive>({ type: ["string", "number", "null", "boolean"] }),
    options: checked<{ readonly values: readonly Primitive[] }>(OPTION_SCHEMAS.enumeration),
  },
  (input, { values }) =>
    values.includes(input)
      ? undefined
      : [
          {
            message: `#{{print("value")}} must be equal to one of the allowed values: ${values.map(printValue).join(", ")}`,
          },
        ],
)
