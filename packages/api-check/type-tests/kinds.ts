// Type tests of `@aspec/lint/kinds`: the kind-tree provider contract (design chapter 16 §16.3.6, §16.4.8).

import { expectTypeOf } from "expect-type"
import { defineKinds, registerKinds, type KindNode, type KindsProvider, type KindTree } from "@aspec/lint/kinds"

const root: KindNode = {
  kind: "ovl:Document",
  labels: ["Api"],
  props: { name: "infoTitle" },
  "/actions": { kind: "", "/*": { kind: "ovl:Action", props: { name: "member" } } },
}

const tree: KindTree = {
  id: "overlay@1.0",
  family: "overlay",
  version: "overlay1",
  prefix: "ovl",
  revision: 1,
  kinds: new Map(),
  root,
}

const overlay = defineKinds({
  family: "overlay",
  prefix: "ovl",
  detect: (value) => typeof value === "object" && value !== null && "overlay" in value,
  versionOf: () => "overlay1",
  tree: (version) => (version === "overlay1" ? tree : undefined),
})
expectTypeOf(overlay).toEqualTypeOf<KindsProvider>()
expectTypeOf(registerKinds).parameter(0).toEqualTypeOf<KindsProvider>()
expectTypeOf(registerKinds).returns.toEqualTypeOf<void>()

// what must stay rejected
// @ts-expect-error a provider needs `detect`, `versionOf` and `tree`
defineKinds({ family: "x", prefix: "x" })
// @ts-expect-error an unknown scope operation
const badScope: KindNode = { kind: "x:Y", scope: "sideways" }
void badScope
