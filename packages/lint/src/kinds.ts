// `@aspec/lint/kinds`: the kind-tree provider contract (design chapter 16 §16.3.6, §16.4.8): `defineKinds`,
// `registerKinds` and the members of a kind tree, for third-party formats. The built-in kind trees stay internal.
// `Family` is the declaration `@aspec/lint/rule` publishes, re-exported because `KindsProvider.family` names it.

export { defineKinds, registerKinds } from "@aspec/lint-kinds"
export type {
  Family,
  KindMeta,
  KindNode,
  KindProps,
  KindsProvider,
  KindTree,
  NameSource,
  RequiredSource,
  ScopeOp,
  TypeSource,
} from "@aspec/lint-kinds"
