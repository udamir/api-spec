// `service-name-pascal`: service names are PascalCase (style guide, "Services").

import { defineNativeRule } from "../../catalog/define.ts"
import { titleOf } from "../model.ts"
import { caseVisitor } from "./case-check.ts"

export const serviceNamePascal = defineNativeRule({
  id: "service-name-pascal",
  category: "naming",
  families: ["protoapi"],
  recommended: true,
  summary: "Service names are PascalCase",
  rule: {
    messages: { casing: 'Service "{name}" is not PascalCase' },
    kinds: ["proto:Service"],
    visit: caseVisitor("pascal", titleOf),
  },
  examples: [
    {
      kind: "invalid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nmessage Empty {}\n\nservice pet_service {\n  rpc Ping(Empty) returns (Empty);\n}\n',
      messages: ['Service "pet_service" is not PascalCase'],
    },
    {
      kind: "valid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\nmessage Empty {}\n\nservice PetService {\n  rpc Ping(Empty) returns (Empty);\n}\n',
    },
  ],
})
