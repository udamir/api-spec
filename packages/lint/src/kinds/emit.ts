// Kind-tree builder output (`KindRule`) → kind tree in json-crawl syntax (`TreeNode`): `children` become `"/key"`,
// `any` becomes `"/*"`, `anySkipsExtensions` becomes `"/x-*": undefined` (a prefix key that maps extension keys to
// nothing; exact-wins resolution keeps an exact `x-` child), `select`, `onArray` and `base` are carried, the sources of
// canonical properties become `props`. Emitted once per rule object, so shared and recursive positions stay shared.

import { SCOPE_OP, type KindRule, type ScopeCode } from "./rules.ts"
import type { DynamicLabels, TreeMeta, TreeNode } from "./internal-types.ts"
import type { ScopeOp } from "./types.ts"

/** A kind node under construction. */
type Draft = { -readonly [K in keyof TreeMeta]: TreeMeta[K] } & { [path: `/${string}`]: TreeNode | undefined }

const SCOPE_NAMES: Readonly<Record<ScopeCode, ScopeOp>> = {
  [SCOPE_OP.inherit]: "inherit",
  [SCOPE_OP.input]: "input",
  [SCOPE_OP.output]: "output",
  [SCOPE_OP.none]: "none",
  [SCOPE_OP.invert]: "invert",
  [SCOPE_OP.flip]: "flip",
  [SCOPE_OP.action]: "action",
}

/** Labels of a role at a position, which a reference written there keeps: a property is a Field, a header Output. */
const ROLE_LABELS: ReadonlySet<string> = new Set(["Field", "Output"])

const emitted = new WeakMap<KindRule, TreeNode>()
const pickedBy = new WeakMap<TreeNode, readonly TreeNode[]>()

/** The positions an emitted position's `select` can pick (none for a position without `select`). */
export const picksOf = (node: TreeNode): readonly TreeNode[] => pickedBy.get(node) ?? []

const dynamicLabels = (rule: KindRule): DynamicLabels | undefined =>
  rule.enumLike || rule.ioByScope || rule.tagService
    ? { enumLike: rule.enumLike, ioByScope: rule.ioByScope, tagService: rule.tagService }
    : undefined

const meta = (rule: KindRule): Draft => {
  const node: Draft = {
    kind: rule.kind,
    labels: rule.labels,
    refLabels: rule.labels.filter((label) => ROLE_LABELS.has(label)),
    scope: SCOPE_NAMES[rule.scope],
    scopeFree: rule.scopeFree,
    deref: rule.deref,
    refSiblings: rule.refSiblings,
    primitive: rule.primitive,
    props: { name: rule.name, type: rule.type, required: rule.required, deprecated: rule.deprecatable },
    pathKey: rule.pathKey,
  }
  const dynamic = dynamicLabels(rule)
  if (dynamic !== undefined) node.dynamicLabels = dynamic
  return node
}

/** `select` of the emitted position: the emitted position of the rule the builder's selector picks. */
const selectOf =
  (select: NonNullable<KindRule["select"]>) =>
  (value: unknown, container: unknown): TreeNode | undefined => {
    const picked = select(value, container)
    return picked === undefined ? undefined : emitKinds(picked)
  }

const link = (node: Draft, rule: KindRule): void => {
  for (const [key, child] of rule.children) node[`/${key}`] = emitKinds(child)
  if (rule.any !== undefined) node["/*"] = emitKinds(rule.any)
  if (rule.anySkipsExtensions) node["/x-*"] = undefined
  if (rule.onArray !== undefined) node.onArray = emitKinds(rule.onArray)
  if (rule.select !== undefined) {
    node.select = selectOf(rule.select)
    pickedBy.set(
      node,
      rule.picks.map((pick) => emitKinds(pick)),
    )
  }
  node.base = rule.base === rule ? node : emitKinds(rule.base)
}

/** The kind node of a builder rule (emitted once per rule object). */
export const emitKinds = (rule: KindRule): TreeNode => {
  const done = emitted.get(rule)
  if (done !== undefined) return done
  const node = meta(rule)
  emitted.set(rule, node)
  link(node, rule)
  return node
}
