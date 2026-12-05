// `document-schema`'s pattern-syntax facet (chapter 15 §15.5): every `pattern` of a schema, and of an OpenAPI 2.0
// parameter, header or items object, is an ECMA-262 regular expression (what vacuum finds and the specifications'
// JSON Schemas let through). Native profile only.

import { getProp, type ModelNode, type NativeRuleContext } from "@aspec/lint-core"
import { quote } from "../messages.ts"

/** The kinds whose `pattern` member is a regular expression. */
export const PATTERN_KINDS = [
  "oas:Schema",
  "asyncapi:Schema",
  "arazzo:Schema",
  "oas:Parameter",
  "oas:Header",
  "oas:Items",
]

/** The `pattern` of a node when it is a string that is not a regular expression. */
const badPattern = (node: ModelNode): string | undefined => {
  const pattern = getProp(node.value, "pattern")
  return typeof pattern === "string" && compile(pattern) === undefined ? pattern : undefined
}

const compile = (pattern: string): RegExp | undefined => {
  try {
    return new RegExp(pattern)
  } catch {
    return undefined
  }
}

/** Reports each node of the pattern kinds once whose `pattern` is not a regular expression. */
export const checkPatterns = (context: NativeRuleContext): void => {
  const seen = new Set<unknown>()
  for (const kind of PATTERN_KINDS)
    for (const node of context.nodes(kind)) {
      if (seen.has(node.value)) continue
      seen.add(node.value)
      const pattern = badPattern(node)
      if (pattern !== undefined)
        context.report({
          message: `Pattern ${quote(pattern)} is not a regular expression`,
          at: node,
          path: ["pattern"],
        })
    }
}
