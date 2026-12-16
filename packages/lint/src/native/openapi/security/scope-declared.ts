// `security-scope-declared`: every scope a security requirement lists for an OAuth2 scheme is one of the scheme's
// scopes (Security Requirement Object: "If the security scheme is of type "oauth2" or "openIdConnect", then the value
// is a list of scope names required for the execution"; the OAuth Flow Object's `scopes`, OpenAPI 2.0's Security
// Scheme `scopes`, list them). OpenID Connect scopes are discovered at run time and not checked.

import { getProp, isPlainObject, type JsonObject } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { resolveLocal } from "../../common/support/resolve.ts"
import { captureRoot, createRootState, type RootState } from "../../common/support/root.ts"
import { onObjects } from "../../common/support/visit.ts"

/** The scheme a requirement names (references followed), or undefined. */
const schemeOf = (root: unknown, name: string, version: string): JsonObject | undefined => {
  const schemes =
    version === "oas2" ? getProp(root, "securityDefinitions") : getProp(getProp(root, "components"), "securitySchemes")
  const scheme = resolveLocal(root, getProp(schemes, name))
  return isPlainObject(scheme) && scheme["type"] === "oauth2" ? scheme : undefined
}

/** The scopes an OAuth2 scheme defines, over all its flows (OpenAPI 3.x) or its own `scopes` (OpenAPI 2.0). */
const scopesOf = (scheme: JsonObject): Set<string> => {
  const flows = scheme["flows"]
  const maps = isPlainObject(flows) ? Object.values(flows).map((flow) => getProp(flow, "scopes")) : [scheme["scopes"]]
  return new Set(maps.flatMap((scopes) => (isPlainObject(scopes) ? Object.keys(scopes) : [])))
}

const visit = onObjects<RootState>((value, node, ctx) => {
  for (const [name, scopes] of Object.entries(value)) {
    const scheme = schemeOf(ctx.state.root, name, node.version)
    if (scheme === undefined || !Array.isArray(scopes)) continue
    const defined = scopesOf(scheme)
    for (const [index, scope] of scopes.entries())
      if (typeof scope === "string" && !defined.has(scope))
        ctx.report({
          message: ctx.message("undefined", { scope: quote(scope), name: quote(name) }),
          path: [name, index],
        })
  }
})

const document = (scopes: string): string =>
  `openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  securitySchemes:\n    auth:\n      type: oauth2\n      flows: { clientCredentials: { tokenUrl: 'https://auth.petstore.io/token', scopes: { read: Read } } }\nsecurity: [{ auth: ${scopes} }]\n`

export const securityScopeDeclared = defineNativeRule<RootState>({
  id: "security-scope-declared",
  category: "spec",
  families: ["openapi"],
  recommended: true,
  summary: "Every scope a security requirement lists is defined by its OAuth2 scheme",
  rule: {
    messages: { undefined: "Scope {scope} is not defined in security scheme {name}" },
    create: createRootState,
    kinds: { Api: captureRoot, "oas:SecurityRequirement": visit },
  },
  examples: [
    {
      kind: "invalid",
      document: document("[write]"),
      messages: ['Scope "write" is not defined in security scheme "auth"'],
    },
    { kind: "valid", document: document("[read]") },
  ],
})
