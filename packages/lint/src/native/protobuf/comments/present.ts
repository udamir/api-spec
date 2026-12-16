// `comment-present`: the definitions of the kinds the option names carry a leading or trailing comment, which becomes
// their documentation in generated code (style guide, "Comments"; a comment is read from the source as the
// definition's description). A comment of only whitespace counts as none.

import { getString, type NodeView, type RuleContext, type Visitor } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { qualifiedFieldName, titleOf } from "../model.ts"

/** The kinds of definitions the option can name. */
const KIND_NAMES = ["services", "rpcs", "messages", "fields", "enums"] as const

type KindName = (typeof KIND_NAMES)[number]

/** The node kind of each kind the option can name, and the message about one without a comment. */
const KINDS: Readonly<Record<KindName, { readonly kind: string; readonly message: string }>> = {
  services: { kind: "proto:Service", message: 'Service "{name}" has no comment' },
  rpcs: { kind: "proto:Method", message: 'RPC "{name}" has no comment' },
  messages: { kind: "proto:Message", message: 'Message "{name}" has no comment' },
  fields: { kind: "proto:Field", message: 'Field "{name}" has no comment' },
  enums: { kind: "proto:Enum", message: 'Enum "{name}" has no comment' },
}

interface CommentOptions {
  readonly kinds: readonly string[]
  readonly [key: string]: unknown
}

/** The name a message gives a definition: its simple name; a field's with its message (`Pet.name`). */
const nameOf = (kind: KindName, node: NodeView): string =>
  kind === "fields" ? qualifiedFieldName(node) : titleOf(node)

const visitorOf =
  (kind: KindName): Visitor<undefined, CommentOptions> =>
  (node: NodeView, ctx: RuleContext<undefined, CommentOptions>): void => {
    if (!ctx.options.kinds.includes(kind)) return
    if ((getString(node.value, "description") ?? "").trim() !== "") return
    ctx.report({ message: ctx.message(kind, { name: nameOf(kind, node) }) })
  }

export const commentPresent = defineNativeRule<undefined, CommentOptions>({
  id: "comment-present",
  category: "docs",
  families: ["protoapi"],
  recommended: false,
  summary: "Services, RPCs, messages, fields and enums have a comment",
  options: {
    kinds: {
      type: "string-list",
      default: ["services", "rpcs", "messages"],
      summary: "The kinds of definitions that need a comment",
      values: KIND_NAMES,
    },
  },
  rule: {
    messages: Object.fromEntries(KIND_NAMES.map((name) => [name, KINDS[name].message])),
    kinds: Object.fromEntries(KIND_NAMES.map((name) => [KINDS[name].kind, visitorOf(name)])),
  },
  examples: [
    {
      kind: "invalid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\n// A pet of the store.\nmessage Pet {}\n\nmessage GetPetRequest {}\n\n// The pets of the store.\nservice PetService {\n  rpc GetPet(GetPetRequest) returns (Pet);\n}\n',
      messages: ['Message "GetPetRequest" has no comment', 'RPC "GetPet" has no comment'],
    },
    {
      kind: "valid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\n// A pet of the store.\nmessage Pet {\n  string name = 1;\n}\n\n// The pets of the store.\nservice PetService {\n  // Returns one pet.\n  rpc GetPet(Pet) returns (Pet);\n}\n',
    },
    {
      kind: "invalid",
      document:
        'syntax = "proto3";\n\npackage pets.v1;\n\n// A pet of the store.\nmessage Pet {\n  string name = 1;\n}\n\nenum PetKind {\n  PET_KIND_UNSPECIFIED = 0;\n}\n',
      options: { kinds: ["fields", "enums"] },
      messages: ['Enum "PetKind" has no comment', 'Field "Pet.name" has no comment'],
    },
  ],
})
