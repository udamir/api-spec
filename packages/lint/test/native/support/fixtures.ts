// Rule specs the native catalog's own tests use: small rules over the info object, written with the contract every
// format folder uses.

import { isPlainObject } from "../../../src/core/index.ts"
import { defineNativeRule, type NativeRuleSpec } from "../../../src/native/index.ts"

const VALID = "openapi: 3.1.0\ninfo:\n  title: Pets\n  version: '1'\n  description: Pet store\npaths: {}\n"
const INVALID = "openapi: 3.1.0\ninfo:\n  title: Pets\n  version: '1'\npaths: {}\n"

/** `info-description-sample`: the info object has a description (docs, recommended). */
export const infoDescription: NativeRuleSpec = defineNativeRule<undefined, { allowEmpty: boolean }>({
  id: "info-description-sample",
  category: "docs",
  families: ["openapi", "asyncapi"],
  recommended: true,
  summary: "The API has a description",
  options: { allowEmpty: { type: "boolean", default: false, summary: "An empty description counts as one" } },
  rule: {
    messages: { missing: 'Info has no "description"' },
    paths: {
      openapi: {
        "/info": {
          visit(node, ctx) {
            const description = isPlainObject(node.value) ? node.value["description"] : undefined
            if (description === undefined || (description === "" && !ctx.options.allowEmpty))
              ctx.report({ message: ctx.message("missing") })
          },
        },
      },
    },
  },
  examples: [
    { kind: "invalid", document: INVALID, messages: ['Info has no "description"'] },
    { kind: "valid", document: VALID },
  ],
})

/** A spec with the given members over `infoDescription`'s. */
export const variant = (members: Partial<NativeRuleSpec>): NativeRuleSpec => ({ ...infoDescription, ...members })

export const DOCUMENTS = { VALID, INVALID }
