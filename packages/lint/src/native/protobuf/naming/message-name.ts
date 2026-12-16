// `message-name-pascal`: message names are PascalCase, nested messages included (style guide, "Message and field names").

import { defineNativeRule } from "../../catalog/define.ts"
import { titleOf } from "../model.ts"
import { caseVisitor } from "./case-check.ts"

export const messageNamePascal = defineNativeRule({
  id: "message-name-pascal",
  category: "naming",
  families: ["protoapi"],
  recommended: true,
  summary: "Message names are PascalCase",
  rule: {
    messages: { casing: 'Message "{name}" is not PascalCase' },
    kinds: ["proto:Message"],
    visit: caseVisitor("pascal", titleOf),
  },
  examples: [
    {
      kind: "invalid",
      document: 'syntax = "proto3";\n\npackage pets.v1;\n\nmessage pet_info {}\n',
      messages: ['Message "pet_info" is not PascalCase'],
    },
    { kind: "valid", document: 'syntax = "proto3";\n\npackage pets.v1;\n\nmessage PetInfo {}\n' },
  ],
})
