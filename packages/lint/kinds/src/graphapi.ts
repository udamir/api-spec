// The GraphAPI kind tree (gqlapi 0.6 documents, `graphapi: "1.0"`), written by hand in json-crawl syntax: queries,
// mutations, subscriptions and the components (objects, interfaces, input objects, enums, unions, scalars, directives).
// References are collected, never followed (as ProtoAPI): a field's `$ref` names its type.

import type { KindNode, KindProps } from "./types.ts"

const MEMBER: KindProps = { name: "key", deprecated: true }
const TYPE: KindProps = { name: "protoTitle", deprecated: true }

const gql = (kind: string, labels: readonly string[], rest: Partial<KindNode> = {}): KindNode => {
  const node: KindNode = {
    kind: `gql:${kind}`,
    labels,
    refLabels: [],
    deref: false,
    props: MEMBER,
    ...rest,
  }
  return node
}

const mapOf = (child: KindNode): KindNode => ({ kind: "", deref: false, "/*": child })

/** The GraphAPI tree (built once per process by the catalog). */
export const graphapiTree = (): KindNode => {
  const args = mapOf(gql("Argument", ["Field", "Input"]))
  const field = gql("Field", ["Field"], { "/args": args })
  const methods = mapOf(field)
  const operation = gql("Operation", ["Operation"], { "/args": args })
  const type = (kind: string, labels: readonly string[], members: Partial<KindNode> = {}): KindNode =>
    gql(kind, ["Type", ...labels], { props: TYPE, ...members })
  return {
    kind: "gql:Document",
    labels: ["Api"],
    refLabels: [],
    deref: false,
    props: { name: "none" },
    "/queries": mapOf(operation),
    "/mutations": mapOf(operation),
    "/subscriptions": mapOf(operation),
    "/components": {
      kind: "",
      deref: false,
      "/objects": mapOf(type("Object", [], { "/methods": methods })),
      "/interfaces": mapOf(type("Interface", [], { "/methods": methods })),
      "/inputObjects": mapOf(
        type("InputObject", ["Input"], { "/properties": mapOf(gql("InputField", ["Field", "Input"])) }),
      ),
      "/enums": mapOf(type("Enum", ["Enum"], { "/values": mapOf(gql("EnumValue", ["EnumValue"])) })),
      "/unions": mapOf(type("Union", [])),
      "/scalars": mapOf(type("Scalar", [])),
      "/directives": mapOf(gql("Directive", [], { "/args": args })),
    },
  }
}
