// nimma 0.2.3's traversal zones. When no walked expression starts with a deep step, nimma restricts its walk to a
// tree of keys built from the expressions (through a Proxy), and visits restricted object members in the order of
// that tree. The restriction ends at arrays, at `**` and at `*`'s children; it has known gaps (`$.*..x` sees nothing).

import { hasOwn, isObject, itemAt } from "@api-spec/lint-core"
import type { RawNode } from "./jsonpath-parser.ts"

/** A zone: a key tree; `*` stands for any key, `**` (value `null`) for anything below. */
export interface Zone {
  [key: string]: Zone | null
}

export type ZoneOp =
  | { readonly op: "expand"; readonly key: string }
  | { readonly op: "multiple"; readonly keys: readonly string[] }
  | { readonly op: "resize" }
  | { readonly op: "allIn" }

/** How an expression takes part in nimma's zones. */
export type ZonePlan =
  | { readonly kind: "none" }
  | { readonly kind: "destroy" }
  | { readonly kind: "ops"; readonly ops: readonly ZoneOp[]; readonly key: string }

/** nimma's `Zone` builder, ported with its aliasing: stale local zones are expanded again. */
class ZoneBuilder {
  readonly root: Zone = {}
  private readonly local: (Zone | null)[] = [this.root]
  private readonly parents = new Map<Zone, Zone>()

  /** `**` below `value`: replaces a parent's `*`, or marks `value` (whose local zone then ends). */
  private expandDeep(value: Zone): boolean {
    const parent = this.parents.get(value)
    if (parent !== undefined && hasOwn(parent, "*")) {
      delete parent["*"]
      parent["**"] = null
      return false
    }
    value["**"] = null
    return true
  }

  expand(key: string): void {
    let i = 0
    for (const value of this.local) {
      if (value === null) continue
      if (key !== "**") {
        const child: Zone = {}
        value[key] = child
        this.parents.set(child, value)
        this.local[i++] = child
      } else if (this.expandDeep(value)) this.local[i++] = null
    }
  }

  multiple(keys: readonly string[]): void {
    const root = itemAt(this.local, 0)
    if (root === null) return
    keys.forEach((key, i) => {
      const child: Zone = {}
      root[key] = child
      this.local[i] = child
    })
  }

  apply(op: ZoneOp): void {
    if (op.op === "expand") this.expand(op.key)
    else if (op.op === "multiple") this.multiple(op.keys)
    else this.expand(op.op === "resize" ? "*" : "**")
  }
}

const pullAll = (target: Zone): Zone => {
  const out: Zone = {}
  for (const key of Object.keys(target)) Object.assign(out, target[key])
  return out
}

/** nimma's `_mergeZones`. */
const mergeInto = (target: Zone, source: Zone): void => {
  if (hasOwn(source, "*")) {
    const pulled = pullAll(target)
    mergeInto(pulled, pullAll(source))
    const star = pulled["*"]
    target["*"] = star === undefined ? pulled : { "*": star }
    return
  }
  for (const [key, from] of Object.entries(source)) {
    const into = target[key]
    if (!hasOwn(target, key)) target[key] = from
    else if (from !== null && into != null) mergeInto(into, from)
  }
}

/** The merged zone of a plan, or `undefined` when nimma walks without zones. */
export const buildZones = (plans: readonly ZonePlan[]): Zone | undefined => {
  if (plans.some((plan) => plan.kind === "destroy")) return undefined
  const seen = new Set<string>()
  const zones = plans.flatMap((plan) => {
    if (plan.kind !== "ops" || seen.has(plan.key)) return []
    seen.add(plan.key)
    const builder = new ZoneBuilder()
    for (const op of plan.ops) builder.apply(op)
    return [builder.root]
  })
  const [first, ...rest] = zones
  if (first === undefined) return undefined
  for (const zone of rest) mergeInto(first, zone)
  return first
}

/** Nodes the walk treats as frozen besides the ones that are (`RunOptions.frozen`). */
export type FrozenTest = (node: object) => boolean

/** Whether nimma proxies an object: it does not for frozen, sealed or non-extensible objects, nor for arrays. */
const proxied = (node: unknown, frozen: FrozenTest | undefined): boolean =>
  isObject(node) &&
  !Object.isFrozen(node) &&
  !Object.isSealed(node) &&
  Object.isExtensible(node) &&
  frozen?.(node) !== true

