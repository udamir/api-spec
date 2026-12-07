// Type tests of `@api-spec/lint/kinds`: the kind-tree provider contract (design chapter 16 §16.3.6, §16.4.8).

import { expectTypeOf } from "expect-type"
import {
  defineKinds,
  registerKinds,
  type Family,
  type KindMeta,
  type KindNode,
  type KindProps,
  type KindsProvider,
  type KindTree,
  type NameSource,
  type RequiredSource,
  type ScopeOp,
  type TypeSource,
} from "@api-spec/lint/kinds"
import type { Family as RuleFamily } from "@api-spec/lint/rule"

const root: KindNode = {
  kind: "ovl:Document",
  labels: ["Api"],
  props: { name: "infoTitle" },
  "/actions": {
    kind: "",
    "/*": {
      kind: "ovl:Action",
      labels: ["Operation"],
      refLabels: [],
      scope: "input",
      props: { name: "member", type: "schema", required: "member", deprecated: true },
      select: (value) => (typeof value === "string" ? { kind: "ovl:Ref" } : undefined),
    },
  },
}

// a provider returns the version, the revision and the root: the engine derives the rest
const tree: KindTree = { version: "overlay1", revision: 1, root }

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

// `family` is the open `Family` set of `@api-spec/lint/rule` (one declaration)
expectTypeOf<KindsProvider["family"]>().toEqualTypeOf<Family>()
expectTypeOf<Family>().toEqualTypeOf<RuleFamily>()
expectTypeOf<KindNode>().toExtend<KindMeta>()
expectTypeOf<KindMeta["props"]>().toEqualTypeOf<KindProps | undefined>()
expectTypeOf<NameSource>().toEqualTypeOf<"none" | "key" | "member" | "infoTitle" | "value">()
expectTypeOf<TypeSource>().toEqualTypeOf<"none" | "schema" | "enum" | "literal">()
expectTypeOf<RequiredSource>().toEqualTypeOf<"none" | "parentList" | "member">()
expectTypeOf<ScopeOp>().toEqualTypeOf<"inherit" | "input" | "output" | "none" | "invert" | "flip" | "action">()

// what must stay rejected
// @ts-expect-error a provider needs `detect`, `versionOf` and `tree`
defineKinds({ family: "x", prefix: "x" })
// @ts-expect-error an unknown scope operation
const badScope: KindNode = { kind: "x:Y", scope: "sideways" }
// @ts-expect-error a built-in name source is not part of the contract
const builtinName: KindProps = { name: "protoTitle" }
// @ts-expect-error a built-in type source is not part of the contract
const builtinType: KindProps = { type: "protoField" }
// @ts-expect-error a built-in required source is not part of the contract
const builtinRequired: KindProps = { required: "proto" }
// @ts-expect-error labels decided per value are built-in mechanics
const dynamic: KindNode = { kind: "x:Y", dynamicLabels: { enumLike: true } }
// @ts-expect-error the engine derives the id, family, prefix and kind index of a tree
const derived: KindTree = { version: "1", revision: 1, root, id: "x@1", family: "x", prefix: "x", kinds: new Map() }
// @ts-expect-error a tree needs its revision
const noRevision: KindTree = { version: "1", root }
void [badScope, builtinName, builtinType, builtinRequired, dynamic, derived, noRevision]
