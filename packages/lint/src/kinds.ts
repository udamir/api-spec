// `@aspec/lint/kinds`: the kind-tree provider contract (design chapter 16 §16.3.6, §16.4.8): `defineKinds`,
// `registerKinds` and the meta members of a kind tree, for third-party formats. The built-in kind trees stay internal.

export { defineKinds, registerKinds } from "@aspec/lint-kinds"
export type {
  DynamicLabels,
  KindMeta,
  KindNode,
  KindProps,
  KindsProvider,
  KindTree,
  NameSource,
  RequiredSource,
  Scope,
  ScopeOp,
  TypeSource,
} from "@aspec/lint-kinds"
export type { FormatFamily } from "@aspec/lint-core"
