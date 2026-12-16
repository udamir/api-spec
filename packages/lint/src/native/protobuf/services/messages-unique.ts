// `rpc-messages-unique`: every RPC has request and response messages of its own, used by no other RPC and not both as
// its request and its response. A message shared between RPCs cannot gain a field for one RPC without changing the
// other, so the API best practices give each RPC its own wrapper messages, even when they start out empty.
//
// The RPCs are visited in document order; the first use of a message owns it, and every later use is reported with
// the first one named.

import { defineNativeRule } from "../../catalog/define.ts"
import { rpcSide, type RpcSide } from "./io.ts"

export const rpcMessagesUnique = defineNativeRule<Map<string, RpcSide>>({
  id: "rpc-messages-unique",
  category: "design",
  families: ["protoapi"],
  recommended: true,
  summary: "Every RPC has request and response messages no other RPC uses",
  rule: {
    messages: {
      shared: 'RPC "{rpc}" shares its {role} message "{message}" with the {otherRole} of "{other}"',
    },
    kinds: ["proto:Request", "proto:Response"],
    create: () => new Map<string, RpcSide>(),
    visit(node, ctx) {
      const side = rpcSide(node)
      const first = ctx.state.get(side.message)
      if (first === undefined) {
        ctx.state.set(side.message, side)
        return
      }
      const other = first.service === side.service ? first.rpc : `${first.service}.${first.rpc}`
      ctx.report({
        message: ctx.message("shared", { ...side, otherRole: first.role, other }),
      })
    },
  },
  examples: [
    {
      kind: "invalid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nmessage GetPetRequest {}\n\nmessage Pet {}\n\nservice PetService {\n  rpc GetPet(GetPetRequest) returns (Pet);\n  rpc UpdatePet(Pet) returns (Pet);\n}\n',
      messages: [
        'RPC "UpdatePet" shares its request message "pets.v1.Pet" with the response of "GetPet"',
        'RPC "UpdatePet" shares its response message "pets.v1.Pet" with the response of "GetPet"',
      ],
    },
    {
      kind: "valid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nmessage GetPetRequest {}\n\nmessage GetPetResponse {}\n\nservice PetService {\n  rpc GetPet(GetPetRequest) returns (GetPetResponse);\n}\n',
    },
  ],
})
