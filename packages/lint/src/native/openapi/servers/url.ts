// The `url` of an OpenAPI Server Object, for the rules that inspect it.

import { getProp, type NodeView, type RuleContext, type Visitor } from "../../../core/index.ts"

/** A visitor of OpenAPI servers that passes the server's `url` when it is a string. */
export const urlVisitor =
  (check: (url: string, ctx: RuleContext) => void): Visitor =>
  (node: NodeView, ctx: RuleContext): void => {
    const url = getProp(node.value, "url")
    if (typeof url === "string") check(url, ctx)
  }

/** An OpenAPI 3.1 document with one server URL, for the rules' examples. */
export const serverDocument = (url: string): string =>
  `openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\nservers: [{ url: '${url}' }]\n`
