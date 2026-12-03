// ProtoAPI 0.1 kind tree. Kinds are positional; references are collected, never followed (03 §3.3).

import { mapOf, rule, SCOPE_OP, type KindRule, type RuleSpec } from "./rules.ts"

const F = "protoapi"
const node = (name: string, spec: RuleSpec): KindRule =>
  rule(`proto:${name}`, F, { deref: false, deprecatable: true, ...spec })

/** The ProtoAPI 0.x tree. */
export const protoapiTree = (): KindRule => {
  // a type position (`items`, map key and value, a method's `schema`): not a node, its `$ref` is collected
  const position = rule("", F, { deref: false })
  const typed = { items: position, propertyNames: position, additionalProperties: position }
  const field = node("Field", {
    labels: ["Field"],
    name: "key",
    type: "protoField",
    required: "proto",
    children: typed,
  })
  const message = node("Message", {
    labels: ["Type"],
    name: "protoTitle",
    type: "message",
    children: { properties: mapOf(field), oneofs: mapOf(node("Oneof", { name: "key" })) },
  })
  const enumRule = node("Enum", {
    labels: ["Type", "Enum"],
    name: "protoTitle",
    type: "enum",
    children: { values: mapOf(node("EnumValue", { labels: ["EnumValue"], name: "key" })) },
  })
  const extension = node("Extension", {
    labels: ["Field"],
    name: "protoTitle",
    type: "protoField",
    required: "proto",
    children: typed,
  })
  const io = { type: "protoMethodMessage", children: { schema: position } } as const
  const method = node("Method", {
    labels: ["Operation"],
    name: "key",
    children: {
      request: node("Request", { labels: ["Input"], scope: SCOPE_OP.input, ...io }),
      response: node("Response", { labels: ["Output"], scope: SCOPE_OP.output, ...io }),
    },
  })
  const service = node("Service", { labels: ["Service"], name: "protoTitle", children: { methods: mapOf(method) } })
  const components = rule("", F, {
    deref: false,
    children: { messages: mapOf(message), enums: mapOf(enumRule), extensions: mapOf(extension) },
  })
  return node("Document", {
    labels: ["Api"],
    deprecatable: false,
    children: { files: mapOf(node("File", { name: "key" })), services: mapOf(service), components },
  })
}
