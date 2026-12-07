// The security pack's server rules (OWASP API8:2023 and API9:2023): https servers, and the audience and environment
// of the API's servers. Native behaviour: every Server object of OpenAPI 3.x uses https or wss (vacuum: every level;
// Spectral: the root servers) and OpenAPI 2.0's `schemes` do; the inventory rules check the API's own servers (the
// root `servers`), as the Spectral OWASP ruleset does.

import { getProp, getString, type NodeView } from "../../../core/index.ts"
import { quote, quoteList } from "../messages.ts"
import { packRule, port, STRINGS, strings } from "./support.ts"

/** The scheme of a URL, lower-cased; undefined for a URL without one (relative, or a variable). */
const schemeOf = (url: string): string | undefined => /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase()

const noServerHttpTree = port({
  id: "no-server-http",
  kinds: {
    "oas:Server": (node, ctx) => {
      const allowed = strings(ctx.options["schemes"])
      const url = getString(node.value, "url")
      const scheme = url === undefined ? undefined : schemeOf(url)
      if (url === undefined || scheme === undefined || allowed.includes(scheme)) return
      ctx.report({ message: `Server URL ${quote(url)} does not use ${quoteList(allowed)}`, path: ["url"] })
    },
    "oas:Document": (node, ctx) => {
      const schemes = getProp(node.value, "schemes")
      if (!Array.isArray(schemes)) return
      const allowed = strings(ctx.options["schemes"])
      for (const [index, scheme] of schemes.entries())
        if (typeof scheme === "string" && !allowed.includes(scheme.toLowerCase()))
          ctx.report({ message: `Scheme ${quote(scheme)} is not ${quoteList(allowed)}`, path: ["schemes", index] })
    },
  },
})

/** The API's own servers: the members of the root `servers`. */
const isRootServer = (node: NodeView): boolean => {
  const path = node.path
  return path.length === 2 && path[0] === "servers"
}

const serverName = (node: NodeView): string => `Server ${quote(getString(node.value, "url") ?? "")}`

const inventoryAccessTree = port({
  id: "inventory-access",
  kinds: ["oas:Server"],
  visit: (node, ctx) => {
    if (isRootServer(node) && getProp(node.value, "x-internal") === undefined)
      ctx.report({ message: `${serverName(node)} has no "x-internal"`, path: ["x-internal"] })
  },
})

const inventoryEnvironmentTree = port({
  id: "inventory-environment",
  kinds: ["oas:Server"],
  visit: (node, ctx) => {
    if (!isRootServer(node)) return
    const description = getString(node.value, "description")
    const words = strings(ctx.options["environments"]).map((word) => word.toLowerCase())
    if (description !== undefined && words.some((word) => description.toLowerCase().includes(word))) return
    const message =
      description === undefined
        ? `${serverName(node)} has no "description" that names its environment`
        : `${serverName(node)} has a "description" that names no environment`
    ctx.report({ message, path: ["description"] })
  },
})

// ---------------------------------------------------------------------------------------------------------------
// The rules: each tree rule with its options
// ---------------------------------------------------------------------------------------------------------------

export const noServerHttp = packRule(noServerHttpTree, {
  defaults: { schemes: ["https", "wss"] },
  checks: { schemes: STRINGS },
})

export const inventoryAccess = packRule(inventoryAccessTree)

const ENVIRONMENTS = "local|sandbox|alpha|beta|test|testing|stag|staging|prod|production|next|preprod|preproduction"

export const inventoryEnvironment = packRule(inventoryEnvironmentTree, {
  defaults: { environments: ENVIRONMENTS.split("|") },
  checks: { environments: STRINGS },
})
