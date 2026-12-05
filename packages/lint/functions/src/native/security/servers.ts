// The security pack's server rules (OWASP API8:2023 and API9:2023): https servers, and the audience and environment
// of the API's servers. Native behaviour: every Server object of OpenAPI 3.x uses https or wss (vacuum: every level;
// Spectral: the root servers) and OpenAPI 2.0's `schemes` do; the inventory rules check the API's own servers (the
// root `servers`), as the Spectral OWASP ruleset does.

import { getProp, getString } from "@aspec/lint-core"
import { quote, quoteList } from "../messages.ts"
import { packRule, STRINGS, strings, type CheckInput } from "./support.ts"

const SECURE = ["https", "wss"]

/** The scheme of a URL, lower-cased; undefined for a URL without one (relative, or a variable). */
const schemeOf = (url: string): string | undefined => /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase()

export const noServerHttp = packRule({
  id: "no-server-http",
  on: ["oas:Server", "oas:Document"],
  defaults: { schemes: SECURE },
  checks: { schemes: STRINGS },
  check: (input) => {
    const allowed = strings(input.options["schemes"])
    if (input.node.kind === "oas:Document") {
      const schemes = getProp(input.node.value, "schemes")
      for (const [index, scheme] of (Array.isArray(schemes) ? schemes : []).entries())
        if (typeof scheme === "string" && !allowed.includes(scheme.toLowerCase()))
          input.context.report({
            message: `Scheme ${quote(scheme)} is not ${quoteList(allowed)}`,
            path: ["schemes", index],
          })
      return
    }
    const url = getString(input.node.value, "url")
    const scheme = url === undefined ? undefined : schemeOf(url)
    if (url === undefined || scheme === undefined || allowed.includes(scheme)) return
    input.context.report({ message: `Server URL ${quote(url)} does not use ${quoteList(allowed)}`, path: ["url"] })
  },
})

/** The API's own servers: the members of the root `servers`. */
const isRootServer = (input: CheckInput): boolean => input.node.path.length === 2 && input.node.path[0] === "servers"

const serverName = (input: CheckInput): string => `Server ${quote(getString(input.node.value, "url") ?? "")}`

export const inventoryAccess = packRule({
  id: "inventory-access",
  on: ["oas:Server"],
  check: (input) => {
    if (isRootServer(input) && getProp(input.node.value, "x-internal") === undefined)
      input.context.report({ message: `${serverName(input)} has no "x-internal"`, path: ["x-internal"] })
  },
})

const ENVIRONMENTS = "local|sandbox|alpha|beta|test|testing|stag|staging|prod|production|next|preprod|preproduction"

export const inventoryEnvironment = packRule({
  id: "inventory-environment",
  on: ["oas:Server"],
  defaults: { environments: ENVIRONMENTS.split("|") },
  checks: { environments: STRINGS },
  check: (input) => {
    if (!isRootServer(input)) return
    const description = getString(input.node.value, "description")
    const words = strings(input.options["environments"]).map((word) => word.toLowerCase())
    if (description !== undefined && words.some((word) => description.toLowerCase().includes(word))) return
    const message =
      description === undefined
        ? `${serverName(input)} has no "description" that names its environment`
        : `${serverName(input)} has a "description" that names no environment`
    input.context.report({ message, path: ["description"] })
  },
})
