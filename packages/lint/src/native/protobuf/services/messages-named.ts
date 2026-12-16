// `rpc-messages-named-after-rpc`: the request message of RPC `Foo` is `FooRequest` and its response message
// `FooResponse`, which ties each message to the one RPC it serves (style guide, "Services"). Messages are compared by
// their simple name, so a request type nested in another message or declared in another package still counts.

import { defineNativeRule } from "../../catalog/define.ts"
import { simpleName } from "../model.ts"
import { rpcSide } from "./io.ts"

const SUFFIX = { request: "Request", response: "Response" } as const

export const rpcMessagesNamedAfterRpc = defineNativeRule({
  id: "rpc-messages-named-after-rpc",
  category: "naming",
  families: ["protoapi"],
  recommended: false,
  summary: "The request and response messages of every RPC are named after it",
  rule: {
    messages: {
      request: 'Request message of RPC "{rpc}" is "{message}" instead of "{expected}"',
      response: 'Response message of RPC "{rpc}" is "{message}" instead of "{expected}"',
    },
    kinds: ["proto:Request", "proto:Response"],
    visit(node, ctx) {
      const side = rpcSide(node)
      const message = simpleName(side.message)
      const expected = `${side.rpc}${SUFFIX[side.role]}`
      if (message !== expected) ctx.report({ message: ctx.message(side.role, { rpc: side.rpc, message, expected }) })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nmessage PetQuery {}\n\nmessage Pet {}\n\nservice PetService {\n  rpc GetPet(PetQuery) returns (Pet);\n}\n',
      messages: [
        'Request message of RPC "GetPet" is "PetQuery" instead of "GetPetRequest"',
        'Response message of RPC "GetPet" is "Pet" instead of "GetPetResponse"',
      ],
    },
    {
      kind: "valid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nmessage GetPetRequest {}\n\nmessage GetPetResponse {}\n\nservice PetService {\n  rpc GetPet(GetPetRequest) returns (GetPetResponse);\n}\n',
    },
  ],
})
