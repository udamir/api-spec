// Record and replay at a target's written place (`record.ts`), and the links of reference chains (`links.ts`): a
// replay gives the calls a walk gives, in the same order, at the same places, with each filter evaluated once per node;
// chain decisions stay those of the walk's state.

import { defineRule, toPointer, type NodeView, type PathTree } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { Sink } from "../../../src/engine/sink.ts"
import { OpenObjects } from "../../../src/engine/tree/counts.ts"
import type { FollowOptions } from "../../../src/engine/tree/follow-walk.ts"
import { References } from "../../../src/engine/tree/followed.ts"
import { stableFilter, treeRule } from "../../../src/engine/tree/rules.ts"
import { runTree } from "../../../src/engine/tree/run.ts"
import { StemGraph } from "../../../src/engine/tree/stem.ts"

interface Probe {
  /** Each call: the path, where the node is written, its key. */
  readonly calls: string[]
  /** Filter evaluations. */
  filters: number
}

/** A probe rule: `/**` below the root (every node but `b` members), its filter counted; `follow` per rule. */
const probeRule = (probe: Probe, id: string, follow: "resolved" | "written" = "resolved") => {
  const visit = (node: NodeView): void =>
    void probe.calls.push(`${id} ${toPointer(node.path)} ${toPointer(node.writtenPath)} ${String(node.key)}`)
  const when = stableFilter((node: NodeView): boolean => {
    probe.filters++
    return node.key !== "b"
  })
  const paths: PathTree = { "/**": { "/*": { visit, when } } }
  return treeRule(defineRule({ id, severity: "hint", follow, paths: { unknown: paths } }))
}

const run = (
  root: unknown,
  follow: FollowOptions,
  rules: readonly ("resolved" | "written")[] = ["resolved"],
): Probe => {
  const probe: Probe = { calls: [], filters: 0 }
  runTree({
    rules: rules.map((f, i) => probeRule(probe, `r${String(i)}`, f)),
    tree: undefined,
    root,
    sink: new Sink(),
    sinkTree: "model-raw",
    follow,
  })
  return probe
}

/** The calls with and without replay: equal; and the filter evaluations of each. */
const compare = (root: unknown, rules?: readonly ("resolved" | "written")[], options: FollowOptions = {}) => {
  const replayed = run(root, options, rules)
  const walked = run(root, { ...options, replay: false }, rules)
  expect(replayed.calls).toEqual(walked.calls)
  return { replayed: replayed.filters, walked: walked.filters, calls: replayed.calls }
}

const target = (): Record<string, unknown> => ({ a: { b: 1, c: [2, 3] } })

describe("record and replay at a target's written place", () => {
  it("records a target at its written place and replays it at the followed sites", () => {
    const root = { defs: { t: target() }, p: { x: { $ref: "#/defs/t" }, y: { $ref: "#/defs/t" } } }
    const { replayed, walked, calls } = compare(root)
    // the 5 nodes below `t` are filtered once, at the written place (`t` itself again at each site: its key changes)
    expect(walked - replayed).toBe(10)
    expect(calls).toContain("r0 /p/y/a/c/1 /defs/t/a/c/1 1")
    expect(calls).toContain("r0 /p/y/a /defs/t/a a")
  })

  it("replays at the written place what a followed site recorded first", () => {
    const root = { p: { x: { $ref: "#/defs/t" } }, defs: { t: target() } }
    const { replayed, walked, calls } = compare(root)
    expect(walked - replayed).toBe(5)
    expect(calls.at(-1)).toBe("r0 /defs/t/a/c/1 /defs/t/a/c/1 1")
  })

  it("nests the recordings of targets inside a target recorded at its written place", () => {
    const root = {
      defs: { t: { a: { $ref: "#/defs/u" }, b: 1 }, u: { v: { w: 2 } } },
      p: { x: { $ref: "#/defs/t" }, y: { $ref: "#/defs/u" } },
    }
    const { replayed, walked, calls } = compare(root)
    expect(replayed).toBeLessThan(walked)
    expect(calls).toContain("r0 /p/x/a/v/w /defs/u/v/w w")
  })

  it("records the followed rules' calls where a written rule walks too, and replays them where it does not", () => {
    // a rule of the written tree beside the followed one: its calls stay at the written place
    const later = { defs: { t: target() }, p: { x: { $ref: "#/defs/t" } } }
    const mixed = compare(later, ["resolved", "written"])
    expect(mixed.walked - mixed.replayed).toBe(5)
    expect(mixed.calls.filter((call) => call.startsWith("r1 /p/x/a"))).toEqual([])
    // recorded at a followed site first: the written place, where the written rule walks too, is walked
    const first = { p: { x: { $ref: "#/defs/t" } }, defs: { t: target() } }
    expect(compare(first, ["resolved", "written"]).replayed).toBe(compare(first, ["resolved", "written"]).walked)
    // the nodes of a target at the written place and below a followed site in the same order
    const order = compare(later, ["written", "resolved", "resolved"]).calls
    expect(order.filter((call) => call.includes(" /p/x/a/c ")).map((call) => call.slice(0, 2))).toEqual(["r1", "r2"])
  })

  it("walks a bundle's entry objects, whose followed positions see fewer members", () => {
    const root = { defs: { t: target() }, p: { x: { $ref: "#/defs/t" } } }
    expect(compare(root, ["resolved"], { entry: root }).replayed).toBe(compare(root, ["resolved"]).walked)
  })
})

