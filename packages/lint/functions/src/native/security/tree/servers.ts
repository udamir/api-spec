// The security pack's server rules as tree rules (v1: `../servers.ts`): https servers (every Server object of OpenAPI
// 3.x, OpenAPI 2.0's `schemes`), and the audience and environment of the API's own servers (the root `servers`).

import { getProp, getString, type NodeView } from "@aspec/lint-core"
import { quote, quoteList } from "../../messages.ts"
import { strings } from "../support.ts"
import { port } from "./support.ts"

/** The scheme of a URL, lower-cased; undefined for a URL without one (relative, or a variable). */
const schemeOf = (url: string): string | undefined => /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase()

export const noServerHttp = port({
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

export const inventoryAccess = port({
  id: "inventory-access",
  kinds: ["oas:Server"],
  visit: (node, ctx) => {
    if (isRootServer(node) && getProp(node.value, "x-internal") === undefined)
      ctx.report({ message: `${serverName(node)} has no "x-internal"`, path: ["x-internal"] })
  },
})

export const inventoryEnvironment = port({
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
