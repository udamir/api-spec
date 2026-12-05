// Tree ports of the response rules (`../responses.ts`; stage T1): `operation-4xx-problem-details-rfc7807` (each response
// once, by the status code at its referencing site), `response-contains-header` and `response-contains-property`
// (the responses of each operation, reported at absolute paths).

import { defineRule } from "@aspec/lint-core"
import { missingHeaders, missingProperties, problemResponse } from "../responses.ts"
import { rootOf, siteKey } from "./nav.ts"
import type { Port } from "./port.ts"

const rfc7807: Port = (request) =>
  defineRule({
    id: "operation-4xx-problem-details-rfc7807",
    severity: "warn",
    kinds: ["oas:Response"],
    visit: (node, ctx) =>
      problemResponse(request, { key: siteKey(node), value: node.value, path: node.path }, rootOf(node), {
        own: (message) => ctx.report({ message, onKey: true }),
        at: (message, at) => ctx.report({ message, at, onKey: true }),
      }),
  })

const operationResponses =
  (id: string, check: typeof missingHeaders): Port =>
  (request) =>
    defineRule({
      id,
      severity: "warn",
      once: false,
      kinds: ["oas:Operation"],
      visit: (node, ctx) =>
        check(request, node, rootOf(node), (message, at) => ctx.report({ message, at, onKey: true })),
    })

export const RESPONSE_PORTS: Readonly<Record<string, Port>> = {
  "operation-4xx-problem-details-rfc7807": rfc7807,
  "response-contains-header": operationResponses("response-contains-header", missingHeaders),
  "response-contains-property": operationResponses("response-contains-property", missingProperties),
}
