// `response-code-valid`: every key of a Responses Object is a response code (Responses Object: "Any HTTP status code
// can be used as the property name, but only one property per code"; OpenAPI 3.x also allows the ranges "1XX" to
// "5XX" and `default`; OpenAPI 2.0 allows codes and `default`). Extension members are not codes.

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { onObjects } from "../../common/support/visit.ts"

const CODE = /^[1-5]\d\d$/
const RANGE = /^[1-5]XX$/

const isCode = (key: string, version: string): boolean =>
  key === "default" || key.startsWith("x-") || CODE.test(key) || (version !== "oas2" && RANGE.test(key))

const visit = onObjects((value, node, ctx) => {
  for (const key of Object.keys(value))
    if (!isCode(key, node.version)) ctx.report({ message: ctx.message("invalid", { code: quote(key) }), path: [key] })
})

const document = (code: string): string =>
  `openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths:\n  /pets:\n    get:\n      responses: { '${code}': { description: ok } }\n`

export const responseCodeValid = defineNativeRule({
  id: "response-code-valid",
  category: "spec",
  families: ["openapi"],
  recommended: true,
  summary: "Every key of a Responses object is a response code, a range or default",
  rule: { messages: { invalid: "Response code {code} is not valid" }, kinds: { "oas:Responses": visit } },
  examples: [
    { kind: "invalid", document: document("20"), messages: ['Response code "20" is not valid'] },
    { kind: "valid", document: document("2XX") },
  ],
})
