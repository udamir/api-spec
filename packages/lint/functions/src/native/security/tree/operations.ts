// The security pack's operation rules as tree rules (v1: `../operations.ts`): write and read operations protected by a
// security requirement, admin operations with a requirement of their own (a collector: the requirements of non-admin
// operations are known only after the walk).

import { getProp, isObject, type JsonPath, type NodeView, type RuleContext } from "@aspec/lint-core"
import { strings } from "../support.ts"
import { documentOf, isPathOperation, operationName, port, reportAt } from "./support.ts"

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

export const writeRestricted = port({ id: "write-restricted", kinds: OPERATION, visit: checkSecurity })

export const readRestricted = port({ id: "read-restricted", kinds: OPERATION, visit: checkSecurity })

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

export const adminSecurityUnique = port<AdminState>({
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
