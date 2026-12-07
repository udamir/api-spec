// The security pack's operation rules: write and read operations protected by a security requirement (OWASP
// API2:2023) and admin operations with a requirement of their own (API5:2023, broken function level authorization).
// Native behaviour: the Spectral OWASP ruleset's `checkSecurity` and `differentSecuritySchemes` over the operations of
// the API's paths; `allowEmptyRequirement: false` also reports an empty requirement `{}` (anonymous access), as
// vacuum's `owasp-protection-global-unsafe-strict` does.

import { getProp, isObject, type JsonPath, type NodeView, type RuleContext } from "../../../core/index.ts"
import {
  BOOLEAN,
  documentOf,
  isPathOperation,
  operationName,
  packRule,
  port,
  reportAt,
  STRINGS,
  strings,
} from "./support.ts"

const OPERATION = ["oas:Operation"]

/** An empty requirement object: anonymous access. */
const isEmptyRequirement = (entry: unknown): boolean => isObject(entry) && Object.keys(entry).length === 0

/** The anonymous-access requirements of an operation's effective security, reported where they are written. */
const anonymous = (node: NodeView, ctx: RuleContext, security: readonly unknown[], own: boolean): void => {
  security.forEach((entry: unknown, index) => {
    if (!isEmptyRequirement(entry)) return
    const message = `Operation ${operationName(node)} allows anonymous access`
    if (own) ctx.report({ message, path: ["security", index] })
    else reportAt(ctx, ["security", index], message)
  })
}

const checkSecurity = (node: NodeView, ctx: RuleContext): void => {
  if (!isPathOperation(node) || !strings(ctx.options["methods"]).includes(String(node.key))) return
  const own = getProp(node.value, "security")
  const security = own ?? getProp(documentOf(node), "security")
  if (!Array.isArray(security)) {
    ctx.report({ message: `Operation ${operationName(node)} has no security requirement` })
    return
  }
  if (security.length === 0) {
    ctx.report({ message: `Operation ${operationName(node)} has an empty "security"` })
    return
  }
  if (ctx.options["allowEmptyRequirement"] !== true) anonymous(node, ctx, security, own !== undefined)
}

const writeRestrictedTree = port({ id: "write-restricted", kinds: OPERATION, visit: checkSecurity })

const readRestrictedTree = port({ id: "read-restricted", kinds: OPERATION, visit: checkSecurity })

/** A requirement of an admin operation: where it is written and what the message names. */
interface AdminRequirement {
  readonly at: JsonPath
  readonly name: string
  readonly hash: string
}

interface AdminState {
  readonly admin: AdminRequirement[]
  readonly others: Set<string>
}

const adminSecurityUniqueTree = port<AdminState>({
  id: "admin-security-unique",
  kinds: OPERATION,
  create: () => ({ admin: [], others: new Set() }),
  visit: (node, ctx) => {
    const security = getProp(node.value, "security")
    if (!Array.isArray(security) || !isPathOperation(node)) return
    const admin = String(node.parent("oas:PathItem")?.key).includes(String(ctx.options["adminUrl"]))
    const path = admin ? node.path : undefined
    security.forEach((entry: unknown, index) => {
      if (!isObject(entry)) return
      const hash = JSON.stringify(entry)
      if (path === undefined) ctx.state.others.add(hash)
      else ctx.state.admin.push({ at: [...path, "security", index], name: operationName(node), hash })
    })
  },
  finalize: (ctx) => {
    for (const { at, name, hash } of ctx.state.admin) {
      if (!ctx.state.others.has(hash)) continue
      const message = `Admin operation ${name} has the same security requirement as a non-admin operation`
      ctx.report({ message, at })
    }
  },
})

// ---------------------------------------------------------------------------------------------------------------
// The rules: each tree rule with its options
// ---------------------------------------------------------------------------------------------------------------

const CHECKS = { methods: STRINGS, allowEmptyRequirement: BOOLEAN }

export const writeRestricted = packRule(writeRestrictedTree, {
  defaults: { methods: ["post", "put", "patch", "delete"], allowEmptyRequirement: true },
  checks: CHECKS,
  aliasPins: { "owasp-protection-global-unsafe-strict": { allowEmptyRequirement: false } },
})

export const readRestricted = packRule(readRestrictedTree, {
  defaults: { methods: ["get", "head"], allowEmptyRequirement: true },
  checks: CHECKS,
})

export const adminSecurityUnique = packRule(adminSecurityUniqueTree, {
  defaults: { adminUrl: "/admin" },
  checks: { adminUrl: { expected: "a string", test: (value) => typeof value === "string" } },
})
