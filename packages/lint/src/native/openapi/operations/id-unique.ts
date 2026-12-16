// `operation-id-unique`: no two operations share an `operationId` (Operation Object `operationId`: "The id MUST be
// unique among all operations described in the API"). Each later operation with an id already used is reported.

import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { operationName, pathsDocument } from "../support/operation.ts"
import { onObjects } from "../../common/support/visit.ts"

type State = Map<string, string>

const visit = onObjects<State>((value, node, ctx) => {
  const id = value["operationId"]
  if (typeof id !== "string") return
  const first = ctx.state.get(id)
  if (first === undefined) ctx.state.set(id, operationName(node))
  else ctx.report({ message: ctx.message("duplicate", { id: quote(id), first }), path: ["operationId"] })
})

export const operationIdUnique = defineNativeRule<State>({
  id: "operation-id-unique",
  category: "spec",
  families: ["openapi"],
  recommended: true,
  summary: "Every operationId is unique in the document",
  rule: {
    messages: { duplicate: "Operation ID {id} is also used by {first}" },
    create: () => new Map<string, string>(),
    kinds: { "oas:Operation": visit },
  },
  examples: [
    {
      kind: "invalid",
      document: pathsDocument(
        "  /pets:\n    get: { operationId: pets, responses: {} }\n    post: { operationId: pets, responses: {} }\n",
      ),
      messages: ['Operation ID "pets" is also used by "GET /pets"'],
    },
    {
      kind: "valid",
      document: pathsDocument(
        "  /pets:\n    get: { operationId: listPets, responses: {} }\n    post: { operationId: addPet, responses: {} }\n",
      ),
    },
  ],
})
