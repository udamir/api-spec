// spectral-rulesets' `asyncApiSecurity`: security requirements name defined schemes and, for OAuth2, known scopes.

import { isObjectLike, isPlainObject, type FunctionResult } from "../../../core/index.ts"
import { checked, defineFunction } from "../define/define.ts"

const OAUTH2_FLOWS = ["implicit", "password", "clientCredentials", "authorizationCode"]

const member = (value: unknown, key: string): unknown => {
  if (!isObjectLike(value)) return undefined
  const found: unknown = Reflect.get(value, key)
  return found
}

/** Object.keys as JavaScript applies it to any value (it throws for `null` and `undefined`). */
const keysOf = (value: unknown): string[] => {
  if (value === null || value === undefined) throw new TypeError("Cannot convert undefined or null to object")
  return typeof value === "string" ? Object.keys(value) : isObjectLike(value) ? Object.keys(value) : []
}

const scopesOf = (flows: unknown): string[] => {
  const scopes = new Set<string>()
  for (const name of OAUTH2_FLOWS) {
    const flow = member(flows, name)
    if (isPlainObject(flow)) for (const scope of keysOf(flow["scopes"])) scopes.add(scope)
  }
  return [...scopes]
}

export const asyncApiSecurity = defineFunction(
  {
    name: "asyncApiSecurity",
    input: checked<Readonly<Record<string, readonly string[]>>>({
      type: "object",
      additionalProperties: { type: "array", items: { type: "string" } },
    }),
    options: checked<{ readonly objectType?: "Server" | "Operation" }>({
      type: "object",
      properties: { objectType: { type: "string", enum: ["Server", "Operation"] } },
    }),
  },
  (target, { objectType }, context) => {
    const results: FunctionResult[] = []
    const schemes = member(member(context.document.data, "components"), "securitySchemes") ?? {}
    const names = keysOf(schemes)
    for (const [key, scopes] of Object.entries(target)) {
      if (!names.includes(key))
        results.push({
          message: `${String(objectType)} must not reference an undefined security scheme.`,
          path: [...context.path, key],
        })
      const scheme = member(schemes, key)
      if (member(scheme, "type") !== "oauth2") continue
      const available = scopesOf(member(scheme, "flows") ?? {})
      scopes.forEach((scope, i) => {
        if (!available.includes(scope))
          results.push({
            message: `Non-existing security scope for the specified security scheme. Available: [${available.join(", ")}]`,
            path: [...context.path, key, i],
          })
      })
    }
    return results
  },
)
