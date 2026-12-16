// `rpc-name-pascal`: RPC (method) names are PascalCase (style guide, "Services").

import { defineNativeRule } from "../../catalog/define.ts"
import { caseVisitor, keyOf } from "./case-check.ts"

export const rpcNamePascal = defineNativeRule({
  id: "rpc-name-pascal",
  category: "naming",
  families: ["protoapi"],
  recommended: true,
  summary: "RPC names are PascalCase",
  rule: {
    messages: { casing: 'RPC "{name}" is not PascalCase' },
    kinds: ["proto:Method"],
    visit: caseVisitor("pascal", keyOf),
  },
  examples: [
    {
      kind: "invalid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nmessage Empty {}\n\nservice PetService {\n  rpc ping(Empty) returns (Empty);\n}\n',
      messages: ['RPC "ping" is not PascalCase'],
    },
    {
      kind: "valid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nmessage Empty {}\n\nservice PetService {\n  rpc Ping(Empty) returns (Empty);\n}\n',
    },
  ],
})
