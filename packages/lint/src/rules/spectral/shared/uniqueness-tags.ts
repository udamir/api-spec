// spectral-rulesets' `uniquenessTags`: tag names are unique.

import type { FunctionResult } from "../../../core/index.ts"
import { checked, defineFunction } from "../define/define.ts"

export const uniquenessTags = defineFunction(
  {
    name: "uniquenessTags",
    input: checked<readonly { readonly name: string }[]>({
      type: "array",
      items: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    }),
    options: null,
  },
  (tags, _options, context) => {
    const names = tags.map((tag) => tag.name)
    const results: FunctionResult[] = []
    names.forEach((name, i) => {
      if (names.indexOf(name) !== i)
        results.push({
          message: `"tags" object contains duplicate tag name "${name}".`,
          path: [...context.path, i, "name"],
        })
    })
    return results
  },
)
