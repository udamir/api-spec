// The security pack's operation rules: write and read operations protected by a security requirement (OWASP
// API2:2023) and admin operations with a requirement of their own (API5:2023, broken function level authorization).
// Native behaviour: the Spectral OWASP ruleset's `checkSecurity` and `differentSecuritySchemes` over the operations of
// the API's paths; `allowEmptyRequirement: false` also reports an empty requirement `{}` (anonymous access), as
// vacuum's `owasp-protection-global-unsafe-strict` does.

import { getProp, isObject, type ModelNode } from "@aspec/lint-core"
import {
  BOOLEAN,
  isPathOperation,
  operationName,
  packRule,
  reportAt,
  STRINGS,
  strings,
  type CheckInput,
} from "./support.ts"
import { documentNode } from "../meta/support.ts"

const OPERATION = ["oas:Operation"]

/** An empty requirement object: anonymous access. */
const isEmptyRequirement = (entry: unknown): boolean => isObject(entry) && Object.keys(entry).length === 0

const checkSecurity = (input: CheckInput): void => {
  const { node, options } = input
  if (!isPathOperation(node) || !strings(options["methods"]).includes(String(node.key))) return
  const name = operationName(node)
  const own = getProp(node.value, "security")
  const security = own ?? getProp(documentNode(node).value, "security")
  if (!Array.isArray(security)) {
    input.context.report({ message: `Operation ${name} has no security requirement` })
    return
  }
  if (security.length === 0) {
    input.context.report({ message: `Operation ${name} has an empty "security"` })
    return
  }
  if (options["allowEmptyRequirement"] === true) return
  security.forEach((entry: unknown, index) => {
    if (!isEmptyRequirement(entry)) return
    const message = `Operation ${name} allows anonymous access`
    if (own === undefined) reportAt(input, ["security", index], message)
    else input.context.report({ message, path: ["security", index] })
  })
}

const CHECKS = { methods: STRINGS, allowEmptyRequirement: BOOLEAN }

export const writeRestricted = packRule({
  id: "write-restricted",
  on: OPERATION,
  defaults: { methods: ["post", "put", "patch", "delete"], allowEmptyRequirement: true },
  checks: CHECKS,
  aliasPins: { "owasp-protection-global-unsafe-strict": { allowEmptyRequirement: false } },
  check: checkSecurity,
})

export const readRestricted = packRule({
  id: "read-restricted",
  on: OPERATION,
  defaults: { methods: ["get", "head"], allowEmptyRequirement: true },
  checks: CHECKS,
  check: checkSecurity,
})

interface AdminState {
  readonly admin: { readonly node: ModelNode; readonly index: number; readonly hash: string }[]
  readonly others: Set<string>
}

/** The security requirements an operation writes itself, with their positions. */
const ownRequirements = (node: ModelNode): { readonly index: number; readonly hash: string }[] => {
  const security = getProp(node.value, "security")
  if (!Array.isArray(security)) return []
  return security.flatMap((entry: unknown, index) => (isObject(entry) ? [{ index, hash: JSON.stringify(entry) }] : []))
}

export const adminSecurityUnique = packRule<AdminState>({
  id: "admin-security-unique",
  on: OPERATION,
  defaults: { adminUrl: "/admin" },
  checks: { adminUrl: { expected: "a string", test: (value) => typeof value === "string" } },
  state: () => ({ admin: [], others: new Set() }),
  check: ({ node, options }, state) => {
    if (!isPathOperation(node)) return
    const admin = String(node.parent("oas:PathItem")?.key).includes(String(options["adminUrl"]))
    for (const { index, hash } of ownRequirements(node))
      if (admin) state.admin.push({ node, index, hash })
      else state.others.add(hash)
  },
  finalize: (state, context) => {
    for (const { node, index, hash } of state.admin) {
      if (!state.others.has(hash)) continue
      const message = `Admin operation ${operationName(node)} has the same security requirement as a non-admin operation`
      context.report({ message, at: node, path: ["security", index] })
    }
  },
})
