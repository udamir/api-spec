// `enum-zero-value-unspecified`: the first value of an enum is `<ENUM_PREFIX>_UNSPECIFIED` with number zero. The first
// value is the default of a field of the enum type (proto3 requires it to be zero; language specification, "Enum
// definition"), so it stands for "not set" rather than a meaningful value (style guide, "Enums"). The suffix is an
// option for APIs that say `UNKNOWN` or `INVALID`.

import { getProp } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { titleOf } from "../model.ts"
import { valueNames, valuePrefix } from "./prefix.ts"

export const enumZeroValueUnspecified = defineNativeRule<undefined, { suffix: string }>({
  id: "enum-zero-value-unspecified",
  category: "design",
  families: ["protoapi"],
  recommended: true,
  summary: "The first value of every enum is its UNSPECIFIED value with number zero",
  options: {
    suffix: { type: "string", default: "UNSPECIFIED", summary: "The suffix of the first value after the enum prefix" },
  },
  rule: {
    messages: { first: 'First value of enum "{enum}" is not "{expected}" with number 0' },
    kinds: ["proto:Enum"],
    visit(node, ctx) {
      const [first] = valueNames(node)
      if (first === undefined) return
      const name = titleOf(node)
      const expected = `${valuePrefix(name)}_${ctx.options.suffix}`
      if (first !== expected || getProp(getProp(getProp(node.value, "values"), first), "number") !== 0)
        ctx.report({ message: ctx.message("first", { enum: name, expected }), path: ["values", first] })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nenum PetKind {\n  PET_KIND_DOG = 0;\n  PET_KIND_CAT = 1;\n}\n',
      messages: ['First value of enum "PetKind" is not "PET_KIND_UNSPECIFIED" with number 0'],
    },
    {
      kind: "valid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nenum PetKind {\n  PET_KIND_UNSPECIFIED = 0;\n  PET_KIND_DOG = 1;\n}\n',
    },
    {
      kind: "valid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nenum PetKind {\n  PET_KIND_UNKNOWN = 0;\n  PET_KIND_DOG = 1;\n}\n',
      options: { suffix: "UNKNOWN" },
    },
  ],
})