/** The zone below member `key` of a restricted object, `null` when the walk is unrestricted there. */
export const childZone = (zone: Zone, key: string, child: unknown, frozen?: FrozenTest): Zone | null => {
  if (!proxied(child, frozen)) return null
  const below = hasOwn(zone, "*") ? zone["*"] : zone[key]
  return below == null || hasOwn(below, "**") ? null : below
}

/** The members of a restricted object nimma visits, in its order. */
export const zoneKeys = (zone: Zone, node: object): string[] =>
  hasOwn(zone, "*") ? Object.keys(node) : Object.keys(zone).filter((key) => hasOwn(node, key))

/** Whether nimma proxies the root (it does not for frozen, sealed or non-extensible objects, nor for arrays' items). */
export const zoneApplies = (root: unknown, frozen?: FrozenTest): boolean => proxied(root, frozen)

/**
 * nimma's inversion point: with exactly one deep node, not last, it matches the steps after it from the end of the
 * path. -1 otherwise.
 */
export const inversionPoint = (nodes: readonly RawNode[]): number => {
  const deep = nodes.flatMap((node, i) => (node.deep ? [i] : []))
  const first = deep[0] ?? -1
  return nodes.length > 1 && deep.length === 1 && first < nodes.length - 1 ? first : -1
}

const zoneOp = (node: RawNode): ZoneOp => {
  if (node.type === "member") return { op: "expand", key: String(node.value) }
  if (node.type === "union") return { op: "multiple", keys: node.values.map(String) }
  return { op: "resize" }
}

const NONE: ZonePlan = { kind: "none" }

/**
 * The zone operations of a walked nimma expression, in the order nimma's iterator yields its nodes (reversed after
 * the inversion point). `nodes` are the parsed nodes, `compacted` the nodes after `..*` compaction.
 */
export const zonePlanOf = (nodes: readonly RawNode[], compacted: readonly RawNode[], up: number): ZonePlan => {
  const first = nodes[0]
  if (first === undefined) return NONE
  if (first.deep) return { kind: "destroy" }
  const flat = compacted.every((node) => !node.deep)
  if ((flat && up > compacted.length) || nodes.every((node) => node.type === "member" && !node.deep)) return NONE
  const inverseAt = inversionPoint(compacted)
  const ordered =
    inverseAt < 0 ? compacted : [...compacted.slice(0, inverseAt), ...compacted.slice(inverseAt).toReversed()]
  const ops = ordered.flatMap((node, i): ZoneOp[] =>
    node.deep || i === inverseAt ? [{ op: "allIn" }, zoneOp(node)] : [zoneOp(node)],
  )
  return { kind: "ops", ops, key: JSON.stringify(compacted) }
}

/** The zone below a member nimma visits in a restricted object (`childZone` without the value), or undefined. */
const memberZone = (zone: Zone, name: string): Zone | null | undefined => {
  if (hasOwn(zone, "*")) return zone["*"] ?? null
  return hasOwn(zone, name) ? (zone[name] ?? null) : undefined
}

/** Steps as zones read them: member names, or `*` for any member. */
export type ZoneStep = { readonly deep: boolean; readonly names: readonly string[] | undefined }

/**
 * True when nimma's zones cannot cut a walked expression's matches: every member its steps name is visited in the
 * restricted objects on the way (an exact key, or `*`), its wildcards where the zone has `*`, and it has no deep step
 * (below `**`, an array or a frozen object the walk is unrestricted too, which only adds members).
 */
export const zoneCovers = (zone: Zone | null | undefined, steps: readonly ZoneStep[]): boolean => {
  // a deep step anywhere: nimma's zones have gaps there (`$.*..x` sees nothing), so they may cut it
  if (steps.some((step) => step.deep)) return false
  if (zone == null || hasOwn(zone, "**")) return true
  const [step, ...rest] = steps
  if (step === undefined) return true
  if (step.names === undefined) return hasOwn(zone, "*") && zoneCovers(memberZone(zone, "*"), rest)
  return step.names.every((name) => {
    const below = memberZone(zone, name)
    return below !== undefined && zoneCovers(below, rest)
  })
}
