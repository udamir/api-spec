// `server-variables` as a tree rule (class L): the v1 checks of `../server-variables.ts` on every Server object; under
// Redocly's profile `no-undefined-server-variable` (every Server, `x-webhooks` under its vendor facet) and
// `no-server-variables-empty-enum` (the root servers, at the document), as the alias the setting was written as names.

import type { NodeView, RuleContext } from "@aspec/lint-core"
import type { Problem } from "../operations.ts"
import { xWebhookServers } from "../operations.ts"
import { checkEnums, checkRootEnums, checkUsage, facetsOf, undefinedServerVariable } from "../server-variables.ts"
import { isRedocly } from "../support.ts"
import { objectPort } from "./operations.ts"
import { port, type Port } from "./support.ts"

const SERVER = ["oas:Server", "asyncapi:Server"]

const rootEnums = (node: NodeView, ctx: RuleContext): void =>
  checkRootEnums(node.value, (problem: Problem) => ctx.report(problem))

const redoclyVariables: Port = (request) => {
  const alias = request.alias ?? null
  if (alias === "no-server-variables-empty-enum") return port({ kinds: ["oas:Document"], visit: rootEnums })
  return objectPort(request, {
    kinds: ["oas:Server"],
    check: undefinedServerVariable,
    xWebhooks: xWebhookServers,
    // both Redocly rules as one rule (a canonical id under `--compat redocly`)
    ...(alias === "no-undefined-server-variable" ? {} : { document: rootEnums }),
  })
}

export const serverVariables: Port = (request) => {
  if (isRedocly(request)) return redoclyVariables(request)
  const facets = facetsOf(request)
  return port({
    kinds: SERVER,
    visit: (node, ctx) => {
      const report = (problem: Problem): void => ctx.report(problem)
      checkUsage(node.value, facets, report)
      checkEnums(node.value, facets, report)
    },
  })
}
