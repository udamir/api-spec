// `security-scheme-declared`: every name of a security requirement is a declared security scheme (OpenAPI 3.x Security
// Requirement Object: "Each name MUST correspond to a security scheme which is declared in the Security Schemes under
// the Components Object"; OpenAPI 2.0: "declared in the Security Definitions"; AsyncAPI 2.x: "declared in the Security
// Schemes under the Components Object"). OpenAPI 3.2 also allows a URI reference to a Security Scheme Object: a local
// one (`#/…`) must resolve, other documents are not checked here.

import { fromPointer, getPath, getProp, hasOwn, isPlainObject } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { notDefined } from "../../catalog/messages.ts"
import { onObjects } from "../support/visit.ts"

interface State {
  root: unknown
}

/** The declared security schemes of the document. */
const schemesOf = (root: unknown, version: string): unknown =>
  version === "oas2" ? getProp(root, "securityDefinitions") : getProp(getProp(root, "components"), "securitySchemes")

/** True when the requirement's name names a scheme the document declares (or one in another document). */
const isDeclared = (root: unknown, name: string, version: string): boolean => {
  if (version === "oas3_2" && /[#/:]/.test(name))
    return !name.startsWith("#") || isPlainObject(getPath(root, fromPointer(name)))
  const schemes = schemesOf(root, version)
  return isPlainObject(schemes) && hasOwn(schemes, name)
}

const requirement = onObjects<State>((value, node, ctx) => {
  for (const name of Object.keys(value))
    if (!isDeclared(ctx.state.root, name, node.version))
      ctx.report({ message: notDefined("Security scheme", name), path: [name] })
})

const document = (security: string): string =>
  `openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  securitySchemes:\n    api_key: { type: apiKey, name: key, in: header }\nsecurity: ${security}\n`

export const securitySchemeDeclared = defineNativeRule<State>({
  id: "security-scheme-declared",
  category: "spec",
  families: ["openapi", "asyncapi"],
  versions: ["oas2", "oas3_0", "oas3_1", "oas3_2", "async2"],
  recommended: true,
  summary: "Every name of a security requirement is a declared security scheme",
  rule: {
    create: () => ({ root: undefined }),
    kinds: {
      Api(node, ctx) {
        ctx.state.root = node.value
      },
      "oas:SecurityRequirement": requirement,
      "asyncapi:SecurityRequirement": requirement,
    },
  },
  examples: [
    { kind: "invalid", document: document("[{ oauth: [] }]"), messages: ['Security scheme "oauth" is not defined'] },
    { kind: "valid", document: document("[{ api_key: [] }]") },
  ],
})
