// `no-empty-servers`, `no-server-example.com` and `no-server-trailing-slash` as tree rules (class C: the document's
// version, the server's list owner), with the v1 checks of `../servers.ts`.

import type { NodeView, RuleContext } from "@aspec/lint-core"
import { xWebhookServers } from "../operations.ts"
import {
  checkUrls,
  exampleCheck,
  exampleOptions,
  nativeEmpty,
  redoclyEmpty,
  redoclyExample,
  redoclyTrailing,
  trailingCheck,
  trailingScope,
  URL_KINDS,
  type ServerNode,
  type UrlCheck,
} from "../servers.ts"
import { isRedocly } from "../support.ts"
import { objectPort } from "./operations.ts"
import { ownerOf, port, versionOf, type Port } from "./support.ts"

const serverNode = (node: NodeView): ServerNode => ({ kind: node.kind, version: versionOf(node), value: node.value })

export const noEmptyServers: Port = (request) => {
  const redocly = isRedocly(request)
  const check = redocly ? redoclyEmpty : nativeEmpty
  return port({
    kinds: redocly ? ["oas:Document"] : ["oas:Document", "asyncapi:Document"],
    visit: (node, ctx) => check(serverNode(node), (problem) => ctx.report(problem)),
  })
}

const urlPort = (scope: "root" | "all", check: UrlCheck) =>
  port({
    kinds: URL_KINDS,
    once: scope === "all",
    visit: (node: NodeView, ctx: RuleContext) =>
      checkUrls(
        serverNode(node),
        { scope, check },
        () => ownerOf(node)?.kind.endsWith(":Document") === true,
        (problem) => ctx.report(problem),
      ),
  })

export const noServerExampleCom: Port = (request) => {
  const options = exampleOptions(request)
  if (isRedocly(request))
    return objectPort(request, { kinds: ["oas:Server"], check: redoclyExample, xWebhooks: xWebhookServers })
  return urlPort("root", exampleCheck(options))
}

export const noServerTrailingSlash: Port = (request) => {
  const scope = trailingScope(request)
  if (isRedocly(request))
    return objectPort(request, { kinds: ["oas:Server"], check: redoclyTrailing, xWebhooks: xWebhookServers })
  return urlPort(scope, trailingCheck)
}
