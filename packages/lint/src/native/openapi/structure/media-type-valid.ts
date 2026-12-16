// `media-type-valid`: every media type the document names is a valid media type or media range (OpenAPI 3.x Media
// Type keys of `content`: "The key is a media type or media type range" (RFC 6838, RFC 9110); OpenAPI 2.0 `consumes`
// and `produces`: "a list of MIME types"): `type/subtype`, `type/*` or `*/*`, with optional `; name=value` parameters.
// The keys of OpenAPI 3.2 `components/mediaTypes` are component names, not media types: only `content` keys count.

import { getProp, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"

const NAME = "[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*"
const TOKEN = "[A-Za-z0-9!#$%&'*+.^_`|~-]+"
const PARAMETER = `\\s*;\\s*${TOKEN}=(?:${TOKEN}|"(?:[^"\\\\]|\\\\.)*")`
const MEDIA_TYPE = new RegExp(`^(?:\\*/\\*|${NAME}/(?:\\*|${NAME}))(?:${PARAMETER})*\\s*$`)

const report = (ctx: RuleContext, value: unknown, path: readonly (string | number)[]): void => {
  if (typeof value === "string" && !MEDIA_TYPE.test(value))
    ctx.report({ message: ctx.message("invalid", { value: quote(value) }), path })
}

/** The key of a media type in a `content` map (not a component name of `components/mediaTypes`). */
const mediaType = (node: NodeView, ctx: RuleContext): void => {
  if (node.writtenPath.at(-2) === "content") report(ctx, node.key, [])
}

/** OpenAPI 2.0: the `consumes` and `produces` lists of the document and of each operation. */
const lists = (node: NodeView, ctx: RuleContext): void => {
  if (node.version !== "oas2") return
  for (const member of ["consumes", "produces"]) {
    const list = getProp(node.value, member)
    if (Array.isArray(list)) for (const [index, value] of list.entries()) report(ctx, value, [member, index])
  }
}

export const mediaTypeValid = defineNativeRule({
  id: "media-type-valid",
  category: "spec",
  families: ["openapi"],
  recommended: true,
  summary: "Every media type the document names is a valid media type or range",
  rule: {
    messages: { invalid: "Media type {value} is not valid" },
    kinds: { "oas:MediaType": mediaType, Api: lists, "oas:Operation": lists },
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok, content: { json: {} } } }\n",
      messages: ['Media type "json" is not valid'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      responses: { '200': { description: ok, content: { 'application/json; charset=utf-8': {}, 'image/*': {} } } }\n",
    },
  ],
})
