// security-scope-defined-for-admin: an administrative operation (its path matches the option `pattern`) needs other
// credentials than the ordinary operations: other schemes, or scopes the ordinary operations do not ask for. Operations
// are compared by the set of their security requirements (OpenAPI Security Requirement Object: alternatives, each a set
// of schemes with their scopes).

import { codePointCompare, isObject, type JsonPath } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { apiOperation, securityOf } from "../support/operations.ts"

/** An operation of the document as the rule compares them. */
interface Seen {
  readonly name: string
  readonly at: JsonPath
  readonly admin: boolean
  readonly security: string
}

interface State {
  readonly pattern: RegExp
  readonly operations: Seen[]
}

const sortedStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(String).sort(codePointCompare) : []

/** One requirement in a canonical form: its schemes in order, each with its scopes in order. */
const requirementKey = (requirement: unknown): string => {
  if (!isObject(requirement)) return JSON.stringify(requirement)
  const schemes = Object.keys(requirement).sort(codePointCompare)
  return JSON.stringify(schemes.map((scheme) => [scheme, sortedStrings(requirement[scheme])]))
}

/** The security of an operation in a canonical form: the distinct requirements in order. */
const securityKey = (requirements: readonly unknown[]): string =>
  JSON.stringify([...new Set(requirements.map(requirementKey))].sort(codePointCompare))

export const adminScope = defineNativeRule<State, { pattern: string }>({
  id: "security-scope-defined-for-admin",
  category: "security",
  families: ["openapi"],
  recommended: false,
  pack: "security",
  summary: "Administrative operations need other security requirements than ordinary operations",
  options: {
    pattern: {
      type: "string",
      default: "(?:^|/)admin(?:/|$)",
      summary: "A regular expression (case-insensitive) matching the paths of administrative operations",
    },
  },
  rule: {
    messages: {
      shared: "Administrative operation {operation} has the same security requirements as ordinary operations",
    },
    kinds: ["oas:Operation"],
    create: (options) => ({ pattern: new RegExp(options.pattern, "i"), operations: [] }),
    visit(node, ctx) {
      const operation = apiOperation(node)
      if (operation === undefined) return
      ctx.state.operations.push({
        name: operation.name,
        at: node.path,
        admin: ctx.state.pattern.test(operation.path),
        security: securityKey(securityOf(node)),
      })
    },
    finalize(ctx) {
      const ordinary = new Set(ctx.state.operations.filter((seen) => !seen.admin).map((seen) => seen.security))
      for (const seen of ctx.state.operations)
        if (seen.admin && ordinary.has(seen.security))
          ctx.report({ message: ctx.message("shared", { operation: seen.name }), at: seen.at })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\nsecurity: [{ oauth: [read] }]\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok } }\n  /admin/users:\n    delete:\n      responses: { '204': { description: ok } }\ncomponents:\n  securitySchemes:\n    oauth:\n      type: oauth2\n      flows: { clientCredentials: { tokenUrl: 'https://auth.example.com/token', scopes: { read: r, admin: a } } }\n",
      messages: [
        'Administrative operation "DELETE /admin/users" has the same security requirements as ordinary operations',
      ],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\nsecurity: [{ oauth: [read] }]\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok } }\n  /admin/users:\n    delete:\n      security: [{ oauth: [admin] }]\n      responses: { '204': { description: ok } }\ncomponents:\n  securitySchemes:\n    oauth:\n      type: oauth2\n      flows: { clientCredentials: { tokenUrl: 'https://auth.example.com/token', scopes: { read: r, admin: a } } }\n",
    },
  ],
})