describe("the links of reference chains", () => {
  it("keep a chain of $ref objects with members besides $ref that leads back to itself", () => {
    const root = { a: { $ref: "#/b", x: 1 }, b: { $ref: "#/a", y: 1 }, c: { $ref: "#/a" } }
    const refs = new References({ root, active: () => false })
    expect(refs.follow(root.a, ["a"])).toBeNull()
    expect(refs.follow(root.c, ["c"])).toEqual({ value: root.a, written: ["a"], raw: true, chain: null })
    // and alike while nothing of a walk is in progress
    const calm = new References({ root, active: () => false, calm: () => true })
    expect(calm.follow(root.c, ["c"])).toEqual({ value: root.a, written: ["a"], raw: true, chain: null })
  })

  it("share the chains of targets reached alike, and decide a $ref object met at another place afresh", () => {
    const shared = { $ref: "#/t" }
    const root = { x: shared, y: shared, t: { v: 1 }, c: { $ref: "#/y" }, d: { $ref: "#/c" } }
    const refs = new References({ root, active: () => false, calm: () => true })
    expect(refs.follow(shared, ["x"])?.chain).toEqual({ node: shared, rest: null })
    expect(refs.follow(root.d, ["d"])).toEqual({
      value: root.t,
      written: ["t"],
      raw: false,
      chain: { node: root.d, rest: { node: root.c, rest: { node: shared, rest: null } } },
    })
    expect(refs.follow(root.c, ["c"])?.chain).toBe(refs.follow(root.d, ["d"])?.chain?.rest)
  })

  it("keep a link whose pointer reaches an open container, or that is on an open chain", () => {
    const root = { a: { $ref: "#/b" }, b: { $ref: "#/t" }, t: { v: 1 } }
    const open = new References({ root, active: (value) => value === root.t })
    expect(open.follow(root.a, ["a"])).toEqual({ value: root.b, written: ["b"], raw: true, chain: null })
    const resolving = new References({ root, active: () => false, resolving: (node) => node === root.b })
    expect(resolving.follow(root.a, ["a"])?.value).toBe(root.b)
  })

  it("list what a target reaches once", () => {
    const stem = new StemGraph()
    stem.addSite(["m", "n", "o"], ["z"])
    stem.addSite(["z", "t", "u"], ["m"])
    // `m` is reached from `z` (listed on the first question, kept for the second)
    expect(stem.isCircular(["m"], ["z"])).toBe(true)
    expect(stem.isCircular(["m"], ["z"])).toBe(true)
  })

  it("count the open levels whose container a pointer reaches", () => {
    const open = new OpenObjects()
    const probe = {}
    open.add(probe)
    open.add(probe)
    open.probe(probe)
    open.probe(probe)
    expect(open.probesOpen).toBe(2)
    open.delete(probe)
    open.delete(probe)
    open.delete(probe)
    open.add({})
    expect(open.probesOpen).toBe(0)
  })
})
